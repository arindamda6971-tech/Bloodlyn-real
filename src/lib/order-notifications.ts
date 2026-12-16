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
import { consultInfo } from "@/lib/doctor-orders";
import { consultWhen } from "@/lib/consult-time";

export interface OrderNotificationContent {
  title: string;
  message: string;
}

interface OrderRow {
  status?: string | null;
  test_name?: string | null;
  order_number?: string | null;
  delivery_partner_name?: string | null;
  lab_name?: string | null;
  is_escalated?: boolean | null;
  cancellation_reason?: string | null;
  cancel_reason?: string | null;
}

/**
 * The sample collector's name as the lab saved it ("aniket karan" → "Aniket Karan"), or
 * null. Patients see the name, never "he" or "she" (the owner's wish, 2026-12-11), and
 * never the collector's phone number: calls go through the app.
 */
export function collectorName(order: { delivery_partner_name?: string | null }): string | null {
  const name = (order.delivery_partner_name ?? "").replace(/\s+/g, " ").trim();
  if (!name) return null;
  return name.replace(/(^|[\s.'-])(\p{Ll})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** "Aniket Karan" or "Your sample collector", to start a sentence. */
const collectorOrDefault = (order: { delivery_partner_name?: string | null }) => collectorName(order) ?? "Your sample collector";

/**
 * A lab declined or cancelled the booking. The patient gets a fixed, kind message and
 * never the lab's own typed reason (it's kept for Admin only), with a way to book the
 * same tests from another lab.
 */
export function labCancelledMessage(order: { lab_name?: string | null }): OrderNotificationContent {
  const lab = order.lab_name?.trim();
  return {
    title: "Sorry, your booking was cancelled",
    message: `${lab || "The lab"} couldn't take your booking. You can book the same tests from another lab.`,
  };
}

/**
 * A doctor consultation is an order too, but it has no lab or collector: the doctor's
 * own words, and only for a finished or cancelled consultation (the booking screen has
 * already confirmed it, and calls ring on their own).
 */
function consultationNotification(order: OrderRow, doctorName: string): OrderNotificationContent | null {
  const doctor = /^dr\.?\s/i.test(doctorName) ? doctorName : `Dr ${doctorName}`;
  if (order.status === "completed") return { title: "Consultation completed", message: `Your consultation with ${doctor} is complete.` };
  if (order.status === "cancelled") {
    const reason = (order.cancellation_reason || order.cancel_reason || "").trim();
    if (cancelledByPatient(reason)) return null;
    return { title: "Consultation cancelled", message: `${doctor} couldn't take your consultation. You can book another doctor.` };
  }
  return null;
}

/** What to tell the customer for a status, or null when it isn't worth a notification. */
export function orderStatusNotification(order: OrderRow): OrderNotificationContent | null {
  const consult = consultInfo(order);
  if (consult) return consultationNotification(order, consult.doctorName);
  const name = collectorName(order);
  switch (order.status) {
    case "confirmed":
      return { title: "Booking sent to the lab", message: "Your booking has reached the lab. We'll tell you as soon as they accept it." };
    case "accepted":
      return { title: "Lab accepted your booking ✅", message: "The lab has accepted your booking. A sample collector will be assigned soon." };
    case "partner_assigned":
      return {
        title: "Sample collector assigned 🩺",
        message: name
          ? `${name} will collect your sample. Tap to track.`
          : "A sample collector has been assigned to collect your sample. Tap to track.",
      };
    case "collection_pending":
      return { title: "Sample collection scheduled", message: `${collectorOrDefault(order)} is getting ready to collect your sample. Tap to track.` };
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
      // The patient cancelled it, or reported a missed home visit; the app already confirmed that.
      if (cancelledByPatient(reason) || order.is_escalated) return null;
      return labCancelledMessage(order);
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

/**
 * The collector tapped Start in their app: tell the patient once to be ready. Null when
 * there's nothing to say. The caller remembers it per order (`on_the_way`).
 */
export function onTheWayNotification(order: { on_the_way_at?: string | null; status?: string | null; is_escalated?: boolean | null; delivery_partner_name?: string | null }): OrderNotificationContent | null {
  if (!order.on_the_way_at || order.is_escalated || PAST_ON_THE_WAY.includes(String(order.status ?? "").toLowerCase())) return null;
  // A start from hours ago (the app was closed) isn't worth an alert any more.
  if (Date.now() - Date.parse(order.on_the_way_at) > 3 * 3_600_000) return null;
  return {
    title: `${collectorOrDefault(order)} is on the way 🚗`,
    message: `Please be ready: ${collectorName(order) ?? "your sample collector"} will reach you soon. Keep your collection code handy.`,
  };
}

/**
 * The visit window began and the lab hasn't assigned a collector (sent by the server's
 * booking watchdog, which has also reminded the lab).
 */
export function noCollectorYetNotification(order: { lab_name?: string | null; scheduled_time_slot?: string | null }): OrderNotificationContent {
  const lab = order.lab_name?.trim() || "The lab";
  return {
    title: "No sample collector assigned yet",
    message: `${lab} hasn't assigned a collector for your visit yet. We've reminded them. You can still cancel for free.`,
  };
}

/** "Tue, 16 Dec · 2 PM - 4 PM" for a lab's suggested visit time (date as YYYY-MM-DD, India). */
export function visitTimeLabel(date: string | null | undefined, slot: string | null | undefined): string {
  const day = date && /^\d{4}-\d{2}-\d{2}/.test(date)
    ? new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date.slice(0, 10)}T00:00:00Z`))
    : "";
  const raw = (slot ?? "").trim();
  const time = raw.includes("(") ? raw.slice(raw.indexOf("(") + 1, raw.lastIndexOf(")") > raw.indexOf("(") ? raw.lastIndexOf(")") : undefined) : raw;
  return [day, time].filter(Boolean).join(" · ");
}

/**
 * The lab can't come at the booked time and asks to move the visit (lab_visit_requests).
 * The lab's own typed reason isn't shown: the patient decides on the time alone.
 */
export function labMoveRequestNotification(d: { lab_name?: string | null; to_date?: string | null; to_slot?: string | null }): OrderNotificationContent {
  const lab = d.lab_name?.trim() || "The lab";
  const when = visitTimeLabel(d.to_date, d.to_slot);
  return {
    title: "The lab asks to move your visit",
    message: `${lab} can't come at your booked time and asks to move it to ${when || "another time"}. Open the booking to accept or cancel.`,
  };
}

/** The lab took back its request: the visit stays as booked. */
/** The doctor set (or changed) the consultation's time. */
export function consultTimeNotification(d: { test_name?: string | null; order_number?: string | null; consult_at?: string | null }, now = Date.now()): OrderNotificationContent | null {
  const at = d.consult_at ? Date.parse(d.consult_at) : NaN;
  if (!Number.isFinite(at)) return null;
  const doctor = consultInfo(d)?.doctorName || "Your doctor";
  return {
    title: "Your consultation time is set",
    message: `${doctor} will see you ${consultWhen(at, now)} on Google Meet. Join from your booking 10 minutes before.`,
  };
}

export function labMoveWithdrawnNotification(d: { lab_name?: string | null; from_date?: string | null; from_slot?: string | null }): OrderNotificationContent {
  const lab = d.lab_name?.trim() || "The lab";
  const when = visitTimeLabel(d.from_date, d.from_slot);
  return {
    title: "Your visit stays as booked",
    message: `${lab} no longer needs to move your visit.${when ? ` It stays on ${when}.` : ""}`,
  };
}
