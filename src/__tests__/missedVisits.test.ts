import { describe, it, expect } from "vitest";
import { canReportMissedVisit, missedVisitReportOpensAt } from "@/lib/lab-slots";
import { paidHow } from "@/lib/payment-label";
import { isLabClosed, isLabPaused, rankByReliability } from "@/lib/lab-reliability";
import { missedVisitComment, missedVisitReasons, OTHER_REASON } from "@/components/orders/CollectionConfirmPrompt";

// Missed visits: reported with one clear reason from 30 minutes after the slot; 3 in 7 days
// pause the lab (Closed), and labs with missed visits rank lower.
describe("missed visits", () => {
  it("opens 30 minutes after the slot ends, with no last moment", () => {
    // Afternoon (12 PM - 2 PM) on 20 Nov ends at 2 PM India time = 08:30 UTC; it opens at 2:30 PM.
    const slot = "Afternoon (12 PM - 2 PM)";
    expect(missedVisitReportOpensAt("2026-11-20", slot)).toBe(Date.parse("2026-11-20T09:00:00Z"));
    expect(canReportMissedVisit("2026-11-20", slot, null, new Date("2026-11-20T08:45:00Z"))).toBe(false);
    expect(canReportMissedVisit("2026-11-20", slot, null, new Date("2026-11-20T09:00:00Z"))).toBe(true);
    expect(canReportMissedVisit("2026-11-20", slot, null, new Date("2026-12-20T09:00:00Z"))).toBe(true);
  });

  it("an 'as soon as possible' booking opens 3 hours after it was booked", () => {
    const booked = "2026-11-20T04:00:00Z";
    expect(canReportMissedVisit(null, null, booked, new Date("2026-11-20T06:59:00Z"))).toBe(false);
    expect(canReportMissedVisit(null, null, booked, new Date("2026-11-20T07:00:00Z"))).toBe(true);
    expect(canReportMissedVisit(null, null, null, new Date("2026-11-20T04:00:00Z"))).toBe(true);
  });

  it("reports the reason the patient picked, with their note when given", () => {
    expect(missedVisitReasons()).toEqual(["No one came", "Came too late", "Calls not answered", "Asked me to cancel or rebook", "Couldn't take my sample"]);
    expect(missedVisitReasons("vitals")).toContain("Couldn't do the check");
    expect(missedVisitComment("Came too late", "")).toBe("Came too late");
    expect(missedVisitComment("No one came", "  waited all slot ")).toBe("No one came: waited all slot");
    // Other: the patient's own words are the reason.
    expect(missedVisitComment(OTHER_REASON, " The collector asked for cash ")).toBe("Other: The collector asked for cash");
  });

  it("treats a paused lab as Closed until the pause ends", () => {
    const now = Date.parse("2026-12-09T10:00:00Z");
    expect(isLabPaused({ paused_until: "2026-12-10T10:00:00Z" }, now)).toBe(true);
    expect(isLabPaused({ paused_until: "2026-12-08T10:00:00Z" }, now)).toBe(false);
    expect(isLabClosed({ is_active: false }, now)).toBe(true);
    expect(isLabClosed({ is_active: true, paused_until: null }, now)).toBe(false);
    // Its wallet is under the minimum: no new bookings until the lab adds money.
    expect(isLabClosed({ is_active: true, paused_until: null, bookings_on_hold: true }, now)).toBe(true);
    expect(isLabClosed({ is_active: true, paused_until: null, bookings_on_hold: false }, now)).toBe(false);
  });

  it("puts labs with missed visits lower and paused labs last, keeping the rest in order", () => {
    const now = Date.parse("2026-12-09T10:00:00Z");
    const labs = [
      { id: "a", vendor_id: "va" },
      { id: "b", vendor_id: "vb" },
      { id: "c", vendor_id: "vc", paused_until: "2026-12-10T10:00:00Z" },
      { id: "d", vendor_id: "vd" },
      { id: "e", vendor_id: "ve" },
    ];
    const reliability = new Map([
      ["va", { missedVisits: 2, pausedUntil: null }],
      ["vd", { missedVisits: 1, pausedUntil: null }],
    ]);
    expect(rankByReliability(labs, reliability, now).map((l) => l.id)).toEqual(["b", "e", "d", "a", "c"]);
  });
});

describe("how a booking was paid", () => {
  it("says what the collector recorded, and that nothing is due before collection", () => {
    expect(paidHow("cod")).toBe("Pay after blood collection");
    expect(paidHow("cod", true)).toBe("Pay after the visit");
    expect(paidHow("cash")).toBe("Paid by cash");
    expect(paidHow("Online")).toBe("Paid online to the lab");
    expect(paidHow(null)).toBeNull();
  });
});
