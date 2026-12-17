/**
 * When a doctor consultation is booked for (the owner, 16 Dec 2026): today "as soon as
 * possible" (the doctor then sets the time), or one of the doctor's free times today or on
 * one of the next six days. Free times come from the Partner doctor-directory: the doctor's
 * Consultation Slots in 15-minute times, none sooner than 30 minutes away, none taken.
 */
export const BOOKING_DAYS = 7;
const IST_MS = 330 * 60_000;

export interface BookingDay {
  date: string; // YYYY-MM-DD, India
  top: string; // "Today", "Tomorrow", "Fri"
  day: string; // "12"
  month: string; // "Nov"
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Today and the next six days, in India time. */
export function bookingDays(now = new Date()): BookingDay[] {
  const todayIst = new Date(now.getTime() + IST_MS);
  const base = Date.UTC(todayIst.getUTCFullYear(), todayIst.getUTCMonth(), todayIst.getUTCDate());
  return Array.from({ length: BOOKING_DAYS }, (_, i) => {
    const d = new Date(base + i * 86_400_000);
    return {
      date: d.toISOString().slice(0, 10),
      top: i === 0 ? "Today" : i === 1 ? "Tomorrow" : WEEKDAYS[d.getUTCDay()],
      day: String(d.getUTCDate()),
      month: MONTHS[d.getUTCMonth()],
    };
  });
}

/** "Today", "Tomorrow" or "Fri, 18 Dec", for a booking day. */
export function bookingDayText(day: BookingDay): string {
  return day.top === "Today" || day.top === "Tomorrow" ? day.top : `${day.top}, ${day.day} ${day.month}`;
}

export type DayPart = "morning" | "afternoon" | "evening";

export const DAY_PARTS: { key: DayPart; label: string }[] = [
  { key: "morning", label: "Morning" },
  { key: "afternoon", label: "Afternoon" },
  { key: "evening", label: "Evening" },
];

/** "10:30 AM" -> 630 minutes after midnight; null if it isn't a time. */
export function slotMinutes(label: string): number | null {
  const m = label.trim().match(/^(\d{1,2}):(\d{2}) (AM|PM)$/);
  if (!m) return null;
  const hour = (Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0);
  return hour * 60 + Number(m[2]);
}

/** Free times in morning (before 12 PM), afternoon (12 to 4 PM) and evening (from 4 PM). */
export function slotGroups(labels: string[]): Record<DayPart, string[]> {
  const groups: Record<DayPart, string[]> = { morning: [], afternoon: [], evening: [] };
  for (const label of labels) {
    const minutes = slotMinutes(label);
    if (minutes === null) continue;
    groups[minutes < 720 ? "morning" : minutes < 960 ? "afternoon" : "evening"].push(label);
  }
  return groups;
}

export interface TimeGroup {
  key: string;
  /** "12 PM – 4 PM", or "Morning" when the doctor's hours aren't known. */
  label: string;
  slots: string[];
}

/** "12:00 PM - 4:00 PM" -> [720, 960]; null if it isn't a range of times. */
export function hoursRange(label: string): [number, number] | null {
  const [from, to] = label.split(/\s*[-–]\s*/);
  const start = from ? slotMinutes(from) : null;
  const end = to ? slotMinutes(to) : null;
  return start !== null && end !== null && end > start ? [start, end] : null;
}

/** "12:00 PM - 4:00 PM" -> "12 PM – 4 PM". */
export const shortHours = (label: string) => label.replace(/:00(?= [AP]M)/g, "").replace(/\s*-\s*/, " – ");

/**
 * The free times under the doctor's own hours that day (the owner, 17 Dec 2026): a doctor who
 * sees patients 12 PM to 4 PM shows as "12 PM – 4 PM" with its times. Without the hours (an
 * older directory), by morning, afternoon and evening as before. Empty groups are left out.
 */
export function timeGroups(slots: string[], hours: string[]): TimeGroup[] {
  const ranges = hours.map((h) => ({ label: h, range: hoursRange(h) })).filter((h): h is { label: string; range: [number, number] } => !!h.range);
  if (!ranges.length) {
    const parts = slotGroups(slots);
    return DAY_PARTS.map((p) => ({ key: p.key, label: p.label, slots: parts[p.key] })).filter((g) => g.slots.length > 0);
  }
  const groups = ranges.map((h) => ({ key: h.label, label: shortHours(h.label), slots: [] as string[] }));
  for (const slot of slots) {
    const minutes = slotMinutes(slot);
    if (minutes === null) continue;
    const i = ranges.findIndex((h) => minutes >= h.range[0] && minutes < h.range[1]);
    if (i >= 0) groups[i].slots.push(slot);
  }
  return groups.filter((g) => g.slots.length > 0);
}

/** "Fever, Cold & cough. Since 3 days. BP 130/85, Sugar 140, Medicines: Metformin" */
export function bookingReason(problems: string[], note: string, health: { bp: string; sugar: string; medicines: string }): string {
  const said = [problems.join(", "), note.trim()].filter(Boolean).join(". ");
  return [
    said,
    health.bp ? `BP ${health.bp}` : "",
    health.sugar ? `Sugar ${health.sugar}` : "",
    health.medicines.trim() ? `Medicines: ${health.medicines.trim()}` : "",
  ]
    .filter(Boolean)
    .join(", ")
    .slice(0, 500);
}
