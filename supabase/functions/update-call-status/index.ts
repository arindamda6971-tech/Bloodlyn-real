import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { consultTimeProblem } from '../_shared/consultTime.ts'
import { absentProblem } from '../_shared/consultMoney.ts'
import { parseServiceAccount } from '../_shared/push-alerts.ts'
import { pushToUser, sessionCallPushes } from '../_shared/consult-push.ts'

// A Google Meet link as the Partner portal sends it (its lib/meetLink makes this shape).
const MEET_LINK = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

serve(async (req) => {
  // Handle CORS
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Check authorization header
    const authHeader = req.headers.get('Authorization')
    const token = authHeader?.replace('Bearer ', '')

    // We expect the Doctor Portal to send the webhook secret
    const webhookSecret = Deno.env.get('DOCTOR_APPOINTMENT_WEBHOOK_SECRET')
    if (!webhookSecret || token !== webhookSecret) {
      return json({ error: 'Unauthorized' }, 401)
    }

    const { order_id, call_status, order_status, meet_link, consult_at, reason, queue } = await req.json()

    if (!order_id || !call_status) {
      return json({ error: 'Missing required fields' }, 400)
    }

    // A booking the patient cancelled (or that is already finished) can't be rung or
    // changed: the doctor's portal is told so and drops it from the open list.
    const { data: current, error: readError } = await supabaseClient
      .from('orders')
      .select('status, user_id, scheduled_date, scheduled_time_slot, test_name, order_number, cancellation_reason, consult_at, meet_link, call_status')
      .eq('id', order_id)
      .maybeSingle()
    if (readError) throw readError
    if (!current) return json({ error: 'Booking not found', code: 'order_not_found' }, 404)
    const currentStatus = String(current.status ?? '').toLowerCase()
    if (currentStatus === 'cancelled') {
      // Already cancelled: the doctor cancelling too changes nothing (the reason stays).
      if (order_status === 'cancelled') return json({ success: true, data: [] })
      // Not finished by noon the day after: the patient has their money back (consult_settle_due).
      if (/^closed by bloodlyn/i.test(String(current.cancellation_reason ?? ''))) {
        return json({ error: 'BloodLyn closed this booking because it was not finished in time. The patient got their money back.', code: 'order_closed' }, 409)
      }
      return json({ error: 'The patient cancelled this booking.', code: 'order_cancelled' }, 409)
    }
    if (['ringing', 'scheduled'].includes(call_status) && ['completed', 'report_ready', 'report_delivered'].includes(currentStatus)) {
      return json({ error: 'This consultation is already completed.', code: 'order_completed' }, 409)
    }
    // "The patient didn't come" (missed + completed): the doctor is paid for it, so only after
    // calling the patient and waiting, and never for a patient who joined.
    if (call_status === 'missed' && order_status === 'completed') {
      // Said twice (the first answer got lost): it is already so.
      if (currentStatus === 'completed' && current.call_status === 'missed') return json({ success: true, data: [] })
      const problem = absentProblem(current)
      if (problem) return json({ error: problem, code: 'not_absent' }, 409)
    }

    // "scheduled": the doctor set the consultation's time with the Meet link. It must be on
    // the booked day (India) and not already past; the Partner portal checks the same rule.
    let consultAt: string | null = null
    if (call_status === 'scheduled') {
      const at = typeof consult_at === 'string' ? Date.parse(consult_at) : NaN
      const problem = consultTimeProblem(at, current.scheduled_date ? String(current.scheduled_date).slice(0, 10) : null)
      if (problem) return json({ error: problem, code: 'bad_time' }, 400)
      if (typeof meet_link !== 'string' || !MEET_LINK.test(meet_link)) return json({ error: 'A time needs its Google Meet link', code: 'bad_time' }, 400)
      consultAt = new Date(at).toISOString()
    }

    // The doctor finished or cancelled the consultation: the patient's booking shows it.
    // call_status_at lets the patient's app ring when it is opened a little late.
    const update: Record<string, unknown> = { call_status, call_status_at: new Date().toISOString() }
    // The Google Meet link the doctor opened: the patient joins from their booking.
    if (typeof meet_link === 'string' && MEET_LINK.test(meet_link)) update.meet_link = meet_link
    // The time the doctor set: the patient's booking shows it and the phone reminds them.
    if (consultAt) update.consult_at = consultAt
    // The doctor ended the call or closed the consultation: the link is removed so the
    // patient can't rejoin the call from the app.
    if (['ended', 'completed', 'cancelled'].includes(call_status) || order_status === 'completed' || order_status === 'cancelled') {
      update.meet_link = null
    }
    if (order_status === 'completed') update.status = 'completed'
    if (order_status === 'cancelled') {
      update.status = 'cancelled'
      update.cancelled_at = new Date().toISOString()
      // "Cancelled by the doctor: <their reason>", which the patient's appointment shows.
      const said = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
      update.cancellation_reason = said ? `Cancelled by the doctor: ${said}` : 'Cancelled by the doctor'
    }

    // Update the order. A column from a migration that hasn't run yet is left out
    // rather than failing the ring.
    let data, error
    for (let attempt = 0; attempt < 3; attempt++) {
      ;({ data, error } = await supabaseClient.from('orders').update(update).eq('id', order_id).select())
      const missing = ['call_status_at', 'meet_link', 'consult_at'].find(
        (column) => error && column in update && new RegExp(column).test(error.message ?? ''),
      )
      if (!missing) break
      console.error(`orders.${missing} is missing; ringing without it`)
      delete update[missing]
    }

    if (error) throw error

    // In the patient's inbox, once per time set: "Your consultation is at 4:30 PM", or "It's
    // your turn" for a call in an online session (the portal sends the session's queue with
    // it). An alert that can't be written never undoes the booking change: the booking shows
    // the time anyway.
    if (consultAt && current.user_id) {
      const { error: inboxError } = await supabaseClient.from('patient_notifications').upsert(
        {
          user_id: current.user_id,
          order_id,
          kind: 'consult_time',
          status: Array.isArray(queue) ? 'your_turn' : 'scheduled',
          data: { test_name: current.test_name, order_number: current.order_number, consult_at: consultAt },
          dedupe_key: `consult_time:${order_id}:${consultAt}`,
        },
        { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true },
      )
      if (inboxError) console.error("Couldn't add the consultation time to the patient's inbox", inboxError.message)
    }

    // A call in a doctor's online session (the portal sends the session's queue with it):
    // the called patient's phone hears "It's your turn", and those waiting hear when they're
    // next or near, even with BloodLyn closed (_shared/consult-push.ts). Sent after the
    // answer where the runtime allows, so the doctor's Call button doesn't wait on Firebase.
    if (consultAt && Array.isArray(queue)) {
      const account = parseServiceAccount(Deno.env.get('FCM_SERVICE_ACCOUNT'))
      const pushes = sessionCallPushes(
        supabaseClient,
        { orderId: order_id, userId: current.user_id, queue },
        (userId, alert) => pushToUser(supabaseClient, userId, alert, account),
      )
      // deno-lint-ignore no-explicit-any
      const runtime = (globalThis as any).EdgeRuntime
      if (runtime?.waitUntil) runtime.waitUntil(pushes)
      else await pushes
    }

    return json({ success: true, data })
  } catch (error) {
    return json({ error: error.message }, 500)
  }
})
