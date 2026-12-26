/**
 * What a patient is told about a booking, in one place for both sides: the app's bell and
 * phone banners (src/lib/order-notifications.ts and patient-inbox.ts re-export these) and
 * the phone alert the server sends when the app is closed (inbox-push). Nothing here uses
 * Deno, so the app's bundler reads it as it is.
 */
import { istDay, istTimeLabel } from "./consultTime.ts";
import { rupees } from "./consultMoney.ts";

/** The patient cancelled it themself (cancel-order writes this reason). */
export const cancelledByPatient = (reason: string | null | undefined) => /^cancelled by patient/i.test(reason?.trim() ?? "");

/** BloodLyn closed an old booking whose visit date had passed: nothing to alert the patient about. */
const closedByBloodLyn = (reason: string) => /^closed by bloodlyn/i.test(reason);

/** A BP or ECG visit with no blood test in it has no collection code (same rule as is_vitals_order). */
const isVitalsVisit = (testName: string | null | undefined) => {
  const items = (testName ?? "").split("|").map((item) => item.trim()).filter(Boolean);
  return items.length > 0 && items.every((item) => /home\s*bp|bp\s*check|blood\s*pressure|ecg|electrocardiogram/i.test(item));
};

/**
 * Doctor consultations are stored as orders too. Their test_name is written by the
 * consult flow as "<Video Call | Audio Call | Physical Appointment> with <doctor> (<patient>)".
 */
export type ConsultMode = "video" | "audio" | "clinic";

export interface ConsultInfo {
  mode: ConsultMode;
  doctorName: string;
  patientName: string | null;
}

const CONSULT_NAME = /^(Video Call|Audio Call|Physical Appointment|Clinic Visit) with (.+?)(?: \(([^()]*)\))?$/i;

interface OrderLike {
  order_number?: string | null;
  test_name?: string | null;
}

export function consultInfo(order: OrderLike): ConsultInfo | null {
  const match = (order.test_name || "").trim().match(CONSULT_NAME);
  if (!match) {
    return order.order_number?.startsWith("DOC")
      ? { mode: "video", doctorName: order.test_name || "Doctor", patientName: null }
      : null;
  }
  const kind = match[1].toLowerCase();
  return {
    mode: kind.startsWith("video") ? "video" : kind.startsWith("audio") ? "audio" : "clinic",
    doctorName: match[2].trim(),
    patientName: match[3]?.trim() || null,
  };
}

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
  /** Doctor bookings: the booked day, session or time, token and likely time. */
  scheduled_date?: string | null;
  scheduled_time_slot?: string | null;
  consult_token?: number | null;
  consult_at?: string | null;
  /** Doctor bookings paid online: what the patient gets back, and what became of the money. */
  refund?: number | null;
  money?: string | null;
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
export const collectorOrDefault = (order: { delivery_partner_name?: string | null }) => collectorName(order) ?? "Your sample collector";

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

/** "Dr Sen", whether or not the name was saved with "Dr". */
export const doctorWithTitle = (name: string) => (/^dr\.?\s/i.test(name.trim()) ? name.trim() : `Dr ${name.trim()}`);

/** "today", "tomorrow" or "Sat 27 Dec" for a booked day (YYYY-MM-DD, India). */
function bookedDay(date: string | null | undefined, now: number): string {
  const day = date && /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : "";
  if (!day) return "";
  if (day === istDay(now)) return "today";
  if (day === istDay(now + 86_400_000)) return "tomorrow";
  return new Date(`${day}T00:00:00Z`)
    .toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
    .replace(",", "");
}

/**
 * The doctor's side took the booking (create-order): who, when, and the patient's token.
 * Phones show it on the lock screen, so never the patient's name or the problem.
 */
function consultBookedNotification(order: OrderRow, doctor: string, now: number): OrderNotificationContent {
  const slot = slotTime(order.scheduled_time_slot);
  // "As soon as possible" names no time: the doctor sets one.
  const time = /\d/.test(slot) ? slot : "";
  const at = order.consult_at ? Date.parse(order.consult_at) : NaN;
  const token = Number.isInteger(order.consult_token) && order.consult_token! > 0 ? order.consult_token : null;
  const who = [doctor, bookedDay(order.scheduled_date, now), time].filter(Boolean).join(", ");
  const next = token
    ? ` Your token is ${token}${Number.isFinite(at) ? `, at about ${istTimeLabel(at)}` : ""}.`
    : time ? "" : " We'll tell you when the doctor sets a time.";
  return { title: "Doctor appointment booked 🩺", message: `${who}.${next}` };
}

/**
 * A doctor consultation is an order too, but it has no lab or collector: the doctor's own
 * words. "booked" and "prescription_ready" aren't order statuses: create-order adds the
 * first once the doctor's side has the booking, and record_order_events the second.
 */
function consultationNotification(order: OrderRow, doctorName: string, now: number): OrderNotificationContent | null {
  const doctor = doctorWithTitle(doctorName);
  if (order.status === "booked") return consultBookedNotification(order, doctor, now);
  if (order.status === "prescription_ready") return { title: "Your prescription is ready 📄", message: `${doctor} has sent your prescription. Tap to see it.` };
  if (order.status === "completed") {
    // The doctor's money waits a day, so a complaint can still bring it back.
    const complain = order.money ? " If something went wrong, tell Help & Support within 24 hours." : "";
    return { title: "Consultation completed", message: `Your consultation with ${doctor} is complete.${complain}` };
  }
  // Not an order status: the doctor called and waited, and the patient didn't join (record_order_events).
  if (order.status === "patient_absent") {
    return {
      title: "You missed your consultation",
      message: order.money
        ? `${doctor} waited for you, but you didn't join, so there is no refund. If this is wrong, tell Help & Support within 24 hours.`
        : `${doctor} waited for you, but you didn't join. You can book again.`,
    };
  }
  // Admin returned the money after a complaint (consult_refund_by_admin).
  if (order.status === "refunded") {
    return { title: "Your money is returned", message: `BloodLyn returned ${order.refund ? rupees(order.refund) : "your money"} for your consultation with ${doctor}.` };
  }
  if (order.status === "cancelled") {
    const reason = (order.cancellation_reason || order.cancel_reason || "").trim();
    // Never reached the doctor: the booking screen said at once that nothing was booked.
    if (/could not reach the doctor/i.test(reason)) return null;
    if (cancelledByPatient(reason)) return null;
    const back = order.refund ? ` You get all your money back (${rupees(order.refund)}).` : "";
    if (order.money === "not_seen") return { title: "Your consultation didn't happen", message: `${doctor} didn't see you in time, so this booking is closed.${back}` };
    if (closedByBloodLyn(reason)) return null;
    return { title: "Consultation cancelled", message: `${doctor} couldn't take your consultation.${back || " You can book another doctor."}` };
  }
  return null;
}

/** What to tell the customer for a status, or null when it isn't worth a notification. */
export function orderStatusNotification(order: OrderRow, now = Date.now()): OrderNotificationContent | null {
  const consult = consultInfo(order);
  if (consult) return consultationNotification(order, consult.doctorName, now);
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
    // The lab replaced the collector (the first one didn't come to work): record_order_events.
    case "collector_changed":
      return {
        title: "Your sample collector has changed",
        message: name
          ? `${name} will now collect your sample instead. Tap to track.`
          : "A different sample collector will now collect your sample. Tap to track.",
      };
    // Not an order status: the collector tapped Start (record_order_events).
    case "on_the_way":
      return {
        title: `${collectorOrDefault(order)} is on the way 🚗`,
        message: `Please be ready: ${name ?? "your sample collector"} will reach you soon.${isVitalsVisit(order.test_name) ? "" : " Keep your collection code handy."}`,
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
      if (cancelledByPatient(reason) || closedByBloodLyn(reason) || order.is_escalated) return null;
      return labCancelledMessage(order);
    }
    default:
      return null; // e.g. pending, or statuses customers don't need to hear about
  }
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

/** "2 PM - 4 PM" from "Afternoon (2 PM - 4 PM)"; a slot without brackets as it is. */
function slotTime(slot: string | null | undefined): string {
  const raw = (slot ?? "").trim();
  return raw.includes("(") ? raw.slice(raw.indexOf("(") + 1, raw.lastIndexOf(")") > raw.indexOf("(") ? raw.lastIndexOf(")") : undefined) : raw;
}

/** "Tue, 16 Dec · 2 PM - 4 PM" for a lab's suggested visit time (date as YYYY-MM-DD, India). */
export function visitTimeLabel(date: string | null | undefined, slot: string | null | undefined): string {
  const day = date && /^\d{4}-\d{2}-\d{2}/.test(date)
    ? new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date.slice(0, 10)}T00:00:00Z`))
    : "";
  return [day, slotTime(slot)].filter(Boolean).join(" · ");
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
export function labMoveWithdrawnNotification(d: { lab_name?: string | null; from_date?: string | null; from_slot?: string | null }): OrderNotificationContent {
  const lab = d.lab_name?.trim() || "The lab";
  const when = visitTimeLabel(d.from_date, d.from_slot);
  return {
    title: "Your visit stays as booked",
    message: `${lab} no longer needs to move your visit.${when ? ` It stays on ${when}.` : ""}`,
  };
}

/**
 * Inbox alerts the server also sends to the patient's phone (inbox-push). Not
 * consult_time: the doctor's session alerts (consult-push) already tell the patient.
 */
export const PHONE_INBOX_KINDS: readonly string[] = ["status", "no_collector_yet", "lab_request"];

export interface InboxWordsRow {
  kind: string;
  status: string | null;
  data: Record<string, unknown> | null;
}

const text = (v: unknown) => (typeof v === "string" ? v : null);

/** The words for an inbox alert of the kinds above, or null when there is nothing to say. */
export function inboxWords(row: InboxWordsRow, now = Date.now()): OrderNotificationContent | null {
  const d = row.data ?? {};
  if (row.kind === "no_collector_yet") {
    return noCollectorYetNotification({ lab_name: text(d.lab_name), scheduled_time_slot: text(d.scheduled_time_slot) });
  }
  if (row.kind === "lab_request") {
    if (row.status === "waiting") {
      return labMoveRequestNotification({ lab_name: text(d.lab_name), to_date: text(d.to_date), to_slot: text(d.to_slot) });
    }
    if (row.status === "withdrawn") {
      return labMoveWithdrawnNotification({ lab_name: text(d.lab_name), from_date: text(d.from_date), from_slot: text(d.from_slot) });
    }
    return null;
  }
  if (row.kind === "status") {
    return orderStatusNotification({
      status: row.status,
      test_name: text(d.test_name),
      order_number: text(d.order_number),
      lab_name: text(d.lab_name),
      delivery_partner_name: text(d.collector),
      cancellation_reason: text(d.cancellation_reason),
      is_escalated: d.is_escalated === true,
      scheduled_date: text(d.scheduled_date),
      scheduled_time_slot: text(d.scheduled_time_slot),
      consult_token: typeof d.consult_token === "number" ? d.consult_token : null,
      consult_at: text(d.consult_at),
      refund: typeof d.refund === "number" ? d.refund : null,
      money: text(d.money),
    }, now);
  }
  return null;
}
