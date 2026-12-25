import { describe, expect, it } from "vitest";
import {
  bucketForSlotStart,
  findFixedSlot,
  FIXED_COLLECTION_SLOTS,
  getLabSlotDates,
  hasCollectionWindowEnded,
  hasFixedSlotStarted,
  isFixedSlotBookable,
  isSameDaySlotBookable,
  parseSlotStartMinutes,
  hasTimeLeft,
  slotNote,
  toSortedSlotItems,
} from "@/lib/lab-slots";

describe("lab slot bucketing", () => {
  const bucketFor = (time: string) => {
    const start = parseSlotStartMinutes(time);
    expect(start).not.toBeNull();
    return bucketForSlotStart(start!);
  };

  it("keeps evening boundary slots out of Overnight", () => {
    expect(bucketFor("5:00 PM - 7:00 PM")).toBe("Evening");
    expect(bucketFor("9:59 PM - 10:30 PM")).toBe("Evening");
    expect(bucketFor("10:00 PM - 12:00 AM")).toBe("Evening");
  });

  it("starts Overnight only after midnight until before 5 AM", () => {
    expect(bucketFor("12:00 AM - 2:00 AM")).toBe("Overnight");
    expect(bucketFor("4:59 AM - 6:00 AM")).toBe("Overnight");
    expect(bucketFor("5:00 AM - 7:00 AM")).toBe("Morning");
  });

  it("sorts slots by parsed start time before display", () => {
    expect(
      toSortedSlotItems([
        "10:00 PM - 12:00 AM",
        "6:00 PM - 8:00 PM",
        "8:00 PM - 10:00 PM",
      ]).map((slot) => slot.time)
    ).toEqual([
      "6:00 PM - 8:00 PM",
      "8:00 PM - 10:00 PM",
      "10:00 PM - 12:00 AM",
    ]);
  });

  it("builds today's date/day in the lab timezone", () => {
    const dates = getLabSlotDates(1, new Date("2026-06-01T19:00:00.000Z"));

    expect(dates[0].fullDate).toBe("2026-06-02");
    expect(dates[0].day).toBe("Tue");
    expect(dates[0].dayOfWeek).toBe(2);
  });

  it("filters only same-day slots that have already started in the lab timezone", () => {
    const nowAtNinePmIst = new Date("2026-06-01T15:30:00.000Z");
    const eightPm = parseSlotStartMinutes("8:00 PM - 10:00 PM")!;
    const tenPm = parseSlotStartMinutes("10:00 PM - 12:00 AM")!;

    expect(isSameDaySlotBookable(eightPm, nowAtNinePmIst)).toBe(false);
    expect(isSameDaySlotBookable(tenPm, nowAtNinePmIst)).toBe(true);
  });

  it("exposes six consecutive two-hour collection windows", () => {
    expect(FIXED_COLLECTION_SLOTS.map((slot) => [slot.startMinutes, slot.endMinutes])).toEqual([
      [360, 480],
      [480, 600],
      [600, 720],
      [720, 840],
      [840, 960],
      [960, 1080],
    ]);
  });

  it("closes a slot for booking 30 minutes before it starts", () => {
    const nowAtNineAmIst = new Date("2026-06-01T03:30:00.000Z");
    const nowAtNineThirtyAmIst = new Date("2026-06-01T04:00:00.000Z");
    const nowAtNineThirtyOneAmIst = new Date("2026-06-01T04:01:00.000Z");

    expect(isFixedSlotBookable(FIXED_COLLECTION_SLOTS[0], 0, nowAtNineAmIst)).toBe(false);
    expect(isFixedSlotBookable(FIXED_COLLECTION_SLOTS[1], 0, nowAtNineAmIst)).toBe(false);
    // 10 AM is an hour away: the lab still has time to accept and send someone.
    expect(isFixedSlotBookable(FIXED_COLLECTION_SLOTS[2], 0, nowAtNineAmIst)).toBe(true);
    expect(isFixedSlotBookable(FIXED_COLLECTION_SLOTS[3], 0, nowAtNineAmIst)).toBe(true);
    // Exactly 30 minutes ahead is still bookable; a minute later it is too soon.
    expect(isFixedSlotBookable(FIXED_COLLECTION_SLOTS[2], 0, nowAtNineThirtyAmIst)).toBe(true);
    expect(isFixedSlotBookable(FIXED_COLLECTION_SLOTS[2], 0, nowAtNineThirtyOneAmIst)).toBe(false);
    expect(isFixedSlotBookable(FIXED_COLLECTION_SLOTS[0], 1, nowAtNineAmIst)).toBe(true);
  });

  it("tells a started slot from one that is only too soon", () => {
    const nowAtNineAmIst = new Date("2026-06-01T03:30:00.000Z");
    expect(hasFixedSlotStarted(FIXED_COLLECTION_SLOTS[1], 0, nowAtNineAmIst)).toBe(true);
    expect(hasFixedSlotStarted(FIXED_COLLECTION_SLOTS[2], 0, nowAtNineAmIst)).toBe(false);
    expect(hasFixedSlotStarted(FIXED_COLLECTION_SLOTS[0], 1, nowAtNineAmIst)).toBe(false);
  });

  it("says why a time can't be picked before how many places it has", () => {
    const nineAmIst = new Date("2026-06-01T03:30:00.000Z");
    const nineFortyAmIst = new Date("2026-06-01T04:10:00.000Z");
    const places = { capacity: 4, remaining: 4 };
    const [, eightAm, tenAm, noon] = FIXED_COLLECTION_SLOTS;

    // Used to say "4 places left" under a time that had gone.
    expect(slotNote(eightAm, 0, places, nineAmIst)).toBe("Time passed");
    expect(slotNote(tenAm, 0, places, nineFortyAmIst)).toBe("Booking closed");
    expect(slotNote(eightAm, 1, places, nineAmIst)).toBe("4 places left");
    expect(slotNote(noon, 0, { capacity: 4, remaining: 1 }, nineAmIst)).toBe("1 place left");
    expect(slotNote(noon, 0, { capacity: 4, remaining: 0 }, nineAmIst)).toBe("Full");
    expect(slotNote(eightAm, 0, { capacity: 0, remaining: 0 }, nineAmIst)).toBe("Not offered");
    // The lab hasn't set a number of places: nothing to say about a time that can be picked.
    expect(slotNote(noon, 0, undefined, nineAmIst)).toBeNull();
    expect(slotNote(noon, 0, { capacity: null, remaining: null }, nineAmIst)).toBeNull();
  });

  it("goes by India time, wherever the phone is", () => {
    // 1 June 8:45 PM in UTC is already 2 June 2:15 AM in India: every time of 2 June is ahead.
    expect(slotNote(FIXED_COLLECTION_SLOTS[0], 0, undefined, new Date("2026-06-01T20:45:00.000Z"))).toBeNull();
  });

  it("knows when today has no time left", () => {
    const at = (iso: string) => new Date(iso);
    expect(hasTimeLeft(0, at("2026-06-01T09:00:00.000Z"))).toBe(true); // 2:30 PM: 4 PM is still open
    expect(hasTimeLeft(0, at("2026-06-01T10:15:00.000Z"))).toBe(false); // 3:45 PM: under 30 minutes to it
    expect(hasTimeLeft(1, at("2026-06-01T10:15:00.000Z"))).toBe(true);
  });

  it("resolves exact two-hour slots before their repeated day-part labels", () => {
    expect(findFixedSlot("Morning (10 AM - 12 PM)")?.endMinutes).toBe(720);
    expect(findFixedSlot("Afternoon (2 PM - 4 PM)")?.endMinutes).toBe(960);
  });

  it("keeps legacy three-window orders compatible", () => {
    expect(findFixedSlot("Morning (6 AM - 10 AM)")?.endMinutes).toBe(600);
    expect(findFixedSlot("Afternoon (10 AM - 2 PM)")?.endMinutes).toBe(840);
    expect(findFixedSlot("Evening (2 PM - 6 PM)")?.endMinutes).toBe(1080);

    const elevenAmIst = new Date("2026-06-01T05:30:00.000Z");
    expect(hasCollectionWindowEnded("2026-06-01", "Morning (10 AM - 12 PM)", elevenAmIst)).toBe(false);
    expect(hasCollectionWindowEnded("2026-06-01", "Morning (6 AM - 10 AM)", elevenAmIst)).toBe(true);
  });
});