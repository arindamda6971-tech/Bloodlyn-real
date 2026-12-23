import { describe, expect, it } from "vitest";
import { earliestVisit, earliestVisitLabel, formatDistance, labDistanceKm, orderLabs, patientPoint, roughKmByPincode, toPoint } from "@/lib/lab-nearby";
import type { LabSlotsResult } from "@/hooks/useLabSlots";

// Kolkata: the patient at Park Street, labs about 1, 5, 10 and 20 km away.
const HOME = { latitude: 22.5535, longitude: 88.3529 };
const lab = (id: string, over: Record<string, unknown> = {}) => ({ id, vendor_id: `v-${id}`, rating: 4, reviews_count: 10, is_active: true, ...over });
const near = lab("near", { latitude: 22.5625, longitude: 88.3529 }); // ~1 km
const mid = lab("mid", { latitude: 22.5985, longitude: 88.3529 }); // ~5 km
const far = lab("far", { latitude: 22.6435, longitude: 88.3529 }); // ~10 km
const veryFar = lab("veryFar", { latitude: 22.7335, longitude: 88.3529 }); // ~20 km
const noPin = lab("noPin");
const ids = (labs: { id: string }[]) => labs.map((l) => l.id);

describe("where the patient and the labs are", () => {
  it("takes a real pin only", () => {
    expect(toPoint({ latitude: "22.5", longitude: "88.3" })).toEqual({ latitude: 22.5, longitude: 88.3 });
    expect(toPoint({ latitude: 0, longitude: 0 })).toBeNull();
    expect(toPoint({ latitude: null, longitude: 88 })).toBeNull();
    expect(labDistanceKm(noPin, HOME)).toBeNull();
    expect(labDistanceKm(near, null)).toBeNull();
    expect(labDistanceKm(mid, HOME)).toBeCloseTo(5, 0);
  });

  it("uses the default address with a pin, at the PIN being browsed", () => {
    const addresses = [
      { id: "a", address: "Flat 2, Salt Lake, Kolkata 700091", lat: 22.58, lon: 88.41 },
      { id: "b", address: "House 5, Park Street, Kolkata 700016", lat: HOME.latitude, lon: HOME.longitude },
      { id: "c", address: "No pin, Kolkata 700016", lat: null, lon: null },
    ];
    expect(patientPoint(addresses, "b", "700016")).toEqual(HOME);
    expect(patientPoint(addresses, "c", "700016")).toEqual(HOME); // the default has no pin
    expect(patientPoint(addresses, "b", "700091")).toEqual({ latitude: 22.58, longitude: 88.41 });
    expect(patientPoint(addresses, "b", "110001")).toBeNull(); // nothing saved in Delhi
  });

  it("says the distance simply", () => {
    expect(formatDistance(0.43)).toBe("450 m away");
    expect(formatDistance(0.02)).toBe("100 m away");
    expect(formatDistance(2.44)).toBe("2.4 km away");
    expect(formatDistance(12.6)).toBe("13 km away");
  });
});

describe("ordering labs", () => {
  it("recommends near before far, keeping the rating order inside each distance group", () => {
    // Incoming order is by rating: veryFar, far, mid, noPin, near.
    const labs = [veryFar, far, mid, noPin, near];
    // near (0-3 km), mid (3-7), then far (7-15) beside noPin in the middle group, veryFar last.
    expect(ids(orderLabs(labs, { sort: "recommended", from: HOME }))).toEqual(["near", "mid", "far", "noPin", "veryFar"]);
  });

  it("keeps the rating order when the patient has no pin", () => {
    const labs = [veryFar, far, mid, noPin, near];
    expect(ids(orderLabs(labs, { sort: "recommended", from: null }))).toEqual(ids(labs));
  });

  it("puts labs with missed visits this week below reliable ones, and closed labs last", () => {
    const closed = lab("closed", { latitude: 22.554, longitude: 88.353, is_active: false });
    const paused = lab("paused", { latitude: 22.554, longitude: 88.353, paused_until: "2099-01-01T00:00:00Z" });
    const reliability = new Map([["v-near", { missedVisits: 2, pausedUntil: null }]]);
    expect(ids(orderLabs([closed, paused, near, far], { sort: "recommended", from: HOME, reliability }))).toEqual(["far", "near", "closed", "paused"]);
    // A lab whose BloodLyn wallet is under the minimum counts as closed too.
    const onHold = lab("onHold", { latitude: 22.554, longitude: 88.353, bookings_on_hold: true });
    expect(ids(orderLabs([onHold, near, far], { sort: "nearest", from: HOME }))).toEqual(["near", "far", "onHold"]);
  });

  it("sorts by nearest, top rated and lowest price on request", () => {
    const labs = [veryFar, noPin, far, near, mid];
    expect(ids(orderLabs(labs, { sort: "nearest", from: HOME }))).toEqual(["near", "mid", "far", "veryFar", "noPin"]);
    const rated = [lab("a", { rating: 4.2, reviews_count: 5 }), lab("b", { rating: 4.8, reviews_count: 2 }), lab("c", { rating: 4.2, reviews_count: 40 }), lab("d", { rating: 0 })];
    expect(ids(orderLabs(rated, { sort: "rating", from: null }))).toEqual(["b", "c", "a", "d"]);
    const price: Record<string, number> = { a: 900, b: 450, c: 0, d: 600 };
    expect(ids(orderLabs(rated, { sort: "price", from: null, priceOf: (l) => price[l.id] }))).toEqual(["b", "d", "a", "c"]);
  });
});

describe("labs without a map pin", () => {
  it("guesses how far from the PIN codes, for the order only", () => {
    expect(roughKmByPincode("721424", "721424")).toBe(2);
    expect(roughKmByPincode("721436", "721424")).toBe(15);
    expect(roughKmByPincode("721507", "721424")).toBe(40);
    expect(roughKmByPincode("700016", "721424")).toBe(200);
    expect(roughKmByPincode("700016, 721424", "721424")).toBe(2); // the closest of several
    expect(roughKmByPincode("", "721424")).toBeNull();
    expect(roughKmByPincode("721424", null)).toBeNull();
  });

  it("nearest puts the patient's own town before a far one, and closed labs last", () => {
    // As seen in the app: only Oly had a map pin, and Jhargram came above Belda.
    const oly = lab("oly", { pincode: "721424", latitude: 22.5545, longitude: 88.3529 });
    const jhargram = lab("jhargram", { pincode: "721507" });
    const belda = lab("belda", { pincode: "721424" });
    const closedBelda = lab("closedBelda", { pincode: "721424", is_active: false });
    const labs = [jhargram, closedBelda, belda, oly];
    expect(ids(orderLabs(labs, { sort: "nearest", from: HOME, pincode: "721424" }))).toEqual(["oly", "belda", "jhargram", "closedBelda"]);
    // No GPS pin on the patient's address either: the PIN codes alone, ties as they came in.
    expect(ids(orderLabs(labs, { sort: "nearest", from: null, pincode: "721424" }))).toEqual(["belda", "oly", "jhargram", "closedBelda"]);
    expect(labDistanceKm(belda, HOME)).toBeNull(); // still no distance to show
  });

  it("a measured distance counts before a guess, and stars nobody gave don't count", () => {
    const pinless = lab("pinless", { pincode: "700016" });
    expect(ids(orderLabs([far, pinless, near], { sort: "nearest", from: HOME, pincode: "700016" }))).toEqual(["near", "pinless", "far"]);
    const made = lab("made", { rating: 4.9, reviews_count: 0 });
    const real = lab("real", { rating: 3, reviews_count: 2 });
    expect(ids(orderLabs([made, real], { sort: "rating", from: null }))).toEqual(["real", "made"]);
  });
});

describe("earliest visit", () => {
  // 23 Dec 2026, 5:00 AM in India (a Wednesday).
  const NOW = new Date("2026-12-22T23:30:00Z");
  const openEveryDay = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, { is_open: true, slots: [], slotCapacities: {} }]));
  const schedule = (over: Partial<LabSlotsResult> = {}): LabSlotsResult => ({ byDay: openEveryDay, availabilityByDate: {}, hasSchedule: true, ...over });

  it("is the first slot today that starts 30 minutes from now and isn't full", () => {
    const visit = earliestVisit(schedule(), NOW)!;
    expect(earliestVisitLabel(visit)).toBe("Today, 6 AM - 8 AM");
    const full = schedule({ availabilityByDate: { "2026-12-23": { "morning-6-8": { capacity: 2, booked: 2, remaining: 0 } } } });
    expect(earliestVisitLabel(earliestVisit(full, NOW)!)).toBe("Today, 8 AM - 10 AM");
  });

  it("moves to the next open day when today is closed or over", () => {
    const closedToday = schedule({ byDay: { ...openEveryDay, 3: { is_open: false, slots: [], slotCapacities: {} } } });
    expect(earliestVisitLabel(earliestVisit(closedToday, NOW)!)).toBe("Tomorrow, 6 AM - 8 AM");
    const evening = new Date("2026-12-23T12:00:00Z"); // 5:30 PM in India: today's last slot has started
    expect(earliestVisit(schedule(), evening)!.dayOffset).toBe(1);
  });

  it("is unknown without a schedule", () => {
    expect(earliestVisit(schedule({ hasSchedule: false }), NOW)).toBeNull();
    expect(earliestVisit(undefined, NOW)).toBeNull();
  });
});
