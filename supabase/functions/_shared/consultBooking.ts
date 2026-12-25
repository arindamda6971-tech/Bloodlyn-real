// How a patient books a doctor's time (the owner, 16 Dec 2026). The patient either picks
// one of the doctor's free times ("10:30 AM", served by the Partner doctor-directory from
// the doctor's Consultation Slots) or asks for today "as soon as possible", and the doctor
// then sets the time. Used by create-order and the booking screen, so both read a picked
// time the same way.

/** The booking for today with no time picked: the doctor sets one with the Meet link. */
export const AS_SOON_AS_POSSIBLE = "As soon as possible";

/** At most this many of the patient's lab reports go to the doctor with one booking. */
export const MAX_SHARED_REPORTS = 5;

/**
 * Since 17 Dec 2026 a patient books one of the doctor's online sessions, as the Partner
 * doctor-directory labels it (sessions.ts): "8:00 AM - 10:00 AM". The Partner side gives the
 * booking the session's next token and a likely time; the doctor calls patients in token order.
 */
const SESSION = /^\d{1,2}:\d{2} (AM|PM) - \d{1,2}:\d{2} (AM|PM)$/;

/** The session a doctor booking names, tidied, or null when it names a time or nothing. */
export function pickedSession(slot: string | null | undefined): string | null {
  const label = (slot ?? "").trim().replace(/\s*[-–]\s*/, " - ").replace(/\s+/g, " ").toUpperCase();
  return SESSION.test(label) ? label : null;
}

/** A free time as the Partner doctor-directory labels it (slots.ts slotLabel): "10:30 AM". */
const CLOCK = /^(\d{1,2}):(\d{2}) (AM|PM)$/;

/**
 * The moment a picked time stands for, in India time ("2026-12-18T10:30:00+05:30"), or
 * null when `slot` isn't a picked time (as soon as possible, or an older app's wording).
 */
export function pickedConsultAt(date: string | null | undefined, slot: string | null | undefined): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !slot) return null;
  const m = slot.trim().match(CLOCK);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour < 1 || hour > 12 || minute > 59) return null;
  if (m[3] === "PM" && hour < 12) hour += 12;
  if (m[3] === "AM" && hour === 12) hour = 0;
  return `${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+05:30`;
}

interface BookedOrder {
  id: string;
  order_number?: string | null;
  test_name?: string | null;
  scheduled_date?: string | null;
  scheduled_time_slot?: string | null;
}

/**
 * "Doctor appointment booked" for the patient's inbox (patient_notifications), and through
 * it their phone. create-order writes it once the doctor's side has taken the booking, so it
 * never tells of one that was refused. The words are in patient-alert-words.ts.
 */
export function consultBookedAlert(order: BookedOrder, userId: string, given: { token: number | null; at: string | null }) {
  return {
    user_id: userId,
    order_id: order.id,
    kind: "status",
    status: "booked",
    data: {
      order_number: order.order_number ?? null,
      test_name: order.test_name ?? null,
      scheduled_date: order.scheduled_date ?? null,
      scheduled_time_slot: order.scheduled_time_slot ?? null,
      consult_token: given.token,
      consult_at: given.at,
    },
    dedupe_key: `${order.id}:booked`,
  };
}

export interface SharedReport {
  /** The patient's lab order the report belongs to. */
  id: string;
  title: string;
  lab: string | null;
  /** When the lab sent it (ISO). */
  date: string | null;
  url: string;
}

interface ReportRow {
  id: string;
  test_name?: string | null;
  lab_name?: string | null;
  updated_at?: string | null;
  report_url?: string | null;
}

/** The reports a booking sends the doctor: the patient's own, with a file, at most five. */
export function sharedReportsFrom(rows: ReportRow[] | null | undefined, wanted: string[]): SharedReport[] {
  const order = [...new Set(wanted)].slice(0, MAX_SHARED_REPORTS);
  const byId = new Map((rows ?? []).map((r) => [r.id, r]));
  return order.flatMap((id) => {
    const row = byId.get(id);
    const url = row?.report_url?.trim() ?? "";
    if (!row || !/^https:\/\//.test(url)) return [];
    return [{
      id,
      title: (row.test_name || "Lab report").slice(0, 200),
      lab: row.lab_name ? row.lab_name.slice(0, 120) : null,
      date: row.updated_at ?? null,
      url,
    }];
  });
}
