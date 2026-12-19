import { describe, expect, it, vi } from "vitest";
import { consultPushMessage } from "../../supabase/functions/_shared/consult-push";
import { inboxPhonePush, pushInboxAlert, type InboxPushRow } from "../../supabase/functions/_shared/inbox-push";
import { inboxNotification } from "@/lib/patient-inbox";

const NOW = Date.parse("2026-12-18T06:00:00Z");
const ORDER = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const row = (over: Partial<InboxPushRow> = {}): InboxPushRow => ({
  id: "5f0c1a3e-7b2d-4c1e-8f9a-1b2c3d4e5f60",
  user_id: "user-1",
  order_id: ORDER,
  kind: "status",
  status: "report_ready",
  data: { test_name: "Thyroid Profile", order_number: "BL1234", lab_name: "City Lab", collector: "aniket karan" },
  created_at: new Date(NOW - 5_000).toISOString(),
  pushed_at: null,
  ...over,
});

describe("blood-test updates sent to the patient's phone", () => {
  it("uses the same words as the bell and opens the booking", () => {
    for (const status of ["accepted", "partner_assigned", "sample_collected", "report_ready", "completed"]) {
      const r = row({ status });
      const push = inboxPhonePush(r, NOW)!;
      const bell = inboxNotification({ ...r, dedupe_key: `${ORDER}:${status}`, read_at: null })!;
      expect(push.title).toBe(bell.title);
      expect(push.body).toBe(bell.message);
      expect(push.route).toBe(`/tracking/${ORDER}`);
      expect(push.tag).toBe(`inbox-${r.id}`);
    }
    expect(inboxPhonePush(row({ status: "partner_assigned" }), NOW)!.body).toContain("Aniket Karan will collect your sample");
  });

  it("tells the patient when the lab changes the collector, on the phone and in the bell", () => {
    const changed = row({ status: "collector_changed", data: { order_number: "BL1234", lab_name: "City Lab", collector: "ravi das" } });
    const push = inboxPhonePush(changed, NOW)!;
    expect(push.title).toBe("Your sample collector has changed");
    expect(push.body).toContain("Ravi Das will now collect your sample instead");
    expect(inboxNotification({ ...changed, dedupe_key: "k", read_at: null })?.title).toBe(push.title);
  });

  it("sends the lab's visit requests and the no-collector warning too", () => {
    const move = inboxPhonePush(row({ kind: "lab_request", status: "waiting", data: { lab_name: "City Lab", to_date: "2026-12-19", to_slot: "Morning (8 AM - 10 AM)" } }), NOW)!;
    expect(move.title).toBe("The lab asks to move your visit");
    expect(move.body).toContain("8 AM - 10 AM");
    expect(inboxPhonePush(row({ kind: "no_collector_yet", status: null }), NOW)!.title).toBe("No sample collector assigned yet");
  });

  it("opens a doctor booking on its own page", () => {
    const push = inboxPhonePush(row({ status: "completed", data: { test_name: "Video Call with Dr Sen (Rita)", order_number: "DOC12" } }), NOW)!;
    expect(push.title).toBe("Consultation completed");
    expect(push.route).toBe(`/appointment/${ORDER}`);
  });

  it("skips what the patient already knows, old news, and the doctor's own alerts", () => {
    expect(inboxPhonePush(row({ status: "cancelled", data: { cancellation_reason: "Cancelled by patient: plans changed" } }), NOW)).toBeNull();
    expect(inboxPhonePush(row({ kind: "consult_time", status: null }), NOW)).toBeNull();
    expect(inboxPhonePush(row({ status: "pending" }), NOW)).toBeNull();
    expect(inboxPhonePush(row({ created_at: new Date(NOW - 2 * 3600_000).toISOString() }), NOW)).toBeNull();
  });

  it("is a high-priority alert on the updates channel, marked as a booking update", () => {
    const msg = consultPushMessage("tok", inboxPhonePush(row(), NOW)!) as { message: { android: { priority: string; notification: { channel_id: string } }; data: Record<string, string> } };
    expect(msg.message.android.priority).toBe("HIGH");
    expect(msg.message.android.notification.channel_id).toBe("updates");
    expect(msg.message.data.type).toBe("inbox_status");
  });
});

function fakeDb(stored: InboxPushRow | null) {
  const updates: Record<string, unknown>[] = [];
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: stored, error: null }) }) }),
      update: (values: Record<string, unknown>) => {
        updates.push(values);
        return { eq: () => ({ is: async () => ({ error: null }) }) };
      },
    }),
  };
  return { db, updates };
}

describe("sending one inbox alert", () => {
  it("sends it once and records that a phone took it", async () => {
    const { db, updates } = fakeDb(row());
    const send = vi.fn(async () => 2);
    expect(await pushInboxAlert(db, "id", send, NOW)).toEqual({ sent: 2 });
    expect(send).toHaveBeenCalledWith("user-1", expect.objectContaining({ title: "Your report is ready 📄" }));
    expect(updates).toEqual([{ pushed_at: new Date(NOW).toISOString() }]);
  });

  it("leaves it unmarked when no phone took it, so the app shows it on opening", async () => {
    const { db, updates } = fakeDb(row());
    expect(await pushInboxAlert(db, "id", async () => 0, NOW)).toEqual({ sent: 0 });
    expect(updates).toEqual([]);
  });

  it("gives every update its own notification, so each one pops up and sounds", () => {
    const a = inboxPhonePush(row({ id: "11111111-1111-4111-8111-111111111111", status: "accepted" }), NOW)!;
    const b = inboxPhonePush(row({ id: "22222222-2222-4222-8222-222222222222", status: "partner_assigned" }), NOW)!;
    expect(a.tag).not.toBe(b.tag);
  });

  it("never sends one twice", async () => {
    const send = vi.fn(async () => 1);
    expect(await pushInboxAlert(fakeDb(row({ pushed_at: new Date(NOW).toISOString() })).db, "id", send, NOW)).toEqual({ sent: 0, skipped: "already_sent" });
    expect(send).not.toHaveBeenCalled();
  });
});
