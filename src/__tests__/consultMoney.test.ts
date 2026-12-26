import { describe, expect, it, vi } from "vitest";
import { REFUND_RULE, absentProblem, cancelRefund, cancelRefundText, moneyOutcomeText, sessionStart, type ConsultPayment } from "../../supabase/functions/_shared/consultMoney";
import { isTaken, linkPayment, paymentProblem, prepaidSwitch, returnPayment, takePayment } from "../../supabase/functions/_shared/consultPay";

// The owner's rules (25 Dec 2026) for a consultation paid online when booking.

const HOUR = 3_600_000;
const START = Date.parse("2026-12-28T18:00:00+05:30");
const order = { scheduled_date: "2026-12-28", scheduled_time_slot: "6:00 PM - 8:00 PM", consult_at: "2026-12-28T18:20:00+05:30", meet_link: null, call_status: "pending" };
const paid = { fee: 400, platform_fee: 20, amount: 420 };
const payment = (over: Partial<ConsultPayment>): ConsultPayment => ({ id: "p1", ...paid, demo: true, state: "refunded", outcome: null, refund_amount: 0, settled_at: null, created_at: "2026-12-25T10:00:00Z", ...over });

describe("what comes back when the patient cancels", () => {
  it("says the owner's own words under the Pay button", () => {
    expect(REFUND_RULE).toBe(
      "If the doctor cancels or doesn't see you, you get all your money back. If you cancel at least 2 hours before the session, you get the consultation fee back, but not the platform fee. After that, there is no refund.",
    );
  });

  it("counts from the start of the session, not from the token's own time", () => {
    expect(sessionStart(order)).toBe(START);
    expect(sessionStart({ consult_at: "2026-12-28T10:00:00+05:30" })).toBe(Date.parse("2026-12-28T10:00:00+05:30"));
  });

  it("returns the fee, not the platform fee, up to exactly 2 hours before", () => {
    expect(cancelRefund(order, paid, START - 2 * HOUR)).toEqual({ amount: 400, why: "early_cancel" });
    expect(cancelRefundText(order, paid, START - 5 * HOUR)).toBe("You get ₹400 back. The ₹20 platform fee isn't returned.");
    expect(cancelRefundText(order, { fee: 400, platform_fee: 0, amount: 400 }, START - 5 * HOUR)).toBe("You get ₹400 back.");
  });

  it("returns nothing after that", () => {
    expect(cancelRefund(order, paid, START - 2 * HOUR + 1000)).toEqual({ amount: 0, why: "late_cancel" });
    expect(cancelRefundText(order, paid, START - HOUR)).toBe("It's less than 2 hours to your session, so there is no refund.");
    expect(cancelRefundText(order, paid, START + 0.5 * HOUR)).toBe("Your session has started, so there is no refund.");
  });

  it("returns everything when the doctor is an hour late, unless the doctor has called", () => {
    const late = Date.parse(order.consult_at) + HOUR;
    expect(cancelRefund(order, paid, late - 1000).why).toBe("late_cancel");
    expect(cancelRefund(order, paid, late)).toEqual({ amount: 420, why: "doctor_late" });
    expect(cancelRefund({ ...order, meet_link: "https://meet.google.com/abc" }, paid, late).why).toBe("late_cancel");
    expect(cancelRefund({ ...order, call_status: "ringing" }, paid, late).why).toBe("late_cancel");
  });

  it("explains every outcome on the appointment page", () => {
    expect(moneyOutcomeText(payment({ state: "held" }))).toBeNull();
    expect(moneyOutcomeText(payment({ state: "earned", outcome: "done" }))).toBeNull();
    expect(moneyOutcomeText(payment({ outcome: "early_cancel", refund_amount: 400 }))).toContain("₹20 platform fee isn't returned");
    expect(moneyOutcomeText(payment({ state: "earned", outcome: "late_cancel" }))).toContain("no refund");
    expect(moneyOutcomeText(payment({ state: "earned", outcome: "patient_absent" }))).toContain("you didn't join");
    for (const outcome of ["doctor_late", "doctor_cancelled", "not_seen", "cancelled", "booking_failed", "admin_refund"] as const) {
      expect(moneyOutcomeText(payment({ outcome, refund_amount: 420 }))).toContain("all ₹420");
    }
  });
});

describe("the patient didn't come", () => {
  const called = { ...order, meet_link: "https://meet.google.com/abc", call_status: "ringing" };
  const at = Date.parse(order.consult_at);
  it("can be said only after calling and waiting 10 minutes", () => {
    expect(absentProblem(order, at + HOUR)).toContain("Call the patient first");
    expect(absentProblem(called, at + 9 * 60_000)).toContain("wait 10 minutes");
    expect(absentProblem(called, at + 10 * 60_000)).toBeNull();
  });
  it("can't be said of a patient who joined, or after the call", () => {
    expect(absentProblem({ ...called, call_status: "in_progress" }, at + HOUR)).toContain("joined");
    expect(absentProblem({ ...called, call_status: "ended" }, at + HOUR)).toContain("already ended");
  });
});

describe("taking and returning the payment", () => {
  const client = (answer: unknown) => ({ rpc: vi.fn(async () => answer as { data: unknown; error: null }) });
  const bill = { total: 420, platformFee: 20 };
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

  it("follows Admin's switch, and never guesses when the database doesn't answer", async () => {
    const errors = quiet();
    expect(await prepaidSwitch(client({ data: { on: true }, error: null }))).toBe("on");
    expect(await prepaidSwitch(client({ data: { on: false }, error: null }))).toBe("off");
    // Before the database change has been run: as before, paid after the consultation.
    expect(await prepaidSwitch(client({ data: null, error: { code: "PGRST202" } }))).toBe("off");
    expect(await prepaidSwitch(client({ data: null, error: { code: "57014", message: "timeout" } }))).toBe("unknown");
    errors.mockRestore();
  });

  it("books only when the patient agreed to the very amount taken", () => {
    expect(paymentProblem("on", { amount: 420 }, bill)).toBeNull();
    expect(paymentProblem("off", undefined, bill)).toBeNull();
    expect(paymentProblem("on", undefined, bill)).toMatchObject({ status: 409, body: { code: "payment_required" } });
    expect(paymentProblem("off", { amount: 420 }, bill)).toMatchObject({ status: 409, body: { code: "payment_off" } });
    expect(paymentProblem("on", { amount: 400 }, bill)).toMatchObject({ status: 409, body: { code: "amount_changed", total: 420, platformFee: 20 } });
    expect(paymentProblem("unknown", { amount: 420 }, bill)).toMatchObject({ status: 503, body: { code: "payment_unavailable" } });
  });

  it("takes the payment once for a booking attempt, and says so when it fails", async () => {
    const errors = quiet();
    const input = { userId: "u", doctorId: "d", doctorName: "Dr Sen", fee: 400, platformFee: 20, key: "k1" };
    const good = client({ data: { id: "pay-1", amount: "420", demo: true, order_id: null }, error: null });
    const taken = await takePayment(good, input);
    expect(isTaken(taken) && taken).toEqual({ id: "pay-1", amount: 420, demo: true, orderId: null });
    expect(good.rpc).toHaveBeenCalledWith("consult_pay", expect.objectContaining({ _request_key: "k1", _fee: 400, _platform_fee: 20 }));
    const failed = await takePayment(client({ data: null, error: { code: "XX000", message: "secret detail" } }), input);
    expect(failed).toMatchObject({ status: 502, body: { code: "payment_failed" } });
    expect(JSON.stringify(failed)).not.toContain("secret detail");
    errors.mockRestore();
  });

  it("returns the money when the booking can't be made", async () => {
    const errors = quiet();
    const taken = { id: "pay-1", amount: 420, demo: true, orderId: null };
    expect(await returnPayment(client({ data: null, error: null }), null)).toEqual({ note: "" });
    expect(await returnPayment(client({ data: null, error: null }), taken)).toEqual({ refunded: 420, note: " Your ₹420 has been returned." });
    expect((await returnPayment(client({ data: null, error: { code: "57014" } }), taken)).note).toContain("within 2 hours");
    expect(await linkPayment(client({ data: null, error: { code: "57014" } }), "pay-1", "o1")).toBe(false);
    errors.mockRestore();
  });
});
