import { describe, expect, it } from "vitest";
import { bookedVisitsBySlot, splitVisitCharges } from "../../supabase/functions/_shared/visit";
import {
  expandForVisit,
  peopleFor,
  togglePerson,
  visitProblem,
  visitSubtotal,
  type VisitPerson,
} from "@/lib/visit-patients";

const me: VisitPerson = { key: "self", familyMemberId: null, name: "Asha", age: "34", gender: "Female", phone: "9876543210" };
const mom: VisitPerson = { key: "m1", familyMemberId: "m1", name: "Rita", age: "61", gender: "Female", phone: "9876500000" };
const cbc = { id: "t-cbc", name: "CBC", price: 300, quantity: 1 };
const tsh = { id: "t-tsh", name: "TSH", price: 500, quantity: 1 };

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
    expect(odd.map((s) => s.labAmount).reduce((a, b) => a + b, 0)).toBeCloseTo(200, 2);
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

  it("counts a visit for several people as one place", () => {
    expect(bookedVisitsBySlot(orders)["2026-12-05|morning-8-10"]).toBe(2);
  });

  it("leaves out the visit being moved", () => {
    expect(bookedVisitsBySlot(orders, "v1")["2026-12-05|morning-8-10"]).toBe(1);
  });
});

describe("visit patients", () => {
  it("gives every test to everyone until it's narrowed", () => {
    expect(peopleFor("t-cbc", [me, mom], {})).toEqual(["self", "m1"]);
    expect(visitSubtotal([cbc, tsh], [me, mom], {})).toBe(1600);
  });

  it("makes one line per person, tagged with whose it is", () => {
    const lines = expandForVisit([cbc, tsh], [me, mom], { "t-tsh": ["m1"] });
    expect(lines.map((l) => `${l.patientKey}:${l.name}`)).toEqual(["self:CBC", "m1:CBC", "m1:TSH"]);
    expect(lines.find((l) => l.patientKey === "m1")?.familyMemberId).toBe("m1");
    expect(visitSubtotal([cbc, tsh], [me, mom], { "t-tsh": ["m1"] })).toBe(1100);
  });

  it("never leaves a test with nobody", () => {
    const once = togglePerson("t-cbc", "self", [me, mom], {});
    expect(once["t-cbc"]).toEqual(["m1"]);
    expect(togglePerson("t-cbc", "m1", [me, mom], once)).toBe(once);
  });

  it("refuses a person with no test or missing details", () => {
    expect(visitProblem([cbc], [me, mom], { "t-cbc": ["self"] })).toMatch(/Rita/);
    expect(visitProblem([cbc], [me, { ...mom, phone: "12" }], {})).toMatch(/phone/);
    expect(visitProblem([cbc], [me, mom], {})).toBeNull();
  });
});
