/**
 * Customer notifications for order status changes made by the lab (Partner
 * portal → update-order-status → orders row update → realtime here).
 *
 * The statuses below are the ones the Partner portal actually sends. Realtime
 * does not include the previous row (the orders table has no REPLICA IDENTITY
 * FULL), so "did the status change?" is answered by remembering which status
 * each order was last notified for: one notification per order per status,
 * however many times the row is updated afterwards (partner phone, report
 * link, timestamps…).
 */
import {
  collectorName,
  collectorOrDefault,
  consultInfo,
  doctorWithTitle,
  orderStatusNotification,
  type OrderNotificationContent,
} from "../../supabase/functions/_shared/patient-alert-words";
import { consultWhen, istTimeLabel } from "@/lib/consult-time";

// The words the server's phone alerts use too: one copy, in supabase/functions/_shared.
export {
  collectorName,
  labCancelledMessage,
  labMoveRequestNotification,
  labMoveWithdrawnNotification,
  noCollectorYetNotification,
  orderStatusNotification,
  visitTimeLabel,
} from "../../supabase/functions/_shared/patient-alert-words";
export type { OrderNotificationContent } from "../../supabase/functions/_shared/patient-alert-words";

const NOTIFIED_KEY = "bloodlyn-notified-order-statuses";
const MAX_REMEMBERED = 300;

function readNotified(storage: Storage): string[] {
  try {
    const parsed = JSON.parse(storage.getItem(NOTIFIED_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * True the first time it is called for this order and status, false after:
 * remembered in localStorage so a reload or reconnect doesn't notify again.
 */
export function shouldNotifyStatus(orderId: string, status: string, storage: Storage = localStorage): boolean {
  if (!orderId || !status) return false;
  const key = `${orderId}:${status}`;
  const notified = readNotified(storage);
  if (notified.includes(key)) return false;
  notified.push(key);
  try {
    storage.setItem(NOTIFIED_KEY, JSON.stringify(notified.slice(-MAX_REMEMBERED)));
  } catch {
    // Storage unavailable: still notify this once.
  }
  return true;
}

/**
 * The collector said they are running late ("arriving by" a time). Notified once per
 * time given (the caller remembers `late:<time>`); null when there's nothing to say.
 */
export function runningLateNotification(order: { late_until?: string | null; status?: string | null; delivery_partner_name?: string | null }): OrderNotificationContent | null {
  const at = order.late_until ? Date.parse(order.late_until) : NaN;
  if (Number.isNaN(at) || at <= Date.now() || order.status === "cancelled") return null;
  const time = new Date(at)
    .toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })
    .toUpperCase();
  return {
    title: `${collectorOrDefault(order)} is running a little late`,
    message: `${collectorOrDefault(order)} is on the way and will reach you by ${time}.`,
  };
}

/** Collected, cancelled or later: "on the way" is old news. */
const PAST_ON_THE_WAY = ["sample_collected", "collection_complete", "sample_received", "lab_processing", "report_ready", "report_delivered", "completed", "checked", "cancelled"];

/** A start from longer ago than this isn't worth ringing for. */
export const ON_THE_WAY_FRESH_MS = 3 * 3_600_000;

/**
 * The collector tapped Start in their app: tell the patient once to be ready. Null when
 * there's nothing to say. The caller remembers it by `onTheWayKey`.
 */
export function onTheWayNotification(order: { on_the_way_at?: string | null; status?: string | null; is_escalated?: boolean | null; delivery_partner_name?: string | null; test_name?: string | null }): OrderNotificationContent | null {
  if (!order.on_the_way_at || order.is_escalated || PAST_ON_THE_WAY.includes(String(order.status ?? "").toLowerCase())) return null;
  // A start from hours ago (the app was closed) isn't worth an alert any more.
  if (Date.now() - Date.parse(order.on_the_way_at) > ON_THE_WAY_FRESH_MS) return null;
  return orderStatusNotification({ status: "on_the_way", delivery_partner_name: order.delivery_partner_name, test_name: order.test_name });
}

/**
 * What the app remembers "on the way" by: once per visit (one order per family member) and
 * visit time, the same as the server's dedupe key (record_order_events).
 */
export const onTheWayKey = (order: { id: string; visit_group_id?: string | null; scheduled_date?: string | null; scheduled_time_slot?: string | null }) => ({
  orderId: order.visit_group_id ?? order.id,
  key: `on_the_way:${order.scheduled_date ?? ""}:${order.scheduled_time_slot ?? ""}`,
});

/** The doctor's name for a sentence, "Dr Sen". */
const doctorOf = (d: { test_name?: string | null; order_number?: string | null }) => {
  const name = consultInfo(d)?.doctorName;
  return name ? doctorWithTitle(name) : "Your doctor";
};

/** The doctor called the patient in an online session. Says when, so it still holds later in the bell. */
export function consultTurnNotification(d: { test_name?: string | null; order_number?: string | null; consult_at?: string | null }): OrderNotificationContent {
  const at = d.consult_at ? Date.parse(d.consult_at) : NaN;
  return {
    title: "It's your turn",
    message: `${doctorOf(d)} called you${Number.isFinite(at) ? ` at ${istTimeLabel(at)}` : ""}. Tap to join on Google Meet.`,
  };
}

/** The doctor set (or changed) the consultation's time. */
export function consultTimeNotification(d: { test_name?: string | null; order_number?: string | null; consult_at?: string | null }, now = Date.now()): OrderNotificationContent | null {
  const at = d.consult_at ? Date.parse(d.consult_at) : NaN;
  if (!Number.isFinite(at)) return null;
  return {
    title: "Your consultation time is set",
    message: `${doctorOf(d)} will see you ${consultWhen(at, now)} on Google Meet. Join from your booking 10 minutes before.`,
  };
}
