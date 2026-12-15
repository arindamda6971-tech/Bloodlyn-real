// Shared by reschedule-order and the app: where a booking may be moved to.
//
// The rule: a booking moves only to the next day after its booked date (from
// today if that date has passed). A day the lab is closed, or has no free time
// left, is skipped for the day after it.

/** How far ahead the next open day is looked for, matching lab-slots' 8 days. */
export const RESCHEDULE_DAYS_AHEAD = 7;

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Today's date in India as YYYY-MM-DD. */
export const istToday = (now: Date = new Date()) => new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

export const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * How long before a collection time starts it can still be booked or moved to. The lab
 * needs a moment to accept before the window starts, and then has the whole window to
 * send a collector; a booking it can't reach in time it declines, which never counts
 * against it. 2 hours turned patients away from times a lab could easily make. The
 * app's slot pickers use the same number (src/lib/lab-slots.ts BOOKING_NOTICE_MINUTES).
 */
export const BOOKING_NOTICE_MINUTES = 30;

const NOTICE_TEXT = "Please pick a collection time at least 30 minutes from now, so the lab can reach you in time.";

/**
 * Why a collection time can't be booked now, or null when it can. `normalizedSlot` is
 * the slot's "HH:MM-HH:MM" form, `date` its day in India (YYYY-MM-DD, or longer).
 */
export function slotNoticeProblem(date: string, normalizedSlot: string, now: Date = new Date()): string | null {
  const day = date.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(normalizedSlot)) {
    return "Invalid collection time";
  }
  const start = Date.parse(`${day}T${normalizedSlot.slice(0, 5)}:00+05:30`);
  if (Number.isNaN(start)) return "Invalid collection time";
  if (start <= now.getTime()) return "That collection time has already started. Please pick a later slot.";
  if (start - now.getTime() < BOOKING_NOTICE_MINUTES * 60_000) return NOTICE_TEXT;
  return null;
}

/**
 * Why a collection time can't be used, or null when it can. `normalizedSlot`
 * is the slot's "HH:MM-HH:MM" form; a slot that has already started, or starts
 * in under BOOKING_NOTICE_MINUTES, is too late.
 */
export function rescheduleTargetProblem(date: string, normalizedSlot: string, now: Date = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Invalid collection time";
  const problem = slotNoticeProblem(date, normalizedSlot, now);
  if (problem) return problem;
  if (date > addDays(istToday(now), RESCHEDULE_DAYS_AHEAD)) return `Please pick a date within the next ${RESCHEDULE_DAYS_AHEAD} days.`;
  return null;
}

/** One of the lab's collection times on a day, with how many places are left. */
export interface SlotPlaces {
  normalized: string;
  remaining: number;
}

/** date (YYYY-MM-DD) → the lab's times that day. Missing or empty means closed. */
export type LabDays = Record<string, SlotPlaces[]>;

/** The first day to look at: the day after the booking, or today if that has passed. */
export function rescheduleSearchStart(bookedDate: string | null | undefined, now: Date = new Date()): string {
  const today = istToday(now);
  const dayAfter = bookedDate && /^\d{4}-\d{2}-\d{2}/.test(bookedDate) ? addDays(bookedDate.slice(0, 10), 1) : today;
  return dayAfter > today ? dayAfter : today;
}

/** The one day a booking can move to, or null when the lab has no free time soon. */
export function nextRescheduleDate(bookedDate: string | null | undefined, labDays: LabDays, now: Date = new Date()): string | null {
  const last = addDays(istToday(now), RESCHEDULE_DAYS_AHEAD);
  for (let date = rescheduleSearchStart(bookedDate, now); date <= last; date = addDays(date, 1)) {
    const free = (labDays[date] ?? []).some((slot) => slot.remaining > 0 && rescheduleTargetProblem(date, slot.normalized, now) === null);
    if (free) return date;
  }
  return null;
}
