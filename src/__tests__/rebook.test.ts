import { describe, it, expect } from "vitest";
import { cancelledByLab, rebookState } from "@/lib/rebook";

// A booking the lab declined can be booked again at another lab; the patient's own
// cancel and a reported missed home visit can't.
describe("book this test from another lab", () => {
  it("shows only when the lab cancelled a lab-test booking", () => {
    expect(cancelledByLab({ status: "cancelled", cancellation_reason: "Test not available" }, false)).toBe(true);
    expect(cancelledByLab({ status: "cancelled", cancellation_reason: "Cancelled by patient: plans changed" }, false)).toBe(false);
    expect(cancelledByLab({ status: "cancelled", is_escalated: true }, false)).toBe(false);
    expect(cancelledByLab({ status: "cancelled" }, true)).toBe(false);
    expect(cancelledByLab({ status: "accepted" }, false)).toBe(false);
  });

  it("carries the tests, the patient and the old price, and leaves out the lab that cancelled", () => {
    const state = rebookState(
      { id: "o1", lab_name: "City Lab", vendor_id: "v1", family_member_id: "m1" },
      ["CBC", "Thyroid Profile"],
      [{ test_id: "t1", price: 300, quantity: 1 }, { test_id: "t2", price: 500, quantity: 1 }],
    );
    expect(state.vendorId).toBe("v1");
    expect(state.subtotal).toBe(800);
    expect(state.tests.map((t) => [t.name, t.price, t.familyMemberId])).toEqual([["CBC", 300, "m1"], ["Thyroid Profile", 500, "m1"]]);
  });
});

import { missedHomeVisit } from "@/lib/rebook";
describe("missed home visit", () => {
  it("offers sorry and rebook for a reported missed visit on lab tests", () => {
    expect(missedHomeVisit({ status: "cancelled", is_escalated: true }, false)).toBe(true);
  });
  it("not for BP/ECG, open orders, or ordinary cancels", () => {
    expect(missedHomeVisit({ status: "cancelled", is_escalated: true }, true)).toBe(false);
    expect(missedHomeVisit({ status: "pending", is_escalated: true }, false)).toBe(false);
    expect(missedHomeVisit({ status: "cancelled", is_escalated: false }, false)).toBe(false);
  });
});

import { declinedLabMove } from "@/lib/rebook";
describe("cancelled instead of taking the lab's new time", () => {
  it("offers the same tests at another lab, and stays the patient's own cancel", () => {
    const order = { status: "cancelled", cancellation_reason: "Cancelled by patient: didn't accept the lab's new time" };
    expect(declinedLabMove(order, false)).toBe(true);
    expect(cancelledByLab(order, false)).toBe(false);
  });
  it("not for other cancels, BP/ECG or open orders", () => {
    expect(declinedLabMove({ status: "cancelled", cancellation_reason: "Cancelled by patient: plans changed" }, false)).toBe(false);
    expect(declinedLabMove({ status: "cancelled", cancellation_reason: "Cancelled by patient: didn't accept the lab's new time" }, true)).toBe(false);
    expect(declinedLabMove({ status: "accepted", cancellation_reason: "Cancelled by patient: didn't accept the lab's new time" }, false)).toBe(false);
  });
});
