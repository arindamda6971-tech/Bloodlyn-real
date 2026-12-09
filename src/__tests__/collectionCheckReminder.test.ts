import { describe, it, expect } from "vitest";
import { collectionCheckAt, reminderId } from "@/lib/collection-check-reminder";

// One phone reminder at slot end + 30 minutes, only while the lab has accepted and the
// sample isn't collected.
const order = (over: Record<string, unknown> = {}) => ({
  id: "6f1c2a9e-1111-4222-8333-444455556666", status: "partner_assigned",
  scheduled_date: "2026-12-10", scheduled_time_slot: "Morning (6 AM - 8 AM)", created_at: "2026-12-09T10:00:00Z", ...over,
});
const before = Date.parse("2026-12-10T00:00:00Z");

describe("collection check reminder", () => {
  it("is set for 30 minutes after the slot ends (8:30 AM India time)", () => {
    expect(collectionCheckAt(order(), before)).toBe(Date.parse("2026-12-10T03:00:00Z"));
    expect(collectionCheckAt(order({ status: "accepted" }), before)).not.toBeNull();
  });

  it("is taken away once collected, cancelled, reported, still pending, or already past", () => {
    for (const status of ["sample_collected", "cancelled", "pending", "report_ready"]) {
      expect(collectionCheckAt(order({ status }), before)).toBeNull();
    }
    expect(collectionCheckAt(order({ is_escalated: true }), before)).toBeNull();
    expect(collectionCheckAt(order(), Date.parse("2026-12-10T03:00:00Z"))).toBeNull();
  });

  it("an 'as soon as possible' booking is reminded 3 hours after booking", () => {
    expect(collectionCheckAt(order({ scheduled_date: null, scheduled_time_slot: null }), Date.parse("2026-12-09T10:00:00Z"))).toBe(Date.parse("2026-12-09T13:00:00Z"));
  });

  it("keeps one fixed notification id per order", () => {
    expect(reminderId(order().id)).toBe(reminderId(order().id));
    expect(reminderId(order().id)).not.toBe(reminderId("another-order"));
    expect(reminderId(order().id)).toBeLessThan(2 ** 31);
  });
});
