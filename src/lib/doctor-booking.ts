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

/** Whether the doctor has an online session that day; yes when the doctors' side didn't say. */
export const hasSessionOn = (doctor: { bookableDates?: string[] } | null | undefined, date: string): boolean =>
  !doctor?.bookableDates || doctor.bookableDates.includes(date);

type DoctorDays = { bookableDates?: string[]; fullDates?: string[]; fullToday?: boolean };

/** Whether that day has no token left, as far as the doctors' side said. */
export const fullOn = (doctor: DoctorDays | null | undefined, date: string, now = new Date()): boolean =>
  !!doctor && (!!doctor.fullDates?.includes(date) || (!!doctor.fullToday && date === bookingDays(now)[0].date));

/** The first day the doctor can be booked, or null when that isn't known (or there is none). */
export function nextBookableDay(doctor: DoctorDays, now = new Date()): BookingDay | null {
  if (!doctor.bookableDates) return null;
  return bookingDays(now).find((d) => hasSessionOn(doctor, d.date) && !fullOn(doctor, d.date, now)) ?? null;
}

/** The doctor's days are known and not one of them can still be booked. */
export const fullyBooked = (doctor: DoctorDays, now = new Date()): boolean => !!doctor.bookableDates && !nextBookableDay(doctor, now);

const GENDERS = ["Male", "Female", "Other"] as const;
export { GENDERS };

/**
 * A patient's name as a booking keeps it: tidied, without brackets or "|", which the
 * booking's own name uses ("Video Call with Dr A (Patient)"). Empty when it isn't a name.
 */
export function patientName(value: string): string {
  const name = value.replace(/[()|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return /\p{L}/u.test(name) && name.length >= 2 && name.toLowerCase() !== "me" ? name : "";
}

/** A whole age from 1 to 120, or null. */
export function patientAge(value: string): number | null {
  const age = /^\d{1,3}$/.test(value.trim()) ? Number(value) : NaN;
  return age >= 1 && age <= 120 ? age : null;
}

/** "10:30 AM" -> 630 minutes after midnight; null if it isn't a time. */
export function slotMinutes(label: string): number | null {
  const m = label.trim().match(/^(\d{1,2}):(\d{2}) (AM|PM)$/);
  if (!m) return null;
  const hour = (Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0);
  return hour * 60 + Number(m[2]);
}

/** What to call a session by when it starts: "8:00 AM" -> "Morning", "6:30 PM" -> "Evening". */
export function sessionName(starts: string): string {
  const minutes = slotMinutes(starts);
  if (minutes === null) return "Session";
  return minutes < 12 * 60 ? "Morning" : minutes < 17 * 60 ? "Afternoon" : "Evening";
}

/** "12:00 PM - 4:00 PM" -> "12 PM – 4 PM". */
export const shortHours = (label: string) => label.replace(/:00(?= [AP]M)/g, "").replace(/\s*-\s*/, " – ");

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
