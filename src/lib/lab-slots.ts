export type SlotBucket = "Morning" | "Afternoon" | "Evening" | "Overnight";

export const LAB_SLOT_TIME_ZONE = "Asia/Kolkata";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_TO_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export interface SlotItem {
  id: string;
  time: string;
  label: SlotBucket;
  startHour: number;
  startMinutes: number;
}

export interface LabSlotDate {
  day: string;
  date: number;
  month: string;
  fullDate: string;
  dayOfWeek: number;
  available: boolean;
}

export function parseSlotStartMinutes(raw: string): number | null {
  const match = raw.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i);
  if (!match) return null;

  let hour = Number(match[1]);
  const minutes = Number(match[2] ?? "0");
  const ampm = match[3].toUpperCase();

  if (hour < 1 || hour > 12 || minutes < 0 || minutes > 59) return null;
  if (ampm === "PM" && hour !== 12) hour += 12;
  if (ampm === "AM" && hour === 12) hour = 0;

  return hour * 60 + minutes;
}

export function bucketForSlotStart(startMinutes: number): SlotBucket {
  const hour = Math.floor(startMinutes / 60);

  if (hour >= 5 && hour < 12) return "Morning";
  if (hour >= 12 && hour < 17) return "Afternoon";
  if (hour >= 17 && hour < 24) return "Evening";
  return "Overnight";
}

function getPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((part) => part.type === type)?.value ?? "";
}

export function getCurrentLabSlotMinutes(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: LAB_SLOT_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  return Number(getPart(parts, "hour")) * 60 + Number(getPart(parts, "minute"));
}

export function isSameDaySlotBookable(startMinutes: number, now: Date = new Date()): boolean {
  return startMinutes > getCurrentLabSlotMinutes(now);
}

export function getLabSlotDates(count = 7, now: Date = new Date()): LabSlotDate[] {
  return Array.from({ length: count }, (_, i) => {
    const target = new Date(now.getTime() + i * DAY_MS);
    const dateParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: LAB_SLOT_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(target);
    const labelParts = new Intl.DateTimeFormat("en-US", {
      timeZone: LAB_SLOT_TIME_ZONE,
      weekday: "short",
      month: "short",
      day: "numeric",
    }).formatToParts(target);
    const weekday = getPart(labelParts, "weekday");
    const month = getPart(labelParts, "month");
    const day = Number(getPart(dateParts, "day"));
    const numericMonth = getPart(dateParts, "month");
    const year = getPart(dateParts, "year");

    return {
      day: weekday,
      date: day,
      month,
      fullDate: `${year}-${numericMonth}-${String(day).padStart(2, "0")}`,
      dayOfWeek: WEEKDAY_TO_INDEX[weekday] ?? 0,
      available: true,
    };
  });
}

export function toSortedSlotItems(raw: string[] | null | undefined): SlotItem[] {
  if (!Array.isArray(raw)) return [];

  return raw
    .map((time) => {
      const startMinutes = parseSlotStartMinutes(time);
      if (startMinutes === null) return null;

      return {
        id: time,
        time,
        startHour: Math.floor(startMinutes / 60),
        startMinutes,
        label: bucketForSlotStart(startMinutes),
      } satisfies SlotItem;
    })
    .filter((slot): slot is SlotItem => slot !== null)
    .sort((a, b) => a.startMinutes - b.startMinutes || a.time.localeCompare(b.time));
}
/* ------------------------------------------------------------------
 * Fixed collection slots (blood test, ECG, BP — one shared system)
 * ------------------------------------------------------------------ */

export interface FixedCollectionSlot {
  id: string;
  label: Exclude<SlotBucket, "Overnight">;
  /** Human readable range, e.g. "6 AM - 10 AM" */
  time: string;
  /** Short note shown under the slot name */
  note: string;
  startMinutes: number;
  endMinutes: number;
  /** Value persisted on the order, e.g. "Morning (6 AM - 8 AM)" */
  display: string;
}

export const FIXED_COLLECTION_SLOTS: FixedCollectionSlot[] = [
  {
    id: "morning-6-8",
    label: "Morning",
    time: "6 AM - 8 AM",
    note: "Early morning collection",
    startMinutes: 6 * 60,
    endMinutes: 8 * 60,
    display: "Morning (6 AM - 8 AM)",
  },
  {
    id: "morning-8-10",
    label: "Morning",
    time: "8 AM - 10 AM",
    note: "Morning collection",
    startMinutes: 8 * 60,
    endMinutes: 10 * 60,
    display: "Morning (8 AM - 10 AM)",
  },
  {
    id: "morning-10-12",
    label: "Morning",
    time: "10 AM - 12 PM",
    note: "Late morning collection",
    startMinutes: 10 * 60,
    endMinutes: 12 * 60,
    display: "Morning (10 AM - 12 PM)",
  },
  {
    id: "afternoon-12-2",
    label: "Afternoon",
    time: "12 PM - 2 PM",
    note: "Afternoon collection",
    startMinutes: 12 * 60,
    endMinutes: 14 * 60,
    display: "Afternoon (12 PM - 2 PM)",
  },
  {
    id: "afternoon-2-4",
    label: "Afternoon",
    time: "2 PM - 4 PM",
    note: "Afternoon collection",
    startMinutes: 14 * 60,
    endMinutes: 16 * 60,
    display: "Afternoon (2 PM - 4 PM)",
  },
  {
    id: "evening-4-6",
    label: "Evening",
    time: "4 PM - 6 PM",
    note: "Evening collection",
    startMinutes: 16 * 60,
    endMinutes: 18 * 60,
    display: "Evening (4 PM - 6 PM)",
  },
];

/**
 * A slot closes for booking (and for moving a booking to it) this long before it starts
 * (e.g. the 10 AM slot closes at 9:30 AM): the lab still has the whole 2-hour window to
 * send a collector, and can decline a booking it can't reach without it counting against
 * it. The server refuses the same times: supabase/functions/_shared/booking-window.ts.
 */
export const BOOKING_NOTICE_MINUTES = 30;

const minutesUntilFixedSlot = (slot: Pick<FixedCollectionSlot, "startMinutes">, dayOffset: number, now: Date) =>
  dayOffset * 24 * 60 + slot.startMinutes - getCurrentLabSlotMinutes(now);

/** A slot is bookable only if it starts at least BOOKING_NOTICE_MINUTES from now (India time). */
export function isFixedSlotBookable(
  slot: Pick<FixedCollectionSlot, "startMinutes">,
  dayOffset: number,
  now: Date = new Date()
): boolean {
  return minutesUntilFixedSlot(slot, dayOffset, now) >= BOOKING_NOTICE_MINUTES;
}

/** Whether the slot's start time has arrived. */
export function hasFixedSlotStarted(
  slot: Pick<FixedCollectionSlot, "startMinutes">,
  dayOffset: number,
  now: Date = new Date()
): boolean {
  return minutesUntilFixedSlot(slot, dayOffset, now) <= 0;
}

/** True while at least one collection time can still be booked that day, by the clock alone. */
export const hasTimeLeft = (dayOffset: number, now: Date = new Date()): boolean =>
  FIXED_COLLECTION_SLOTS.some((slot) => isFixedSlotBookable(slot, dayOffset, now));

/** What is written under a collection time, or null when there is nothing to say. */
export function slotNote(
  slot: Pick<FixedCollectionSlot, "startMinutes">,
  dayOffset: number,
  availability: { capacity?: number | null; remaining?: number | null } | null | undefined,
  now: Date = new Date()
): string | null {
  if (availability?.capacity === 0) return "Not offered";
  if (hasFixedSlotStarted(slot, dayOffset, now)) return "Time passed";
  if (!isFixedSlotBookable(slot, dayOffset, now)) return "Booking closed";
  const left = availability?.remaining;
  if (left === null || left === undefined) return null;
  if (left === 0) return "Full";
  return `${left} ${left === 1 ? "place" : "places"} left`;
}

/** Resolve a stored slot string back to a fixed slot (label match). */
export function findFixedSlot(value: string | null | undefined): FixedCollectionSlot | undefined {
  if (!value) return undefined;
  const v = value.toLowerCase().replace(/\s+/g, " ").trim();
  const exactSlot = FIXED_COLLECTION_SLOTS.find(
    (slot) => slot.id === v || slot.display.toLowerCase() === v || v.includes(slot.time.toLowerCase())
  );
  if (exactSlot) return exactSlot;

  // Existing orders used three wider windows. Keep their original end times so
  // tracking and the missed-collection action remain backward compatible.
  if (v.includes("morning")) {
    return { ...FIXED_COLLECTION_SLOTS[1], id: "legacy-morning", time: "6 AM - 10 AM", startMinutes: 6 * 60, endMinutes: 10 * 60, display: value };
  }
  if (v.includes("afternoon")) {
    return { ...FIXED_COLLECTION_SLOTS[3], id: "legacy-afternoon", time: "10 AM - 2 PM", startMinutes: 10 * 60, endMinutes: 14 * 60, display: value };
  }
  if (v.includes("evening")) {
    return { ...FIXED_COLLECTION_SLOTS[5], id: "legacy-evening", time: "2 PM - 6 PM", startMinutes: 14 * 60, endMinutes: 18 * 60, display: value };
  }
  return undefined;
}

/* ------------------------------------------------------------------
 * Shared lab-schedule mapping (blood test schedule === BP / ECG schedule)
 * ------------------------------------------------------------------ */

/**
 * Resolves whether a lab is open on a given day offset (0 = today, 1 = tomorrow, …)
 * using the exact same Partner-dashboard schedule source the blood-test flow uses.
 *
 * - `byDay` undefined / still loading  → treated as open (never blocks the UI)
 * - lab has no published schedule rows → closed (mirrors the blood-test flow)
 */
export function isLabOpenOnDayOffset(
  byDay: Record<number, { is_open: boolean }> | undefined,
  hasSchedule: boolean,
  dayOffset: number,
  now: Date = new Date()
): boolean {
  if (!byDay) return true;
  if (!hasSchedule) return false;
  const dates = getLabSlotDates(dayOffset + 1, now);
  const target = dates[dayOffset];
  if (!target) return false;
  return !!byDay[target.dayOfWeek]?.is_open;
}

/* ------------------------------------------------------------------
 * Collection window helpers (used by the tracking "was your blood
 * collected?" prompt — the "No" answer only unlocks after the slot ends)
 * ------------------------------------------------------------------ */

/** IST calendar date (yyyy-mm-dd) for a given instant. */
export function getLabSlotDateKey(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: LAB_SLOT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * True when the booked collection window has fully elapsed.
 * Orders without a schedule (ASAP) are treated as elapsed.
 */
/** The collector may be a little late (traffic, the previous house): no report before this. */
export const MISSED_VISIT_GRACE_MINUTES = 30;
/** "As soon as possible" bookings have no slot: a missed visit can be reported this long after booking. */
export const ASAP_MISSED_VISIT_HOURS = 3;

/**
 * When the patient can first report "No one came": 30 minutes after the booked slot ends
 * (the end of that day when the slot is unknown), or 3 hours after an "as soon as
 * possible" booking. If the collector said he is running late, not before the
 * "arriving by" time it gave. There is no last moment. Null when it can't be worked out
 * (then reporting is open). India time; the database applies the same rule.
 */
export function missedVisitReportOpensAt(
  scheduledDate: string | null | undefined,
  scheduledTimeSlot: string | null | undefined,
  createdAt?: string | null,
  lateUntil?: string | null
): number | null {
  const late = lateUntil ? Date.parse(lateUntil) : NaN;
  const base = slotReportOpensAt(scheduledDate, scheduledTimeSlot, createdAt);
  if (Number.isNaN(late)) return base;
  return base === null ? late : Math.max(base, late);
}

function slotReportOpensAt(
  scheduledDate: string | null | undefined,
  scheduledTimeSlot: string | null | undefined,
  createdAt?: string | null
): number | null {
  if (!scheduledDate) {
    const booked = createdAt ? Date.parse(createdAt) : NaN;
    return Number.isNaN(booked) ? null : booked + ASAP_MISSED_VISIT_HOURS * 3_600_000;
  }
  const dayStart = Date.parse(`${scheduledDate.slice(0, 10)}T00:00:00+05:30`);
  if (Number.isNaN(dayStart)) return null;
  const endMinutes = findFixedSlot(scheduledTimeSlot)?.endMinutes ?? 24 * 60;
  return dayStart + (endMinutes + MISSED_VISIT_GRACE_MINUTES) * 60_000;
}

/** "No one came" can be reported now. */
export function canReportMissedVisit(
  scheduledDate: string | null | undefined,
  scheduledTimeSlot: string | null | undefined,
  createdAt?: string | null,
  now: Date = new Date(),
  lateUntil?: string | null
): boolean {
  const opensAt = missedVisitReportOpensAt(scheduledDate, scheduledTimeSlot, createdAt, lateUntil);
  return opensAt === null || now.getTime() >= opensAt;
}

export function hasCollectionWindowEnded(
  scheduledDate: string | null | undefined,
  scheduledTimeSlot: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!scheduledDate) return true;
  const today = getLabSlotDateKey(now);
  const day = scheduledDate.slice(0, 10);
  if (day < today) return true;
  if (day > today) return false;
  const slot = findFixedSlot(scheduledTimeSlot);
  if (!slot) return true;
  return getCurrentLabSlotMinutes(now) >= slot.endMinutes;
}
