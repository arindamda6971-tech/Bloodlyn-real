import { describe, it, expect, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { inboxAlertIsFresh, inboxAlertKey, inboxNotification, type InboxRow } from "./patient-inbox";
import { onTheWayKey, onTheWayNotification, orderStatusNotification } from "./order-notifications";

const row = (over: Partial<InboxRow>): InboxRow => ({
  id: "r1",
  order_id: "o1",
  kind: "status",
  status: "accepted",
  data: {},
  dedupe_key: "o1:accepted",
  read_at: null,
  created_at: new Date().toISOString(),
  ...over,
});

describe("inbox alerts in the patient's words", () => {
  it("uses the same words as live updates", () => {
    expect(inboxNotification(row({ status: "partner_assigned", data: { collector: "aniket karan" } }))?.message).toBe(
      "Aniket Karan will collect your sample. Tap to track.",
    );
  });

  it("tells the patient kindly when the lab let the booking go", () => {
    const released = inboxNotification(row({ status: "cancelled", data: { lab_name: "Good Lab", cancellation_reason: "Released: the lab did not accept in time" } }));
    expect(released).toEqual({
      title: "Sorry, your booking was cancelled",
      message: "Good Lab couldn't take your booking. You can book the same tests from another lab.",
    });
  });

  it("says when no collector is assigned as the visit begins", () => {
    expect(inboxNotification(row({ kind: "no_collector_yet", data: { lab_name: "Good Lab" } }))).toEqual({
      title: "No sample collector assigned yet",
      message: "Good Lab hasn't assigned a collector for your visit yet. We've reminded them. You can still cancel for free.",
    });
  });

  it("shares the live updates' once-per-status key", () => {
    expect(inboxAlertKey(row({}))).toEqual({ orderId: "o1", key: "accepted" });
    expect(inboxAlertKey(row({ kind: "no_collector_yet", status: "accepted" }))).toEqual({ orderId: "o1", key: "inbox:r1" });
  });

  it("rings again for a collector assigned after the visit moved", () => {
    expect(inboxAlertKey(row({ status: "partner_assigned", dedupe_key: "o1:partner_assigned" }))).toEqual({ orderId: "o1", key: "partner_assigned" });
    expect(inboxAlertKey(row({ status: "partner_assigned", dedupe_key: "o1:partner_assigned:2026-12-16:Afternoon (2 PM - 4 PM)" }))).toEqual({
      orderId: "o1",
      key: "partner_assigned:2026-12-16:Afternoon (2 PM - 4 PM)",
    });
  });
});

describe("the collector is on the way", () => {
  const onTheWay = row({ status: "on_the_way", order_id: "o2", data: { collector: "aniket karan" }, dedupe_key: "v1:on_the_way:2026-12-16:Morning (8 AM - 10 AM)" });
  const order = { id: "o2", visit_group_id: "v1", scheduled_date: "2026-12-16", scheduled_time_slot: "Morning (8 AM - 10 AM)" };

  it("says the same in the bell, on a closed phone and in the open app", () => {
    const words = { title: "Aniket Karan is on the way 🚗", message: "Please be ready: Aniket Karan will reach you soon. Keep your collection code handy." };
    expect(inboxNotification(onTheWay)).toEqual(words);
    expect(onTheWayNotification({ on_the_way_at: new Date().toISOString(), status: "partner_assigned", delivery_partner_name: "aniket karan" })).toEqual(words);
  });

  it("rings once for the visit, whichever hears of it first", () => {
    expect(inboxAlertKey(onTheWay)).toEqual(onTheWayKey(order));
    // The second family member's order of the same visit.
    expect(onTheWayKey({ ...order, id: "o3" })).toEqual(onTheWayKey(order));
    // The visit moved: it's news again.
    expect(onTheWayKey({ ...order, scheduled_date: "2026-12-17" })).not.toEqual(onTheWayKey(order));
    expect(inboxAlertKey(row({ status: "on_the_way", dedupe_key: "o1:on_the_way::" }))).toEqual(onTheWayKey({ id: "o1" }));
  });

  it("doesn't ring hours later, when the visit is over", () => {
    const now = Date.parse("2026-12-16T09:00:00Z");
    expect(inboxAlertIsFresh({ status: "on_the_way", created_at: "2026-12-16T07:00:00Z" }, now)).toBe(true);
    expect(inboxAlertIsFresh({ status: "on_the_way", created_at: "2026-12-16T05:00:00Z" }, now)).toBe(false);
    expect(inboxAlertIsFresh({ status: "accepted", created_at: "2026-12-16T05:00:00Z" }, now)).toBe(true);
  });
});

describe("a lab asking to move the visit", () => {
  it("names the new time, never the lab's typed reason", () => {
    const asked = inboxNotification(row({
      kind: "lab_request",
      status: "waiting",
      data: { lab_name: "Good Lab", reason: "Collector is unwell", to_date: "2026-12-16", to_slot: "Afternoon (2 PM - 4 PM)" },
    }));
    expect(asked).toEqual({
      title: "The lab asks to move your visit",
      message: "Good Lab can't come at your booked time and asks to move it to Wed, 16 Dec · 2 PM - 4 PM. Open the booking to accept or cancel.",
    });
    expect(asked?.message).not.toContain("unwell");
  });

  it("says the visit stays when the lab withdraws", () => {
    expect(inboxNotification(row({
      kind: "lab_request",
      status: "withdrawn",
      data: { lab_name: "Good Lab", from_date: "2026-12-15", from_slot: "Morning (8 AM - 10 AM)" },
    }))).toEqual({ title: "Your visit stays as booked", message: "Good Lab no longer needs to move your visit. It stays on Tue, 15 Dec · 8 AM - 10 AM." });
    expect(inboxNotification(row({ kind: "lab_request", status: "accepted" }))).toBeNull();
  });

  it("each alert rings once on its own", () => {
    expect(inboxAlertKey(row({ kind: "lab_request", status: "waiting" }))).toEqual({ orderId: "o1", key: "inbox:r1" });
  });
});

describe("doctor consultations", () => {
  const consult = { test_name: "Video Call with Dr Sen (Rina)", order_number: "DOC12" };

  it("never says 'lab' or 'sample' for a consultation", () => {
    expect(orderStatusNotification({ ...consult, status: "confirmed" })).toBeNull();
    expect(orderStatusNotification({ ...consult, status: "accepted" })).toBeNull();
    expect(orderStatusNotification({ ...consult, status: "completed" })).toEqual({
      title: "Consultation completed",
      message: "Your consultation with Dr Sen is complete.",
    });
    expect(orderStatusNotification({ ...consult, status: "cancelled", cancellation_reason: "Doctor unavailable" })?.message).toBe(
      "Dr Sen couldn't take your consultation. You can book another doctor.",
    );
  });

  it("stays quiet about the patient's own cancel", () => {
    expect(orderStatusNotification({ ...consult, status: "cancelled", cancellation_reason: "Cancelled by patient" })).toBeNull();
  });

  it("adds 'Dr' only when the name lacks it", () => {
    expect(orderStatusNotification({ test_name: "Audio Call with Anita Roy", status: "completed" })?.message).toBe(
      "Your consultation with Dr Anita Roy is complete.",
    );
  });
});
