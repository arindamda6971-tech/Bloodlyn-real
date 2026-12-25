import { describe, it, expect } from "vitest";
import { supportOrderChoices, supportOrderLines } from "./support-orders";
import type { Order } from "@/hooks/useOrders";

const order = (over: Partial<Order>): Order =>
  ({ id: "a1", order_number: "BL-101", status: "pending", total: 500, created_at: "2026-12-10T10:00:00Z",
     test_name: "CBC,Lipid Profile", lab_name: "City Lab", scheduled_date: null, scheduled_time_slot: null, ...over }) as Order;

describe("Help & Support bookings", () => {
  it("lists the patient's own bookings, newest first, with plain words", () => {
    const list = supportOrderChoices([
      order({ id: "old", order_number: "BL-1", created_at: "2026-11-01T10:00:00Z", status: "completed" }),
      order({}),
    ]);
    expect(list.map((o) => o.orderNumber)).toEqual(["BL-101", "BL-1"]);
    expect(list[0]).toMatchObject({ tests: "CBC, Lipid Profile", lab: "City Lab", status: "Waiting for lab", date: "10 Dec 2026" });
    expect(list[1].status).toBe("Completed");
  });
  it("shows nothing (never sample data) when there are no bookings", () => {
    expect(supportOrderChoices([])).toEqual([]);
    expect(supportOrderChoices(undefined)).toEqual([]);
  });
  it("keeps only the latest 10", () => {
    const many = Array.from({ length: 14 }, (_, i) => order({ id: `o${i}`, created_at: `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z` }));
    expect(supportOrderChoices(many)).toHaveLength(10);
  });
  it("never says a doctor booking went to a lab", () => {
    const consult = { test_name: "Video Call with Dr Sen (Rina)", lab_name: "BloodLyn Medical Care" };
    const word = (over: Partial<Order>) => supportOrderChoices([order({ ...consult, ...over })])[0].status;
    expect(word({ status: "confirmed", scheduled_date: "2099-01-01" })).toBe("Booked with the doctor");
    expect(word({ status: "confirmed", scheduled_date: "2020-01-01" })).toBe("Missed");
    expect(word({ status: "completed" })).toBe("Completed");
    expect(supportOrderLines(supportOrderChoices([order({ ...consult, status: "cancelled" })])[0])).toEqual([
      "Booking: BL-101 (ID a1)",
      "Consultation: Video Call with Dr Sen (Rina) at BloodLyn Medical Care",
      "Status when reported: Cancelled",
    ]);
  });
  it("puts the real booking on the ticket", () => {
    const [c] = supportOrderChoices([order({})]);
    expect(supportOrderLines(c)).toEqual(["Booking: BL-101 (ID a1)", "Tests: CBC, Lipid Profile at City Lab", "Status when reported: Waiting for lab"]);
    expect(supportOrderLines(null)).toEqual([]);
  });
});
