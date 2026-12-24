import { describe, it, expect, beforeEach } from "vitest";
import { collectorName, onTheWayNotification, orderStatusNotification, runningLateNotification, shouldNotifyStatus } from "./order-notifications";

describe("orderStatusNotification", () => {
  it("names the sample collector the lab assigned, never their phone number", () => {
    const n = orderStatusNotification({ status: "partner_assigned", delivery_partner_name: "rahul  das" });
    expect(n?.title).toBe("Sample collector assigned 🩺");
    expect(n?.message).toBe("Rahul Das will collect your sample. Tap to track.");
    expect(n?.message).not.toMatch(/\d{10}/);
  });

  it("uses the collector's name, never he or she", () => {
    expect(collectorName({ delivery_partner_name: "  aniket   karan " })).toBe("Aniket Karan");
    expect(collectorName({ delivery_partner_name: "" })).toBeNull();
    const now = Date.now();
    const onWay = onTheWayNotification({ on_the_way_at: new Date(now).toISOString(), status: "partner_assigned", delivery_partner_name: "Priya Sen" });
    expect(onWay?.title).toBe("Priya Sen is on the way 🚗");
    expect(onWay?.message).toContain("Priya Sen will reach you soon");
    const late = runningLateNotification({ late_until: new Date(now + 15 * 60_000).toISOString(), status: "partner_assigned", delivery_partner_name: "Priya Sen" });
    expect(late?.message).toMatch(/^Priya Sen is on the way and will reach you by/);
    for (const n of [onWay, late]) expect(`${n?.title} ${n?.message}`).not.toMatch(/\b(he|she|his|her)\b/i);
    expect(onTheWayNotification({ on_the_way_at: new Date(now).toISOString(), status: "partner_assigned" })?.title).toBe("Your sample collector is on the way 🚗");
  });

  it("still notifies when the name is missing", () => {
    expect(orderStatusNotification({ status: "partner_assigned" })?.message).toContain("A sample collector has been assigned");
  });

  it("covers every status the Partner portal sends, without raw status codes", () => {
    for (const status of ["accepted", "partner_assigned", "collection_pending", "sample_collected", "processing", "report_ready", "completed", "cancelled"]) {
      const n = orderStatusNotification({ status });
      expect(n, status).not.toBeNull();
      expect(`${n?.title} ${n?.message}`).not.toContain(status.includes("_") ? status : "status is now");
    }
  });

  it("says sorry when the lab cancels, without the lab's own reason, and stays quiet for the patient's own cancel", () => {
    const n = orderStatusNotification({ status: "cancelled", lab_name: "City Lab", cancellation_reason: "no" });
    expect(n?.title).toBe("Sorry, your booking was cancelled");
    expect(n?.message).toBe("City Lab couldn't take your booking. You can book the same tests from another lab.");
    expect(n?.message).not.toContain("no.");
    expect(orderStatusNotification({ status: "cancelled", cancellation_reason: "Cancelled by patient: My plans changed" })).toBeNull();
    expect(orderStatusNotification({ status: "cancelled", is_escalated: true, cancellation_reason: "Nobody came" })).toBeNull();
  });

  it("stays quiet for statuses customers don't need", () => {
    expect(orderStatusNotification({ status: "pending" })).toBeNull();
    expect(orderStatusNotification({ status: "something_new" })).toBeNull();
  });
});

describe("shouldNotifyStatus", () => {
  beforeEach(() => localStorage.clear());

  it("notifies once per order and status, however often the row changes", () => {
    expect(shouldNotifyStatus("o1", "partner_assigned")).toBe(true);
    expect(shouldNotifyStatus("o1", "partner_assigned")).toBe(false); // e.g. phone number edited
    expect(shouldNotifyStatus("o1", "sample_collected")).toBe(true);
    expect(shouldNotifyStatus("o2", "partner_assigned")).toBe(true);
  });
});

describe("what isn't said", () => {
  it("a BP or ECG visit has no collection code to keep handy", () => {
    const start = { on_the_way_at: new Date().toISOString(), status: "partner_assigned", delivery_partner_name: "Priya Sen" };
    expect(onTheWayNotification({ ...start, test_name: "CBC" })?.message).toMatch(/Keep your collection code handy\.$/);
    expect(onTheWayNotification({ ...start, test_name: "Home BP Check | CBC" })?.message).toMatch(/code handy/);
    expect(onTheWayNotification({ ...start, test_name: "Home BP Check|ECG" })?.message).toBe("Please be ready: Priya Sen will reach you soon.");
  });

  it("an old booking BloodLyn closed doesn't ring as a cancelled one", () => {
    const closed = { status: "cancelled", cancellation_reason: "Closed by BloodLyn: the visit date passed (was accepted)" };
    expect(orderStatusNotification({ ...closed, test_name: "CBC" })).toBeNull();
    expect(orderStatusNotification({ ...closed, test_name: "Video Call with Dr. Rao (Asha)" })).toBeNull();
    expect(orderStatusNotification({ status: "cancelled", cancellation_reason: "Machine down", test_name: "CBC" })).not.toBeNull();
  });
});
