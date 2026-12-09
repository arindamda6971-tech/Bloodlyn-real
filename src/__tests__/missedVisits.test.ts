import { describe, it, expect } from "vitest";
import { hasMissedVisitReportClosed } from "@/lib/lab-slots";
import { isLabClosed, isLabPaused, rankByReliability } from "@/lib/lab-reliability";
import { missedVisitComment, MISSED_VISIT_REASON } from "@/components/orders/CollectionConfirmPrompt";

// Missed visits: reported with one clear reason within 24 hours of the slot; 3 in 7 days
// pause the lab (Closed), and labs with missed visits rank lower.
describe("missed visits", () => {
  it("can be reported only until 24 hours after the slot ends", () => {
    // Afternoon (12 PM - 2 PM) on 20 Nov ends at 2 PM India time = 08:30 UTC.
    const slot = "Afternoon (12 PM - 2 PM)";
    expect(hasMissedVisitReportClosed("2026-11-20", slot, new Date("2026-11-21T08:00:00Z"))).toBe(false);
    expect(hasMissedVisitReportClosed("2026-11-20", slot, new Date("2026-11-21T08:31:00Z"))).toBe(true);
    expect(hasMissedVisitReportClosed(null, slot, new Date("2026-12-01T00:00:00Z"))).toBe(false);
  });

  it("always reports the same reason, with the patient's note when given", () => {
    expect(MISSED_VISIT_REASON).toBe("No one came on time");
    expect(missedVisitComment("")).toBe("No one came on time");
    expect(missedVisitComment("  waited all slot ")).toBe("No one came on time: waited all slot");
  });

  it("treats a paused lab as Closed until the pause ends", () => {
    const now = Date.parse("2026-12-09T10:00:00Z");
    expect(isLabPaused({ paused_until: "2026-12-10T10:00:00Z" }, now)).toBe(true);
    expect(isLabPaused({ paused_until: "2026-12-08T10:00:00Z" }, now)).toBe(false);
    expect(isLabClosed({ is_active: false }, now)).toBe(true);
    expect(isLabClosed({ is_active: true, paused_until: null }, now)).toBe(false);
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
