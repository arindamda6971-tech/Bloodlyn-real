// What the booking watchdog does about one booking at one moment. Pure: no database, no
// clock of its own, so every rule is tested with fixed times (src/lib/booking-watchdog.test.ts).
//
// A booking the lab hasn't answered:
//   10 and 30 minutes after its clock starts, the lab is reminded; at the deadline it is
//   released (cancelled, the time freed, the patient told to book another lab).
//   The deadline is 2 hours after the clock starts, or 60 minutes before the visit window
//   starts, whichever is sooner, but never sooner than 30 minutes after it was booked.
//   Only daytime counts (7 AM to 9 PM, India time): a booking made at 8:55 PM has used 5
//   of its minutes by the morning. Reminders are never sent at night.
// A booking accepted with no collector:
//   the lab is reminded 90 and 30 minutes before the window (never at night: a reminder
//   due at night is sent at 7 AM, or at 8:30 PM the evening before if 7 AM is too late);
//   when the window starts the patient is told the lab has been reminded. It is never
//   cancelled automatically: the lab may send someone without updating the app.
// The watchdog is called only when something is due (nextWatchdogCheck): at the next moment
// these rules give a booking something new to do, and at least once a day at 7 AM.
import { normalizeCollectionSlot } from "./slot-capacity.ts";

const MIN = 60_000;
const IST_OFFSET = 330 * MIN;

export const WATCHDOG_RULES = {
  remindAcceptAfterMin: [10, 30] as const,
  releaseAfterMin: 120,
  releaseBeforeWindowMin: 60,
  minimumWaitMin: 30,
  remindAssignBeforeWindowMin: [90, 30] as const,
  /** Lab reminders are not sent between these hours (India time). */
  quietFromHour: 21,
  quietUntilHour: 7,
  /** A reminder too late for 7 AM goes out at this time the evening before. */
  eveningReminderMinutes: 20 * 60 + 30,
  /** Bookings whose window ended this long ago are left alone. */
  staleAfterWindowMin: 6 * 60,
};

export interface WatchedOrder {
  id: string;
  status: string | null;
  created_at: string;
  scheduled_date: string | null;
  scheduled_time_slot: string | null;
  delivery_partner_name?: string | null;
  delivery_partner_phone?: string | null;
  is_escalated?: boolean | null;
  test_name?: string | null;
  order_number?: string | null;
}

export type WatchAction =
  | { kind: "remind_accept" | "remind_accept_urgent"; key: string }
  | { kind: "release"; key: string; dueAt: string }
  | { kind: "remind_assign" | "remind_assign_urgent"; key: string }
  | { kind: "tell_patient_no_collector"; key: string };

const AWAITING_ANSWER = ["pending", "confirmed"];
const ACCEPTED_WITHOUT_COLLECTOR = ["accepted"];

const CONSULT = /^\s*(video call|audio call|physical appointment|clinic visit) with /i;
/** Doctor consultations are orders too; the watchdog leaves them to the doctor flow. */
export const isDoctorBooking = (o: Pick<WatchedOrder, "test_name" | "order_number">) =>
  CONSULT.test(o.test_name ?? "") || (o.order_number ?? "").startsWith("DOC");

/** Minutes since midnight, India time. */
const istMinutes = (t: number) => {
  const d = new Date(t + IST_OFFSET);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
/** The moment of `minutes` past midnight (India time) on the India day of `t`, plus `dayShift` days. */
const istAt = (t: number, minutes: number, dayShift = 0) => {
  const d = new Date(t + IST_OFFSET);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + dayShift) - IST_OFFSET + minutes * MIN;
};

export const isQuietHour = (t: number, rules = WATCHDOG_RULES) => {
  const m = istMinutes(t);
  return m >= rules.quietFromHour * 60 || m < rules.quietUntilHour * 60;
};

/** The next 7 AM (India time) at or after a moment in the quiet hours. */
const nextMorning = (t: number, rules = WATCHDOG_RULES) =>
  istMinutes(t) >= rules.quietFromHour * 60 ? istAt(t, rules.quietUntilHour * 60, 1) : istAt(t, rules.quietUntilHour * 60);

/** When the lab's time to answer starts: on booking, or at 7 AM for a night booking. */
export const answerClockStart = (createdAt: number, rules = WATCHDOG_RULES) =>
  isQuietHour(createdAt, rules) ? nextMorning(createdAt, rules) : createdAt;

/** `minutes` of daytime after `from`: the night (9 PM to 7 AM) doesn't count. */
export function addDaytimeMinutes(from: number, minutes: number, rules = WATCHDOG_RULES): number {
  let t = answerClockStart(from, rules);
  let left = minutes;
  for (let guard = 0; guard < 30; guard++) {
    const nightStarts = istAt(t, rules.quietFromHour * 60);
    if (t + left * MIN <= nightStarts) return t + left * MIN;
    left -= (nightStarts - t) / MIN;
    t = istAt(t, rules.quietUntilHour * 60, 1);
  }
  return t + left * MIN;
}

/**
 * A lab reminder due at `t`, moved out of the quiet hours: to 7 AM, or to the evening
 * before when 7 AM would be at or after `mustBeBefore`.
 */
export function outsideQuietHours(t: number, mustBeBefore: number, rules = WATCHDOG_RULES): number {
  if (!isQuietHour(t, rules)) return t;
  const morning = nextMorning(t, rules);
  if (morning < mustBeBefore) return morning;
  const dayShift = istMinutes(t) >= rules.quietFromHour * 60 ? 0 : -1;
  return istAt(t, rules.eveningReminderMinutes, dayShift);
}

/** The visit window's start and end, or null when the booking has no usable window. */
export function visitWindow(o: Pick<WatchedOrder, "scheduled_date" | "scheduled_time_slot">): { start: number; end: number } | null {
  const date = (o.scheduled_date ?? "").slice(0, 10);
  const slot = normalizeCollectionSlot(o.scheduled_time_slot);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !slot) return null;
  const start = Date.parse(`${date}T${slot.normalized.slice(0, 5)}:00+05:30`);
  const end = Date.parse(`${date}T${slot.normalized.slice(6, 11)}:00+05:30`);
  return Number.isNaN(start) || Number.isNaN(end) ? null : { start, end };
}

/** When a booking nobody answered is released. */
export function releaseDeadline(o: WatchedOrder, rules = WATCHDOG_RULES): number {
  const created = Date.parse(o.created_at);
  const window = visitWindow(o);
  const byAge = addDaytimeMinutes(created, rules.releaseAfterMin, rules);
  const byWindow = window ? window.start - rules.releaseBeforeWindowMin * MIN : Infinity;
  return Math.max(Math.min(byAge, byWindow), addDaytimeMinutes(created, rules.minimumWaitMin, rules));
}

const hasCollector = (o: WatchedOrder) =>
  Boolean((o.delivery_partner_name ?? "").trim() || (o.delivery_partner_phone ?? "").trim());

/** What is due now for this booking. Each action carries a key: sent once, however often this runs. */
export function watchdogActions(o: WatchedOrder, now: number, rules = WATCHDOG_RULES): WatchAction[] {
  const status = (o.status ?? "").toLowerCase();
  if (o.is_escalated || isDoctorBooking(o)) return [];
  const window = visitWindow(o);
  // Lab reminders wait for the morning; a release and the patient's alert don't.
  const labAwake = !isQuietHour(now, rules);

  if (AWAITING_ANSWER.includes(status)) {
    const created = Date.parse(o.created_at);
    if (Number.isNaN(created)) return [];
    const deadline = releaseDeadline(o, rules);
    if (now >= deadline) return [{ kind: "release", key: `release:${o.id}`, dueAt: new Date(deadline).toISOString() }];
    const actions: WatchAction[] = [];
    if (!labAwake) return actions;
    const [first, second] = rules.remindAcceptAfterMin;
    if (now >= addDaytimeMinutes(created, first, rules)) actions.push({ kind: "remind_accept", key: `remind_accept:${o.id}` });
    if (now >= addDaytimeMinutes(created, second, rules)) actions.push({ kind: "remind_accept_urgent", key: `remind_accept_urgent:${o.id}` });
    return actions;
  }

  if (ACCEPTED_WITHOUT_COLLECTOR.includes(status) && !hasCollector(o) && window) {
    // Long past its window: the missed-visit report covers it, nothing more to send.
    if (now > window.end + rules.staleAfterWindowMin * MIN) return [];
    const actions: WatchAction[] = [];
    const [first, second] = rules.remindAssignBeforeWindowMin;
    const firstAt = outsideQuietHours(window.start - first * MIN, window.start, rules);
    const secondAt = outsideQuietHours(window.start - second * MIN, window.start, rules);
    if (labAwake && now >= firstAt) actions.push({ kind: "remind_assign", key: `remind_assign:${o.id}:${o.scheduled_date}:${o.scheduled_time_slot}` });
    if (labAwake && now >= secondAt && secondAt > firstAt) {
      actions.push({ kind: "remind_assign_urgent", key: `remind_assign_urgent:${o.id}:${o.scheduled_date}:${o.scheduled_time_slot}` });
    }
    if (now >= window.start) actions.push({ kind: "tell_patient_no_collector", key: `${o.id}:no_collector_yet:${o.scheduled_date}` });
    return actions;
  }
  return [];
}

/** India date, YYYY-MM-DD, `days` from `now`. */
const indiaDate = (now: number, days = 0) => new Date(now + IST_OFFSET + days * 24 * 60 * MIN).toISOString().slice(0, 10);

/**
 * The bookings the watchdog reads, as one PostgREST `or` filter. Waiting for the lab: made in
 * the last 3 days. Waiting for a collector: visit from yesterday to tomorrow. The time is
 * quoted because PostgREST reads "." and ":" in a filter.
 */
export const watchFilter = (now: number) =>
  `and(status.in.(pending,confirmed),created_at.gte."${new Date(now - 3 * 24 * 60 * MIN).toISOString()}"),` +
  `and(status.eq.accepted,scheduled_date.gte.${indiaDate(now, -1)},scheduled_date.lte.${indiaDate(now, 1)})`;

/** The next 7 AM or 9 PM (India time) after `now`: when lab reminders start or stop. */
function quietHourChanges(now: number, rules = WATCHDOG_RULES): number[] {
  return [rules.quietUntilHour * 60, rules.quietFromHour * 60].map((minutes) => {
    const today = istAt(now, minutes);
    return today > now ? today : istAt(now, minutes, 1);
  });
}

/** Every moment after `now` at which watchdogActions may answer differently for this booking. */
function turningPoints(o: WatchedOrder, now: number, rules = WATCHDOG_RULES): number[] {
  const points = quietHourChanges(now, rules);
  const created = Date.parse(o.created_at);
  if (!Number.isNaN(created)) {
    for (const after of rules.remindAcceptAfterMin) points.push(addDaytimeMinutes(created, after, rules));
    points.push(releaseDeadline(o, rules));
  }
  const window = visitWindow(o);
  if (window) {
    for (const before of rules.remindAssignBeforeWindowMin) {
      points.push(outsideQuietHours(window.start - before * MIN, window.start, rules));
    }
    points.push(window.start);
  }
  return points.filter((t) => t > now);
}

/**
 * When this booking next has something new to do: the first moment after `now` at which
 * watchdogActions gives an action not already due now. Null when nothing more will come.
 * It asks watchdogActions itself, so it can never drift from the rules above.
 */
export function nextCheckAt(o: WatchedOrder, now: number, rules = WATCHDOG_RULES): number | null {
  const dueNow = new Set(watchdogActions(o, now, rules).map((a) => a.key));
  const points = [...new Set(turningPoints(o, now, rules))].sort((a, b) => a - b);
  for (const t of points) {
    if (watchdogActions(o, t, rules).some((a) => !dueNow.has(a.key))) return t;
  }
  return null;
}

/**
 * When the watchdog must be called again after a run at `now`: the soonest booking with
 * something new to do, or the next 7 AM, when the next day's visits come into view.
 * A run that hit an error is called again in a minute.
 */
export function nextWatchdogCheck(orders: WatchedOrder[], now: number, hadErrors = false, rules = WATCHDOG_RULES): number {
  if (hadErrors) return now + MIN;
  let next = quietHourChanges(now, rules)[0];
  for (const o of orders) {
    const t = nextCheckAt(o, now, rules);
    if (t !== null && t < next) next = t;
  }
  return next;
}

/** When to try a failed delivery again: 1, 5, 15, 60 minutes, then hourly; null after 24 hours. */
export function nextAttemptAt(attempts: number, firstQueuedAt: number, now: number): number | null {
  if (now - firstQueuedAt >= 24 * 60 * MIN) return null;
  const waits = [1, 5, 15, 60];
  return now + (waits[Math.min(attempts - 1, waits.length - 1)] ?? 60) * MIN;
}
