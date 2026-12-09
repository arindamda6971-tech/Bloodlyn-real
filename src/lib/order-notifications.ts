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
import { cancelledByPatient } from "@/lib/booking-changes";

export interface OrderNotificationContent {
  title: string;
  message: string;
}

interface OrderRow {
  status?: string | null;
  delivery_partner_name?: string | null;
  delivery_partner_phone?: string | null;
  cancellation_reason?: string | null;
  cancel_reason?: string | null;
}

/** What to tell the customer for a status, or null when it isn't worth a notification. */
export function orderStatusNotification(order: OrderRow): OrderNotificationContent | null {
  const partner = order.delivery_partner_name?.trim();
  const phone = order.delivery_partner_phone?.trim();
  switch (order.status) {
    case "confirmed":
      return { title: "Booking confirmed ✅", message: "Your booking is confirmed. The lab will accept it shortly." };
    case "accepted":
      return { title: "Lab accepted your booking ✅", message: "The lab has accepted your booking. A phlebotomist will be assigned soon." };
    case "partner_assigned":
      return {
        title: "Phlebotomist assigned 🩺",
        message: partner
          ? `${partner} will collect your sample${phone ? ` (${phone})` : ""}. Tap to track.`
          : "A phlebotomist has been assigned to collect your sample. Tap to track.",
      };
    case "collection_pending":
      return { title: "Sample collection scheduled", message: "Your phlebotomist is preparing to collect your sample. Tap to track." };
    case "sample_collected":
    case "collected":
      return { title: "Sample collected 🧪", message: "Your sample has been collected and is on its way to the lab." };
    case "processing":
      return { title: "Testing in progress 🔬", message: "The lab is testing your sample." };
    case "report_ready":
      return { title: "Your report is ready 📄", message: "Your test report is ready. Tap to view and download." };
    case "completed":
      return { title: "Booking completed ✅", message: "Your booking is complete. Your report is available in Reports." };
    case "cancelled": {
      const reason = (order.cancellation_reason || order.cancel_reason || "").trim();
      // The patient cancelled it themselves; the app already confirmed that.
      if (cancelledByPatient(reason)) return null;
      return { title: "Booking cancelled", message: reason ? `Your booking was cancelled: ${reason}` : "Your booking was cancelled." };
    }
    default:
      return null; // e.g. pending, or statuses customers don't need to hear about
  }
}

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
 * The collector said he is running late ("arriving by" a time). Notified once per
 * time given (the caller remembers `late:<time>`); null when there's nothing to say.
 */
export function runningLateNotification(order: { late_until?: string | null; status?: string | null }): OrderNotificationContent | null {
  const at = order.late_until ? Date.parse(order.late_until) : NaN;
  if (Number.isNaN(at) || at <= Date.now() || order.status === "cancelled") return null;
  const time = new Date(at)
    .toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })
    .toUpperCase();
  return {
    title: "Your collector is running late",
    message: `Your collector says he is on the way and will arrive by ${time}.`,
  };
}

/** Collected, cancelled or later: "on the way" is old news. */
const PAST_ON_THE_WAY = ["sample_collected", "collection_complete", "sample_received", "lab_processing", "report_ready", "report_delivered", "completed", "checked", "cancelled"];

/**
 * The collector tapped Start in his app: tell the patient once to be ready. Null when
 * there's nothing to say. The caller remembers it per order (`on_the_way`).
 */
export function onTheWayNotification(order: { on_the_way_at?: string | null; status?: string | null; is_escalated?: boolean | null }): OrderNotificationContent | null {
  if (!order.on_the_way_at || order.is_escalated || PAST_ON_THE_WAY.includes(String(order.status ?? "").toLowerCase())) return null;
  // A start from hours ago (the app was closed) isn't worth an alert any more.
  if (Date.now() - Date.parse(order.on_the_way_at) > 3 * 3_600_000) return null;
  return {
    title: "Your collector is on the way 🚗",
    message: "Please be ready: he'll reach you soon. Keep your collection code handy.",
  };
}
