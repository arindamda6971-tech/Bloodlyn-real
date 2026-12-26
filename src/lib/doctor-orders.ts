/**
 * Doctor consultations are stored as orders too. Their test_name is written by the
 * consult flow as "<Video Call | Audio Call | Physical Appointment> with <doctor> (<patient>)".
 * These helpers tell them apart from lab orders and read what the tile needs.
 */
import { consultInfo, type ConsultInfo, type ConsultMode } from "../../supabase/functions/_shared/patient-alert-words";

export { consultInfo };
export type { ConsultInfo, ConsultMode };

interface OrderLike {
  order_number?: string | null;
  test_name?: string | null;
}

export const isDoctorOrder = (order: OrderLike): boolean => consultInfo(order) !== null;

/** missed: the booked day passed and the consultation never happened, or the patient didn't join. */
export type ConsultStatus = "upcoming" | "completed" | "cancelled" | "missed";

/** Call states after which the doctor has seen the patient. */
const HELD = new Set(["ended", "completed"]);

/** The doctor called and waited, and said the patient didn't join (update-call-status). */
export const patientWasAbsent = (order: { status?: string | null; call_status?: string | null }): boolean =>
  order.status === "completed" && order.call_status === "missed";

/** Today's date in India, YYYY-MM-DD: bookings are for an India day. */
export const indiaToday = (now = new Date()): string => new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/**
 * Where a consultation stands. A booking is for a day, so one that is still open after
 * its day has passed was missed: it is no longer joinable and can be booked again. One the
 * doctor held (the call was ended) wasn't missed, however late its prescription is: it
 * stays open until the doctor sends it.
 */
export function consultStatus(
  status: string | null | undefined,
  scheduledDate?: string | null,
  now = new Date(),
  callStatus?: string | null,
): ConsultStatus {
  if (status === "cancelled") return "cancelled";
  if (patientWasAbsent({ status, call_status: callStatus })) return "missed";
  if (status === "completed" || status === "report_ready" || status === "report_delivered") return "completed";
  if (HELD.has(String(callStatus ?? ""))) return "upcoming";
  if (scheduledDate && scheduledDate.slice(0, 10) < indiaToday(now)) return "missed";
  return "upcoming";
}

export type StepState = "done" | "current" | "todo";
export interface ConsultStep {
  key: "booked" | "call" | "consult" | "visit" | "prescription";
  label: string;
  state: StepState;
}

interface ProgressOrder {
  status?: string | null;
  scheduled_date?: string | null;
  meet_link?: string | null;
  /** The time the doctor set with the Meet link. */
  consult_at?: string | null;
  call_status?: string | null;
  report_url?: string | null;
  prescription?: unknown;
}

/**
 * The steps of a consultation and how far it has got, for the tracker on the
 * appointment page. Null for a cancelled or missed booking: nothing more will happen.
 */
export function consultProgress(order: ProgressOrder, mode: ConsultMode, now = new Date()): ConsultStep[] | null {
  const status = consultStatus(order.status, order.scheduled_date, now, order.call_status);
  if (status === "cancelled" || status === "missed") return null;

  const hasPrescription =
    (!!order.prescription && typeof order.prescription === "object" && !Array.isArray(order.prescription)) || !!order.report_url;
  const over = status === "completed" || HELD.has(String(order.call_status ?? ""));
  // The doctor set the time (with the Meet link), or sent a link from an older portal.
  const timeSet = !over && (!!order.consult_at || /^https:\/\/meet\.google\.com\//.test(order.meet_link ?? ""));

  const keys: Array<[ConsultStep["key"], string]> =
    mode === "clinic"
      ? [["booked", "Booked"], ["visit", "Clinic visit"], ["prescription", "Prescription"]]
      : [["booked", "Booked"], ["call", "Time set"], ["consult", "Consultation"], ["prescription", "Prescription"]];

  // How many steps are finished.
  const done = hasPrescription ? keys.length : over ? keys.length - 1 : timeSet ? 2 : 1;
  return keys.map(([key, label], i) => ({ key, label, state: i < done ? "done" : i === done ? "current" : "todo" }));
}

/** After this long without a time from the doctor, the patient is offered another doctor. */
export const LONG_WAIT_MINUTES = 60;

/**
 * How many minutes the patient has waited for the doctor's call, once that is
 * LONG_WAIT_MINUTES or more; otherwise null. Only for a consultation still waiting today:
 * not cancelled, finished or past its day, and there is no time yet (neither set by the
 * doctor nor picked by the patient when booking).
 */
export function longWaitMinutes(
  order: { status?: string | null; scheduled_date?: string | null; created_at?: string | null; call_status?: string | null; meet_link?: string | null; consult_at?: string | null },
  now = new Date(),
): number | null {
  if (consultStatus(order.status, order.scheduled_date, now) !== "upcoming") return null;
  if (order.call_status || order.meet_link || order.consult_at) return null;
  const booked = order.created_at ? Date.parse(order.created_at) : NaN;
  if (!Number.isFinite(booked)) return null;
  const minutes = Math.floor((now.getTime() - booked) / 60_000);
  return minutes >= LONG_WAIT_MINUTES ? minutes : null;
}

/**
 * The patient's likely time in a doctor's online session passed LONG_WAIT_MINUTES ago and
 * the doctor hasn't called them (no Meet link): the doctor is very late or didn't start.
 * longWaitMinutes doesn't cover these, as a session booking has a time from the start.
 */
export function sessionIsLate(
  order: { status?: string | null; scheduled_date?: string | null; call_status?: string | null; meet_link?: string | null; consult_at?: string | null; consult_token?: number | null },
  now = new Date(),
): boolean {
  if (!order.consult_token || !order.consult_at || order.meet_link || order.call_status) return false;
  if (consultStatus(order.status, order.scheduled_date, now) !== "upcoming") return false;
  const at = Date.parse(order.consult_at);
  return Number.isFinite(at) && now.getTime() - at >= LONG_WAIT_MINUTES * 60_000;
}

/** "1 hour", "1 hr 20 min", "3 hours": how long the patient has waited. */
export function waitedFor(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  const h = hours === 1 ? "1 hour" : `${hours} hours`;
  return rest >= 10 ? `${hours === 1 ? "1 hr" : `${hours} hr`} ${rest} min` : h;
}
