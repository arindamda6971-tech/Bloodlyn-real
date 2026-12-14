// Customer-driven collection confirmation.
//
// Since the collection code (_shared/collection-code.ts), a booking with a code is
// marked collected by the partner entering it (collection-call "confirm_collected");
// "collected" here is refused for those and only serves bookings without a code.
//
// The customer answers "Is your blood collected by our partner?" on the order
// tracking tile in BloodLyn Real. This function:
//   1. validates the caller's JWT and that the order belongs to them
//   2. for "collected": marks the order sample_collected (no PIN: the
//      partner PIN step was removed in Aug 2026). In the testing phase the
//      patient's "Yes" also counts as the online payment, so the order turns
//      paid (see _shared/payment-status.ts; it ends when Razorpay goes live)
//   3. for "not_collected": only allowed after the booked slot has ended, and
//      marks the order collection_pending
//   The Partner Portal picks the new status and payment up from its order sync.
//
// Collection-window parsing supports both current two-hour slots and legacy
// three-window orders so existing bookings keep their original timing.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { PAYMENT_PAID, collectionConfirmationPays, isConsultationName } from "../_shared/payment-status.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

// BloodLyn Partner Real project
const PARTNER_URL = "https://wkhwuzsiehrcvlxfeytf.supabase.co";

/** Slot end time in minutes-from-midnight for current and legacy collection slots. */
function slotEndMinutes(slot: string | null): number | null {
  if (!slot) return null;
  const s = slot.toLowerCase();
  const range = s.match(/-\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (range) {
    let hour = Number(range[1]);
    const minute = Number(range[2] ?? "0");
    const meridiem = range[3].toLowerCase();
    if (hour >= 1 && hour <= 12 && minute >= 0 && minute <= 59) {
      if (meridiem === "pm" && hour !== 12) hour += 12;
      if (meridiem === "am" && hour === 12) hour = 0;
      return hour * 60 + minute;
    }
  }
  if (s.includes("morning")) return 10 * 60;
  if (s.includes("afternoon")) return 14 * 60;
  if (s.includes("evening")) return 18 * 60;
  return null;
}

/** Current IST date (yyyy-mm-dd) and minutes-from-midnight. */
function nowInIST(): { date: string; minutes: number } {
  const now = new Date();
  const ist = new Date(now.getTime() + (5 * 60 + 30) * 60 * 1000);
  const date = ist.toISOString().slice(0, 10);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return { date, minutes };
}

function slotHasEnded(
  scheduledDate: string | null,
  scheduledSlot: string | null,
): boolean {
  const { date, minutes } = nowInIST();
  if (!scheduledDate) return true; // ASAP orders: no window to wait for
  if (scheduledDate < date) return true;
  if (scheduledDate > date) return false;
  const end = slotEndMinutes(scheduledSlot);
  if (end === null) return true;
  return minutes >= end;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims) return json({ error: "Unauthorized" }, 401);
    const userId = claimsData.claims.sub as string;

    const body = await req.json().catch(() => ({}));
    const orderId: string = String(body?.orderId ?? "");
    const action: string = String(body?.action ?? "");

    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "Invalid orderId" }, 400);
    if (action !== "collected" && action !== "not_collected") {
      return json({ error: "action must be 'collected' or 'not_collected'" }, 400);
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: order, error: orderError } = await admin
      .from("orders")
      .select(
        "id, order_number, user_id, vendor_id, status, payment_status, test_name, scheduled_date, scheduled_time_slot, delivery_partner_name, delivery_partner_phone",
      )
      .eq("id", orderId)
      .eq("user_id", userId)
      .maybeSingle();

    if (orderError) {
      console.error("order lookup failed", orderError);
      return json({ error: "Could not load your order" }, 500);
    }
    if (!order) return json({ error: "Order not found" }, 404);

    if (order.status === "cancelled") return json({ error: "This order was cancelled" }, 409);
    // A doctor consultation has no sample to collect.
    if (isConsultationName(order.test_name)) return json({ error: "This booking has no sample collection" }, 409);
    const alreadyDone = [
      "sample_collected",
      "in_progress",
      "processing",
      "lab_processing",
      "report_ready",
      "report_delivered",
      "completed",
    ].includes(order.status ?? "");
    // Testing phase: the patient's "Yes" is the payment for a blood test (see
    // _shared/payment-status.ts). BP and ECG visits are confirmed elsewhere.
    const paysNow = action === "collected" && collectionConfirmationPays(order);

    if (alreadyDone && action === "collected") {
      if (paysNow) {
        const { error: payError } = await admin
          .from("orders")
          .update({ payment_status: PAYMENT_PAID, updated_at: new Date().toISOString() })
          .eq("id", order.id)
          .eq("user_id", userId);
        if (payError) {
          console.error("payment update failed", payError);
          return json({ error: "Could not update your order" }, 500);
        }
      }
      return json({
        success: true,
        status: order.status,
        payment_status: paysNow ? PAYMENT_PAID : order.payment_status,
        message: "Already marked collected",
      });
    }

    // Bookings with a collection code are confirmed by the partner entering it, not by
    // the patient's "Yes" (older app versions still show Yes).
    if (action === "collected" && !alreadyDone) {
      const { data: code } = await admin.from("collection_codes").select("used_at").eq("order_id", order.id).maybeSingle();
      if (code && !code.used_at) {
        // The collector by name, never "him" or "her".
        const collector = String(order.delivery_partner_name ?? "").trim() || "your sample collector";
        return json(
          { error: `Your collection is confirmed with your collection code. Give the code to ${collector} once your sample has been collected.` },
          409,
        );
      }
    }

    if (action === "not_collected" && !slotHasEnded(order.scheduled_date, order.scheduled_time_slot)) {
      return json(
        { error: "You can report a missed collection only after your booked slot ends." },
        409,
      );
    }

    // ---- Update our own order status (source of truth for the customer app) ----
    const newStatus = action === "collected" ? "sample_collected" : "collection_pending";
    const update: Record<string, unknown> = { status: newStatus, updated_at: new Date().toISOString() };
    if (paysNow) update.payment_status = PAYMENT_PAID;
    const { error: updateError } = await admin
      .from("orders")
      .update(update)
      .eq("id", order.id)
      .eq("user_id", userId);

    if (updateError) {
      console.error("status update failed", updateError);
      return json({ error: "Could not update your order status" }, 500);
    }

    return json({
      success: true,
      status: newStatus,
      payment_status: paysNow ? PAYMENT_PAID : order.payment_status,
      partner_synced: false,
    });
  } catch (error) {
    console.error("Function error:", error);
    return json({ error: "Unexpected error" }, 500);
  }
});
