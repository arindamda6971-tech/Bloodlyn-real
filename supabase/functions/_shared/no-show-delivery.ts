// Sends a missed-visit report to the Partner portal. Used by report-no-show right after
// the patient reports, and by booking-watchdog to retry a report that didn't arrive
// (no_show_deliveries is the queue, filled in the same transaction as the report).
// The Partner side applies a report once, so sending it again is safe.
import { PARTNER_URL } from "./partner-schedule.ts";

export interface NoShowOrder {
  id: string;
  vendor_id: string | null;
  escalation_comment: string | null;
  cancellation_reason: string | null;
  escalated_at: string | null;
  cancelled_at: string | null;
}

export const NO_SHOW_ORDER_COLUMNS = "id, vendor_id, escalation_comment, cancellation_reason, escalated_at, cancelled_at";

/** True once the Partner portal confirms it has the report. Never throws. */
export async function deliverNoShow(order: NoShowOrder, secret: string | undefined, timeoutMs = 8000): Promise<{ ok: boolean; error?: string }> {
  if (!secret) return { ok: false, error: "PARTNER_WEBHOOK_SECRET is not set" };
  try {
    const response = await fetch(`${PARTNER_URL}/functions/v1/partner-no-show-receiver`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-webhook-secret": secret },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        event: "order.no_show", order_id: order.id, external_order_id: order.id,
        vendor_id: order.vendor_id, status: "cancelled", is_escalated: true,
        escalation_comment: order.escalation_comment, cancellation_reason: order.cancellation_reason,
        escalated_at: order.escalated_at, cancelled_at: order.cancelled_at,
      }),
    });
    const result = await response.json().catch(() => null);
    if (response.ok && result?.success === true) return { ok: true };
    return { ok: false, error: `Partner answered ${response.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
