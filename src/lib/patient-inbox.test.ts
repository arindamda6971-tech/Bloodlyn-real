import { describe, it, expect, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { inboxAlertKey, inboxNotification, type InboxRow } from "./patient-inbox";
import { orderStatusNotification } from "./order-notifications";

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
