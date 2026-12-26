import { beforeEach, describe, expect, it, vi } from "vitest";

// A doctor booking's notifications speak of the doctor, never of a lab (the owner, 25 Dec 2026).
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { consultBookedAlert } from "../../supabase/functions/_shared/consultBooking";
import { inboxPhonePush, type InboxPushRow } from "../../supabase/functions/_shared/inbox-push";
import { inboxWords } from "../../supabase/functions/_shared/patient-alert-words";
import createOrder from "../../supabase/functions/create-order/index.ts?raw";
import prescriptionSql from "../../supabase/migrations/20261225150000_doctor_prescription_alert.sql?raw";
import { consultReminderWords } from "@/lib/consult-reminder";
import { notificationLook } from "@/lib/notification-look";
import { inboxAlertIsFresh, inboxAlertKey, inboxIsDoctor, inboxNotification, type InboxRow } from "@/lib/patient-inbox";

// 11:32 AM in India on Wed 16 Dec 2026.
const NOW = Date.parse("2026-12-16T06:02:00Z");
const ORDER = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const order = (over: Record<string, unknown> = {}) => ({
  id: ORDER,
  order_number: "HS20261216-1001",
  test_name: "Video Call with Dr Sen (Rina Das)",
  scheduled_date: "2026-12-16",
  scheduled_time_slot: "8:00 AM - 8:00 PM",
  ...over,
});
const booked = (over: Record<string, unknown> = {}, given: { token: number | null; at: string | null } = { token: 3, at: "2026-12-16T07:10:00Z" }) =>
  consultBookedAlert(order(over), "user-1", given);
const say = (row: ReturnType<typeof booked>, now = NOW) => inboxWords(row, now)?.message;

describe("a doctor is booked", () => {
  it("says the doctor, the session and the token, not that something went to a lab", () => {
    expect(inboxWords(booked(), NOW)).toEqual({
      title: "Doctor appointment booked 🩺",
      message: "Dr Sen, today, 8:00 AM - 8:00 PM. Your token is 3, at about 12:40 PM.",
    });
  });

  it("names a later day, and still the right one when read the next day", () => {
    expect(say(booked({ scheduled_date: "2026-12-17" }))).toMatch(/^Dr Sen, tomorrow, 8:00 AM/);
    expect(say(booked({ scheduled_date: "2026-12-19" }))).toMatch(/^Dr Sen, Sat 19 Dec, 8:00 AM/);
    expect(say(booked(), NOW + 86_400_000)).toMatch(/^Dr Sen, Wed 16 Dec, 8:00 AM/);
    // 1 AM in India on the 17th is still the 16th in London.
    expect(say(booked({ scheduled_date: "2026-12-17" }), Date.parse("2026-12-16T19:30:00Z"))).toMatch(/^Dr Sen, today,/);
  });

  it("says only what is known: no token, a picked time, or no time yet", () => {
    expect(say(booked({}, { token: null, at: null }))).toBe("Dr Sen, today, 8:00 AM - 8:00 PM.");
    expect(say(booked({}, { token: 3, at: null }))).toBe("Dr Sen, today, 8:00 AM - 8:00 PM. Your token is 3.");
    expect(say(booked({ scheduled_time_slot: "10:30 AM" }, { token: null, at: "2026-12-16T10:30:00+05:30" }))).toBe("Dr Sen, today, 10:30 AM.");
    expect(say(booked({ scheduled_time_slot: "As soon as possible" }, { token: null, at: null }))).toBe("Dr Sen, today. We'll tell you when the doctor sets a time.");
    expect(say(booked({ scheduled_date: null, scheduled_time_slot: null }, { token: null, at: null }))).toBe("Dr Sen. We'll tell you when the doctor sets a time.");
  });

  it("reaches the phone with the same words, opens the appointment, and doesn't arrive a day late", () => {
    const row: InboxPushRow = { id: "r1", created_at: new Date(NOW - 2_000).toISOString(), ...booked() };
    const push = inboxPhonePush(row, NOW)!;
    expect(push).toMatchObject({ title: "Doctor appointment booked 🩺", body: say(booked()), route: `/appointment/${ORDER}`, ttlSeconds: 2 * 3600 });
  });

  it("never shows the patient's name", () => {
    expect(JSON.stringify(inboxWords(booked(), NOW))).not.toContain("Rina");
  });

  it("is written only after the doctor's side took the booking", () => {
    const refused = createOrder.indexOf("if (doctorDeliveryFailure && isDoctorOnly)");
    const told = createOrder.indexOf("consultBookedAlert(orderData");
    expect(refused).toBeGreaterThan(0);
    expect(told).toBeGreaterThan(refused);
  });
});

const inbox = (over: Partial<InboxRow>): InboxRow => ({
  id: "r1",
  order_id: ORDER,
  kind: "status",
  status: "booked",
  data: booked().data,
  dedupe_key: `${ORDER}:booked`,
  read_at: null,
  created_at: new Date(NOW).toISOString(),
  ...over,
});

describe("the doctor calls the patient", () => {
  const call = inbox({
    kind: "consult_time",
    status: "your_turn",
    data: { test_name: "Video Call with Anita Roy (Rina Das)", order_number: "HS1", consult_at: "2026-12-16T07:12:00Z" },
    dedupe_key: `consult_time:${ORDER}:x`,
  });

  it("says it's their turn and when the doctor called, not that a time was set", () => {
    expect(inboxNotification(call)).toEqual({ title: "It's your turn", message: "Dr Anita Roy called you at 12:42 PM. Tap to join on Google Meet." });
    expect(inboxNotification({ ...call, status: "scheduled" })?.title).toBe("Your consultation time is set");
  });

  it("doesn't ring once the turn is long over", () => {
    expect(inboxAlertIsFresh(call, NOW + 10 * 60_000)).toBe(true);
    expect(inboxAlertIsFresh(call, NOW + 20 * 60_000)).toBe(false);
  });
});

describe("the prescription", () => {
  const ready = inbox({ status: "prescription_ready", dedupe_key: `${ORDER}:prescription_ready` });

  it("is news of its own, in the bell and on the phone", () => {
    const words = { title: "Your prescription is ready 📄", message: "Dr Sen has sent your prescription. Tap to see it." };
    expect(inboxNotification(ready)).toEqual(words);
    expect(inboxPhonePush({ ...ready, user_id: "user-1" }, NOW)).toMatchObject({ title: words.title, body: words.message, route: `/appointment/${ORDER}` });
    expect(inboxAlertKey(ready)).toEqual({ orderId: ORDER, key: "prescription_ready" });
  });

  it("is written by the database under the status the app knows", () => {
    expect(prescriptionSql).toContain("'prescription_ready', v_payload");
  });
});

describe("a booking that never reached the doctor", () => {
  it("gets no 'cancelled' alert: the screen already said nothing was booked", () => {
    expect(inboxNotification(inbox({ status: "cancelled", data: { ...booked().data, cancellation_reason: "The booking could not reach the doctor" } }))).toBeNull();
    expect(inboxNotification(inbox({ status: "cancelled", data: { ...booked().data, cancellation_reason: "Cancelled by the doctor: unwell" } }))?.title).toBe("Consultation cancelled");
  });
});

// Paid online when booking: the alert says what happens to the money (record_order_events adds it).
describe("a consultation paid online", () => {
  const say = (status: string, data: Record<string, unknown>) => inboxNotification(inbox({ status, data: { ...booked().data, ...data } }));

  it("tells the patient the money comes back when the doctor cancels, and nothing about it otherwise", () => {
    const reason = "Cancelled by the doctor: unwell";
    expect(say("cancelled", { cancellation_reason: reason, refund: 420, money: "doctor_cancelled" })?.message).toBe("Dr Sen couldn't take your consultation. You get all your money back (₹420).");
    expect(say("cancelled", { cancellation_reason: reason })?.message).toBe("Dr Sen couldn't take your consultation. You can book another doctor.");
  });

  it("tells of a booking BloodLyn closed only when it was paid", () => {
    const reason = "Closed by BloodLyn: not seen in time";
    expect(say("cancelled", { cancellation_reason: reason, refund: 420, money: "not_seen" })).toEqual({
      title: "Your consultation didn't happen",
      message: "Dr Sen didn't see you in time, so this booking is closed. You get all your money back (₹420).",
    });
    expect(say("cancelled", { cancellation_reason: reason })).toBeNull();
  });

  it("says until when a complaint can be made, only for a paid one", () => {
    expect(say("completed", { money: "done" })?.message).toContain("tell Help & Support within 24 hours");
    expect(say("completed", {})?.message).toBe("Your consultation with Dr Sen is complete.");
  });

  it("tells a patient who didn't join, and one whose money Admin returned", () => {
    expect(say("patient_absent", { money: "patient_absent" })?.message).toContain("so there is no refund");
    expect(say("patient_absent", {})?.message).toBe("Dr Sen waited for you, but you didn't join. You can book again.");
    expect(say("refunded", { refund: 420 })).toEqual({ title: "Your money is returned", message: "BloodLyn returned ₹420 for your consultation with Dr Sen." });
  });
});

describe("the phone reminder", () => {
  const consult = { id: "o1", test_name: "Video Call with Dr Sen (Rina Das)", order_number: "HS1", consult_at: "2026-12-16T07:10:00Z" };

  it("speaks of a turn in a session: the patient joins when the doctor calls", () => {
    expect(consultReminderWords({ ...consult, consult_token: 3 })).toEqual({
      title: "Your turn is in about 10 minutes",
      body: "Token 3 with Dr Sen. Open BloodLyn and keep it open.",
    });
  });

  it("speaks of the time when the doctor set one", () => {
    expect(consultReminderWords(consult)).toEqual({
      title: "Your consultation starts in 10 minutes",
      body: "Dr Sen at 12:40 PM on Google Meet. Tap to open your booking and join.",
    });
  });
});

describe("how the bell shows them", () => {
  let titles: string[];
  beforeEach(() => {
    titles = ["Doctor appointment booked 🩺", "It's your turn", "Consultation completed"];
  });

  it("with a stethoscope, and the prescription as a document", () => {
    const icons = titles.map((title) => notificationLook({ type: "order", title }).Icon);
    expect(new Set(icons).size).toBe(1);
    expect(notificationLook({ type: "order", title: "Your prescription is ready 📄" })).toMatchObject({ tone: "green" });
    expect(notificationLook({ type: "order", title: titles[0] }).tone).toBe("blue");
  });

  it("as an appointment, which a lab booking isn't", () => {
    expect(inboxIsDoctor(inbox({}))).toBe(true);
    expect(inboxIsDoctor(inbox({ data: { test_name: "Thyroid Profile", order_number: "HS1" } }))).toBe(false);
    expect(inboxIsDoctor(inbox({ data: null }))).toBe(false);
  });
});
