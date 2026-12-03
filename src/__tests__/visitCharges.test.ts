import { describe, expect, it } from "vitest";
import { bookedVisitsBySlot, splitVisitCharges } from "../../supabase/functions/_shared/visit";

// The server side of a home visit for several family members (paused in the app; the
// cart and screens live on the feat/multi-patient-booking branch).

describe("splitVisitCharges", () => {
  it("charges the collection and platform fees once, on the first order", () => {
    const shares = splitVisitCharges({ subtotals: [300, 800], discount: 0, collectionFee: 100, platformFee: 25, labOffer: false });
    expect(shares.map((s) => s.total)).toEqual([425, 800]);
    expect(shares.map((s) => s.collectionFee)).toEqual([100, 0]);
    expect(shares.map((s) => s.labAmount)).toEqual([400, 800]);
  });

  it("shares a lab offer in proportion and the parts add up to the whole", () => {
    const shares = splitVisitCharges({ subtotals: [300, 300, 400], discount: 100, collectionFee: 0, platformFee: 0, labOffer: true });
    expect(shares.map((s) => s.discount)).toEqual([30, 30, 40]);
    const odd = splitVisitCharges({ subtotals: [100, 100, 100], discount: 100, collectionFee: 0, platformFee: 0, labOffer: true });
    expect(odd.reduce((sum, s) => sum + s.discount, 0)).toBeCloseTo(100, 2);
  });
});

describe("bookedVisitsBySlot", () => {
  const slot = "Morning (8 AM - 10 AM)";
  const orders = [
    { id: "a", visit_group_id: "v1", scheduled_date: "2026-12-05", scheduled_time_slot: slot, status: "confirmed" },
    { id: "b", visit_group_id: "v1", scheduled_date: "2026-12-05", scheduled_time_slot: slot, status: "confirmed" },
    { id: "c", visit_group_id: null, scheduled_date: "2026-12-05", scheduled_time_slot: slot, status: "confirmed" },
    { id: "d", visit_group_id: null, scheduled_date: "2026-12-05", scheduled_time_slot: slot, status: "cancelled" },
  ];

  it("counts a visit for several people as one place, and a one-person order as before", () => {
    expect(bookedVisitsBySlot(orders)["2026-12-05|morning-8-10"]).toBe(2);
  });

  it("leaves out the visit being moved", () => {
    expect(bookedVisitsBySlot(orders, "v1")["2026-12-05|morning-8-10"]).toBe(1);
    expect(bookedVisitsBySlot(orders, "c")["2026-12-05|morning-8-10"]).toBe(1);
  });
});
