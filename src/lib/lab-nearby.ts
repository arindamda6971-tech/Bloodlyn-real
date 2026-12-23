import { calculateDistanceKm } from "@/lib/labServiceability";
import { hasExactLocation } from "@/lib/precise-location";
import { isLabClosed, type LabReliability } from "@/lib/lab-reliability";
import { FIXED_COLLECTION_SLOTS, getLabSlotDates, isFixedSlotBookable, type FixedCollectionSlot, type LabSlotDate } from "@/lib/lab-slots";
import type { LabSlotsResult } from "@/hooks/useLabSlots";

/**
 * Labs listed the way food apps list restaurants: the PIN rule (labServesPincode) still
 * decides WHO serves the patient; distance, rating and price only change the ORDER and
 * add "2.4 km away". Distance is a straight line from the patient's saved address pin to
 * the lab's own pin, worked out here, so no map service is paid for.
 */

export type Point = { latitude: number; longitude: number };
export type LabSort = "recommended" | "nearest" | "rating" | "price";

type CoordinateRow = { latitude?: unknown; longitude?: unknown } | null | undefined;

type LabLike = {
  pincode?: string | null;
  latitude?: unknown;
  longitude?: unknown;
  rating?: number | null;
  reviews_count?: number | null;
  vendor_id?: string | null;
  is_active?: boolean | null;
  paused_until?: string | null;
  bookings_on_hold?: boolean | null;
};

/** A real map pin, or null (missing, not a number, or the 0,0 that means "never set"). */
export function toPoint(row: CoordinateRow): Point | null {
  if (!row || !hasExactLocation(row as { latitude?: number | string | null; longitude?: number | string | null })) return null;
  return { latitude: Number(row.latitude), longitude: Number(row.longitude) };
}

/**
 * The patient's point: the default address first, then any other saved address, taking
 * the first one with a GPS pin. When a PIN is being browsed, only an address at that PIN
 * counts, so a pin at home doesn't measure labs in another town.
 */
export function patientPoint(
  addresses: { id: string; address: string; lat?: number | null; lon?: number | null }[],
  defaultId: string | null,
  pincode: string | null | undefined,
): Point | null {
  const ordered = [...addresses].sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId));
  for (const a of ordered) {
    if (pincode && !a.address.includes(pincode)) continue;
    const point = toPoint({ latitude: a.lat, longitude: a.lon });
    if (point) return point;
  }
  return null;
}

/** Kilometres from the patient to the lab, or null when either has no pin. */
export function labDistanceKm(lab: object | null | undefined, from: Point | null): number | null {
  const to = toPoint(lab as CoordinateRow);
  if (!from || !to) return null;
  return calculateDistanceKm(from, to);
}

/**
 * About how far a lab without a map pin is, from the two PIN codes: the same PIN, the same
 * part of the postal district (first 4 digits), the same district (first 3), or farther.
 * Only for putting labs in order; a guessed distance is never shown. null without PINs.
 */
export function roughKmByPincode(labPincode: string | null | undefined, pincode: string | null | undefined): number | null {
  if (!pincode) return null;
  // Some labs keep several PINs in the field: the closest one counts.
  const guesses = (labPincode ?? "").split(/[,;\s]+/).filter((p) => /^\d{6}$/.test(p)).map((p) => {
    if (p === pincode) return 2;
    if (p.slice(0, 4) === pincode.slice(0, 4)) return 15;
    return p.slice(0, 3) === pincode.slice(0, 3) ? 40 : 200;
  });
  return guesses.length ? Math.min(...guesses) : null;
}

/** "450 m away", "2.4 km away", "12 km away". */
export function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(100, Math.round((km * 1000) / 50) * 50)} m away`;
  if (km < 10) return `${(Math.round(km * 10) / 10).toFixed(1)} km away`;
  return `${Math.round(km)} km away`;
}

// Recommended order keeps a better-rated lab above a slightly nearer one: labs are grouped
// by how far they are, and within a group they keep the incoming (rating) order. A lab
// without a pin sits in the middle group, so it isn't buried before it sets one.
const BAND_LIMITS_KM = [3, 7, 15];
const UNKNOWN_BAND = 2;
const distanceBand = (km: number | null) => {
  if (km === null) return UNKNOWN_BAND;
  const band = BAND_LIMITS_KM.findIndex((limit) => km <= limit);
  return band === -1 ? BAND_LIMITS_KM.length : band;
};

/**
 * Orders labs for the chosen sort. Closed or paused labs are always last. "recommended"
 * also keeps labs with missed visits this week below reliable ones (as rankByReliability
 * does), then near before far. "nearest" places a lab without a map pin by its PIN code
 * when `pincode` (the patient's) is given. Ties keep the order the labs came in.
 */
export function orderLabs<T extends LabLike>(
  labs: T[],
  opts: {
    sort: LabSort;
    from: Point | null;
    pincode?: string | null;
    reliability?: Map<string, LabReliability> | null;
    priceOf?: (lab: T) => number | null;
    now?: number;
  },
): T[] {
  const now = opts.now ?? Date.now();
  const reliability = opts.reliability instanceof Map ? opts.reliability : null;
  const rows = labs.map((lab, index) => {
    const km = labDistanceKm(lab, opts.from);
    const price = opts.priceOf?.(lab);
    return {
      lab,
      index,
      closed: isLabClosed(lab, now) ? 1 : 0,
      missed: lab.vendor_id ? reliability?.get(lab.vendor_id)?.missedVisits ?? 0 : 0,
      band: distanceBand(km),
      nearKm: km ?? roughKmByPincode(lab.pincode, opts.pincode) ?? Number.POSITIVE_INFINITY,
      // Stars without a review aren't a patient's rating (the lab shows "New").
      rating: Number(lab.reviews_count) > 0 ? Number(lab.rating) || 0 : 0,
      reviews: Number(lab.reviews_count) || 0,
      price: typeof price === "number" && price > 0 ? price : Number.POSITIVE_INFINITY,
    };
  });
  rows.sort((a, b) => {
    if (a.closed !== b.closed) return a.closed - b.closed;
    switch (opts.sort) {
      case "nearest":
        return (a.nearKm === b.nearKm ? 0 : a.nearKm - b.nearKm) || a.index - b.index;
      case "rating":
        return b.rating - a.rating || b.reviews - a.reviews || a.index - b.index;
      case "price":
        return a.price - b.price || a.index - b.index;
      default:
        return a.missed - b.missed || a.band - b.band || a.index - b.index;
    }
  });
  return rows.map((r) => r.lab);
}

export interface EarliestVisit {
  dayOffset: number;
  date: LabSlotDate;
  slot: FixedCollectionSlot;
}

/**
 * The first time a collector can come in the next days, by the booking screen's own rules:
 * the lab is open that day, the slot starts at least 30 minutes from now, and it isn't full.
 * null when the lab has no schedule or nothing is free.
 */
export function earliestVisit(slots: LabSlotsResult | null | undefined, now: Date = new Date(), dayCount = 3): EarliestVisit | null {
  if (!slots?.hasSchedule) return null;
  const dates = getLabSlotDates(dayCount, now);
  for (let i = 0; i < dates.length; i++) {
    const date = dates[i];
    if (!slots.byDay?.[date.dayOfWeek]?.is_open) continue;
    for (const slot of FIXED_COLLECTION_SLOTS) {
      if (!isFixedSlotBookable(slot, i, now)) continue;
      if (slots.availabilityByDate?.[date.fullDate]?.[slot.id]?.remaining === 0) continue;
      return { dayOffset: i, date, slot };
    }
  }
  return null;
}

/** "Today, 10 AM - 12 PM", "Tomorrow, 6 AM - 8 AM", "Thu 25 Dec, 8 AM - 10 AM". */
export function earliestVisitLabel(visit: EarliestVisit): string {
  const day = visit.dayOffset === 0 ? "Today" : visit.dayOffset === 1 ? "Tomorrow" : `${visit.date.day} ${visit.date.date} ${visit.date.month}`;
  return `${day}, ${visit.slot.time}`;
}
