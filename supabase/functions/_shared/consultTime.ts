/**
 * A doctor consultation's time (the owner, 16 Dec 2026). The doctor sets a time on the
 * booked day together with the Google Meet link; the patient sees it, is reminded on the
 * phone shortly before, and joins at that time. This replaced ringing the patient's app,
 * which reached them only while BloodLyn was open.
 *
 * The same file is in both projects (BloodLyn's and the Partner's supabase/functions/_shared):
 * keep the two identical, so the doctor's portal, the patient's app and both servers agree.
 */

/** India is UTC+5:30 all year. */
export const IST_OFFSET_MS = 330 * 60_000;
/** The patient's "Join" opens this long before the time. */
export const JOIN_OPENS_MINUTES = 10;
/** The patient's phone reminds them this long before the time. */
export const REMINDER_MINUTES = 10;
/** A time this little in the past is still fine (the doctor picked "now" a minute ago). */
export const PAST_GRACE_MINUTES = 5;
/** This long after the time without the patient joining, the doctor is told to phone them. */
export const NOT_JOINED_AFTER_MINUTES = 5;

const MINUTE = 60_000;

/** YYYY-MM-DD in India for an instant. */
export const istDay = (ms: number): string => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);

/** "16:30" in India for an instant. */
export const istHhmm = (ms: number): string => new Date(ms + IST_OFFSET_MS).toISOString().slice(11, 16);

/** The instant for a day (YYYY-MM-DD) and a time ("16:30") in India, or null if either is malformed. */
export function istInstant(day: string, hhmm: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null;
  const ms = Date.parse(`${day}T${hhmm}:00+05:30`);
  return Number.isFinite(ms) ? ms : null;
}

/** "4:30 PM" in India. */
export function istTimeLabel(ms: number): string {
  const [h, m] = istHhmm(ms).split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/**
 * Why this time can't be the consultation's time, in words for the doctor, or null when it
 * can: it must be on the booked day (India) and not already past.
 */
export function consultTimeProblem(consultAtMs: number, bookedDay: string | null | undefined, now = Date.now()): string | null {
  if (!Number.isFinite(consultAtMs)) return "Pick a time.";
  if (!bookedDay || istDay(consultAtMs) !== bookedDay) return "Pick a time on the booked day.";
  if (consultAtMs < now - PAST_GRACE_MINUTES * MINUTE) return "That time has passed. Pick a later time.";
  return null;
}

/** When the patient's "Join" opens for this time. */
export const joinOpensAt = (consultAtMs: number): number => consultAtMs - JOIN_OPENS_MINUTES * MINUTE;

/** When the patient's phone reminds them. */
export const reminderAt = (consultAtMs: number): number => consultAtMs - REMINDER_MINUTES * MINUTE;

/** The time has passed by NOT_JOINED_AFTER_MINUTES and the patient still hasn't joined. */
export const pastJoinTime = (consultAtMs: number, now = Date.now()): boolean =>
  now >= consultAtMs + NOT_JOINED_AFTER_MINUTES * MINUTE;
