import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { nextAttemptAt, releaseDeadline, watchdogActions, type WatchedOrder } from "../_shared/booking-watchdog.ts";
import { NO_SHOW_ORDER_COLUMNS, deliverNoShow, type NoShowOrder } from "../_shared/no-show-delivery.ts";
import { PARTNER_URL } from "../_shared/partner-schedule.ts";

/**
 * The booking watchdog, called every minute by pg_cron (migration
 * 20261214090100_booking_watchdog_schedule.sql) with WATCHDOG_SECRET in x-watchdog-secret.
 *
 * Each run:
 *  1. looks at bookings waiting for the lab or for a collector, and queues what is due
 *     (_shared/booking-watchdog.ts decides): reminders for the lab, a message for the
 *     patient, and, once watchdog_settings.mode is 'live', releases bookings nobody
 *     answered (in 'report_only' it only records them in booking_releases);
 *  2. delivers queued lab alerts to the Partner portal (lab-booking-alert);
 *  3. retries missed-visit reports the Partner portal hasn't confirmed;
 *  4. writes what it did to watchdog_runs.
 * Everything it sends has a unique key, so a repeated or overlapping run sends nothing twice.
 */

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const MIN = 60_000;

/** Compares secrets without leaking how much matched through timing. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

const WATCH_COLUMNS =
  "id, user_id, vendor_id, status, created_at, scheduled_date, scheduled_time_slot, delivery_partner_name, delivery_partner_phone, is_escalated, test_name, order_number, lab_name";

type Row = WatchedOrder & { user_id: string | null; vendor_id: string | null; lab_name: string | null };

interface Summary {
  mode: string;
  watched: number;
  reminders_queued: number;
  release_due: number;
  released: number;
  patient_alerts: number;
  lab_alerts_sent: number;
  lab_alerts_retrying: number;
  lab_alerts_failed: number;
  no_show_sent: number;
  no_show_retrying: number;
  no_show_failed: number;
  errors: string[];
}

/** India date, YYYY-MM-DD, `days` from now. */
const indiaDate = (now: number, days = 0) => new Date(now + 330 * MIN + days * 24 * 60 * MIN).toISOString().slice(0, 10);

async function bookingsToWatch(admin: SupabaseClient, now: number): Promise<Row[]> {
  // Waiting for the lab: made in the last 3 days. Waiting for a collector: visit from yesterday on.
  const [waiting, accepted] = await Promise.all([
    admin.from("orders").select(WATCH_COLUMNS).in("status", ["pending", "confirmed"])
      .gte("created_at", new Date(now - 3 * 24 * 60 * MIN).toISOString()).limit(1000),
    admin.from("orders").select(WATCH_COLUMNS).eq("status", "accepted")
      .gte("scheduled_date", indiaDate(now, -1)).lte("scheduled_date", indiaDate(now, 1)).limit(1000),
  ]);
  if (waiting.error) throw new Error(`bookings waiting: ${waiting.error.message}`);
  if (accepted.error) throw new Error(`bookings accepted: ${accepted.error.message}`);
  return [...(waiting.data ?? []), ...(accepted.data ?? [])] as Row[];
}

const alertDetails = (o: Row) => ({
  scheduled_date: o.scheduled_date, scheduled_time_slot: o.scheduled_time_slot,
  test_name: o.test_name, order_number: o.order_number,
});

async function queueDueActions(admin: SupabaseClient, mode: string, now: number, s: Summary) {
  const orders = await bookingsToWatch(admin, now);
  s.watched = orders.length;
  for (const o of orders) {
    for (const action of watchdogActions(o, now)) {
      try {
        if (action.kind === "release") {
          s.release_due++;
          let released = false;
          if (mode === "live") {
            const { data, error } = await admin.rpc("release_unanswered_order", { _order_id: o.id });
            if (error) throw error;
            released = Array.isArray(data) && data.length > 0;
            if (released) s.released++;
          }
          // In report_only this is the record of what would have happened.
          const { error } = await admin.from("booking_releases").upsert(
            { order_id: o.id, vendor_id: o.vendor_id, due_at: action.dueAt, mode, released },
            { onConflict: "order_id", ignoreDuplicates: mode !== "live" },
          );
          if (error) throw error;
        } else if (action.kind === "tell_patient_no_collector") {
          if (!o.user_id) continue;
          const { data, error } = await admin.from("patient_notifications").upsert(
            {
              user_id: o.user_id, order_id: o.id, kind: "no_collector_yet", status: o.status, dedupe_key: action.key,
              data: { order_number: o.order_number, lab_name: o.lab_name, scheduled_time_slot: o.scheduled_time_slot },
            },
            { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
          ).select("id");
          if (error) throw error;
          s.patient_alerts += data?.length ?? 0;
        } else {
          if (!o.vendor_id) continue;
          const details = action.kind === "remind_accept_urgent"
            ? { ...alertDetails(o), release_at: new Date(releaseDeadline(o)).toISOString() }
            : alertDetails(o);
          const { data, error } = await admin.from("lab_alert_outbox").upsert(
            { order_id: o.id, vendor_id: o.vendor_id, kind: action.kind, dedupe_key: action.key, payload: details },
            { onConflict: "dedupe_key", ignoreDuplicates: true },
          ).select("id");
          if (error) throw error;
          s.reminders_queued += data?.length ?? 0;
        }
      } catch (e) {
        s.errors.push(`${action.kind} ${o.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}

interface OutboxRow {
  id: string;
  order_id: string;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
  created_at: string;
}

async function deliverLabAlerts(admin: SupabaseClient, now: number, s: Summary) {
  const secret = Deno.env.get("PARTNER_WEBHOOK_SECRET");
  if (!secret) {
    s.errors.push("PARTNER_WEBHOOK_SECRET is not set: lab alerts wait");
    return;
  }
  const { data, error } = await admin.from("lab_alert_outbox")
    .select("id, order_id, kind, payload, attempts, created_at")
    .is("delivered_at", null).is("failed_at", null).lte("next_attempt_at", new Date(now).toISOString())
    .order("created_at").limit(50);
  if (error) throw new Error(`lab alerts: ${error.message}`);
  const due = (data ?? []) as OutboxRow[];

  for (let i = 0; i < due.length; i += 10) {
    await Promise.all(due.slice(i, i + 10).map(async (alert) => {
      let problem: string | null = null;
      try {
        const response = await fetch(`${PARTNER_URL}/functions/v1/lab-booking-alert`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-webhook-secret": secret },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({ alert_id: alert.id, kind: alert.kind, order_id: alert.order_id, details: alert.payload }),
        });
        const result = await response.json().catch(() => null);
        if (!(response.ok && result?.success === true)) problem = `Partner answered ${response.status}${result?.error ? ` ${result.error}` : ""}`;
      } catch (e) {
        problem = e instanceof Error ? e.message : String(e);
      }
      const stamp = new Date().toISOString();
      if (!problem) {
        await admin.from("lab_alert_outbox").update({ delivered_at: stamp, last_error: null }).eq("id", alert.id);
        s.lab_alerts_sent++;
        return;
      }
      const attempts = alert.attempts + 1;
      const next = nextAttemptAt(attempts, Date.parse(alert.created_at), Date.now());
      await admin.from("lab_alert_outbox").update(
        next === null
          ? { attempts, last_error: problem, failed_at: stamp }
          : { attempts, last_error: problem, next_attempt_at: new Date(next).toISOString() },
      ).eq("id", alert.id);
      if (next === null) s.lab_alerts_failed++;
      else s.lab_alerts_retrying++;
    }));
  }
}

async function retryMissedVisitReports(admin: SupabaseClient, now: number, s: Summary) {
  // Two minutes' grace: report-no-show is still sending a report this new.
  const { data, error } = await admin.from("no_show_deliveries")
    .select("order_id, attempts, reported_at")
    .is("delivered_at", null).is("failed_at", null)
    .lte("next_attempt_at", new Date(now).toISOString())
    .lte("reported_at", new Date(now - 2 * MIN).toISOString())
    .order("reported_at").limit(20);
  if (error) throw new Error(`missed-visit reports: ${error.message}`);
  for (const row of data ?? []) {
    const { data: order } = await admin.from("orders").select(NO_SHOW_ORDER_COLUMNS).eq("id", row.order_id).maybeSingle();
    const sent = order ? await deliverNoShow(order as NoShowOrder, Deno.env.get("PARTNER_WEBHOOK_SECRET")) : { ok: false, error: "order not found" };
    const stamp = new Date().toISOString();
    if (sent.ok) {
      await admin.from("no_show_deliveries").update({ delivered_at: stamp, updated_at: stamp, last_error: null }).eq("order_id", row.order_id);
      s.no_show_sent++;
      continue;
    }
    const attempts = (row.attempts ?? 0) + 1;
    const next = nextAttemptAt(attempts, Date.parse(row.reported_at), Date.now());
    await admin.from("no_show_deliveries").update(
      next === null
        ? { attempts, last_error: sent.error ?? "failed", failed_at: stamp, updated_at: stamp }
        : { attempts, last_error: sent.error ?? "failed", next_attempt_at: new Date(next).toISOString(), updated_at: stamp },
    ).eq("order_id", row.order_id);
    if (next === null) s.no_show_failed++;
    else s.no_show_retrying++;
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const secret = Deno.env.get("WATCHDOG_SECRET");
  if (!secret || !sameSecret(req.headers.get("x-watchdog-secret") ?? "", secret)) return json({ error: "Unauthorized" }, 401);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data: leased, error: leaseError } = await admin.rpc("watchdog_take_lease", { _seconds: 55 });
  if (leaseError) return json({ error: "Watchdog tables are missing; apply the migration first" }, 503);
  if (!leased) return json({ skipped: "another run is still going" });

  const now = Date.now();
  const s: Summary = {
    mode: "report_only", watched: 0, reminders_queued: 0, release_due: 0, released: 0, patient_alerts: 0,
    lab_alerts_sent: 0, lab_alerts_retrying: 0, lab_alerts_failed: 0,
    no_show_sent: 0, no_show_retrying: 0, no_show_failed: 0, errors: [],
  };
  const { data: run } = await admin.from("watchdog_runs").insert({ mode: s.mode }).select("id").single();
  let fatal: string | null = null;
  try {
    const { data: settings } = await admin.from("watchdog_settings").select("mode").maybeSingle();
    s.mode = settings?.mode === "live" ? "live" : "report_only";
    // Each part runs even if another fails: a broken reminder never holds up a report.
    for (const [name, step] of [
      ["bookings", () => queueDueActions(admin, s.mode, now, s)],
      ["lab alerts", () => deliverLabAlerts(admin, now, s)],
      ["missed-visit reports", () => retryMissedVisitReports(admin, now, s)],
    ] as const) {
      try {
        await step();
      } catch (e) {
        s.errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } catch (e) {
    fatal = e instanceof Error ? e.message : String(e);
  } finally {
    s.errors = s.errors.slice(0, 20);
    if (run?.id) {
      await admin.from("watchdog_runs").update({
        finished_at: new Date().toISOString(), mode: s.mode, summary: s, error: fatal ?? (s.errors[0] ?? null),
      }).eq("id", run.id);
    }
    await admin.rpc("watchdog_end_lease");
  }
  return json({ success: !fatal, ...s });
});
