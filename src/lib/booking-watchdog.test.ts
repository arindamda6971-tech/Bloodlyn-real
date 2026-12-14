import { describe, it, expect } from "vitest";
import {
  nextAttemptAt,
  releaseDeadline,
  visitWindow,
  watchdogActions,
  type WatchedOrder,
} from "../../supabase/functions/_shared/booking-watchdog";

// India time, "2026-12-15T10:00" → that moment.
const at = (s: string) => Date.parse(`${s}:00+05:30`);
const iso = (s: string) => new Date(at(s)).toISOString();
const kinds = (o: WatchedOrder, now: string) => watchdogActions(o, at(now)).map((a) => a.kind);

const booking = (over: Partial<WatchedOrder> = {}): WatchedOrder => ({
  id: "o1",
  status: "pending",
  created_at: iso("2026-12-15T10:00"),
  scheduled_date: "2026-12-16",
  scheduled_time_slot: "Morning (8 AM - 10 AM)",
  delivery_partner_name: null,
  test_name: "Complete Blood Count",
  order_number: "BL1001",
  ...over,
});

describe("a booking the lab hasn't answered", () => {
  it("reminds the lab at 10 and 30 minutes, then releases it after 2 hours", () => {
    const o = booking();
    expect(kinds(o, "2026-12-15T10:09")).toEqual([]);
    expect(kinds(o, "2026-12-15T10:10")).toEqual(["remind_accept"]);
    expect(kinds(o, "2026-12-15T10:30")).toEqual(["remind_accept", "remind_accept_urgent"]);
    expect(kinds(o, "2026-12-15T11:59")).toEqual(["remind_accept", "remind_accept_urgent"]);
    expect(kinds(o, "2026-12-15T12:00")).toEqual(["release"]);
  });

  it("releases it 60 minutes before the window when that comes sooner", () => {
    const o = booking({ scheduled_date: "2026-12-15", scheduled_time_slot: "Afternoon (12 PM - 2 PM)" });
    expect(releaseDeadline(o)).toBe(at("2026-12-15T11:00"));
  });

  it("always gives the lab at least 30 minutes", () => {
    const o = booking({ created_at: iso("2026-12-15T11:45"), scheduled_date: "2026-12-15", scheduled_time_slot: "Afternoon (12 PM - 2 PM)" });
    expect(releaseDeadline(o)).toBe(at("2026-12-15T12:15"));
  });

  it("counts only daytime: booked at 8:55 PM, the 2 hours end at 8:55 AM", () => {
    const o = booking({ created_at: iso("2026-12-15T20:55"), scheduled_date: "2026-12-16", scheduled_time_slot: "Afternoon (2 PM - 4 PM)" });
    expect(releaseDeadline(o)).toBe(at("2026-12-16T08:55"));
    expect(kinds(o, "2026-12-15T23:00")).toEqual([]); // no reminder at night
    expect(kinds(o, "2026-12-16T07:04")).toEqual([]);
    expect(kinds(o, "2026-12-16T07:05")).toEqual(["remind_accept"]);
  });

  it("starts the clock at 7 AM for a night booking, still releasing before the window", () => {
    const o = booking({ created_at: iso("2026-12-15T23:00") }); // for 8-10 AM next day
    expect(releaseDeadline(o)).toBe(at("2026-12-16T07:30"));
    expect(kinds(o, "2026-12-16T07:10")).toEqual(["remind_accept"]);
    expect(kinds(o, "2026-12-16T07:30")).toEqual(["release"]);
  });

  it("gives each action a key, so it is sent once however often the watchdog runs", () => {
    const keys = watchdogActions(booking(), at("2026-12-15T10:40")).map((a) => a.key);
    expect(keys).toEqual(["remind_accept:o1", "remind_accept_urgent:o1"]);
    expect(watchdogActions(booking(), at("2026-12-15T12:00"))[0]).toEqual({ kind: "release", key: "release:o1", dueAt: iso("2026-12-15T12:00") });
  });
});

describe("a booking accepted with no collector", () => {
  const accepted = (over: Partial<WatchedOrder> = {}) =>
    booking({ status: "accepted", scheduled_date: "2026-12-16", scheduled_time_slot: "Morning (10 AM - 12 PM)", ...over });

  it("reminds the lab 90 and 30 minutes before, and tells the patient when the window starts", () => {
    const o = accepted();
    expect(kinds(o, "2026-12-16T08:29")).toEqual([]);
    expect(kinds(o, "2026-12-16T08:30")).toEqual(["remind_assign"]);
    expect(kinds(o, "2026-12-16T09:30")).toEqual(["remind_assign", "remind_assign_urgent"]);
    expect(kinds(o, "2026-12-16T10:00")).toEqual(["remind_assign", "remind_assign_urgent", "tell_patient_no_collector"]);
  });

  it("is never released automatically", () => {
    expect(kinds(accepted(), "2026-12-16T11:59")).not.toContain("release");
  });

  it("reminds the evening before for a 6 AM window, never at night", () => {
    const o = accepted({ scheduled_time_slot: "Morning (6 AM - 8 AM)" });
    expect(kinds(o, "2026-12-15T20:29")).toEqual([]);
    expect(kinds(o, "2026-12-15T20:30")).toEqual(["remind_assign"]);
    expect(kinds(o, "2026-12-16T06:00")).toEqual(["tell_patient_no_collector"]); // lab reminders wait for 7 AM
  });

  it("stops once a collector is assigned", () => {
    expect(kinds(accepted({ delivery_partner_name: "Raju" }), "2026-12-16T10:00")).toEqual([]);
  });

  it("leaves bookings long past their window to the missed-visit report", () => {
    expect(kinds(accepted(), "2026-12-16T18:01")).toEqual([]);
  });
});

describe("bookings the watchdog leaves alone", () => {
  it("skips doctor consultations and missed-visit reports", () => {
    expect(kinds(booking({ test_name: "Video Call with Dr Sen (Rina)" }), "2026-12-15T12:00")).toEqual([]);
    expect(kinds(booking({ order_number: "DOC12" }), "2026-12-15T12:00")).toEqual([]);
    expect(kinds(booking({ is_escalated: true }), "2026-12-15T12:00")).toEqual([]);
  });

  it("skips finished and cancelled bookings", () => {
    for (const status of ["partner_assigned", "sample_collected", "report_ready", "cancelled"]) {
      expect(kinds(booking({ status }), "2026-12-15T12:00")).toEqual([]);
    }
  });
});

describe("visit windows and retries", () => {
  it("reads the visit window from the booked slot", () => {
    expect(visitWindow(booking())).toEqual({ start: at("2026-12-16T08:00"), end: at("2026-12-16T10:00") });
    expect(visitWindow(booking({ scheduled_time_slot: "whenever" }))).toBeNull();
  });

  it("retries after 1, 5, 15, 60 minutes, then hourly, and gives up after 24 hours", () => {
    const start = at("2026-12-15T10:00");
    const now = start + 1000;
    expect(nextAttemptAt(1, start, now)).toBe(now + 60_000);
    expect(nextAttemptAt(2, start, now)).toBe(now + 5 * 60_000);
    expect(nextAttemptAt(3, start, now)).toBe(now + 15 * 60_000);
    expect(nextAttemptAt(9, start, now)).toBe(now + 60 * 60_000);
    expect(nextAttemptAt(30, start, start + 24 * 3600_000)).toBeNull();
  });
});
