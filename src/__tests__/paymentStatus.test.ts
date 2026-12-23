import { describe, it, expect } from "vitest";
import {
  PAYMENT_DUE,
  PAYMENT_PAID,
  homePaymentMethod,
  isConsultationName,
  isPaidStatus,
  isVitalsOnlyName,
  needsHomePayment,
} from "../../supabase/functions/_shared/payment-status";

describe("Payment status", () => {
  it("books as payment due, and only a confirmed payment counts as paid", () => {
    expect(PAYMENT_DUE).toBe("pending");
    expect(isPaidStatus(PAYMENT_DUE)).toBe(false);
    expect(isPaidStatus(PAYMENT_PAID)).toBe(true);
    expect(isPaidStatus(" Paid ")).toBe(true);
    expect(isPaidStatus("captured")).toBe(true);
    // Every order used to say "completed" before anything was paid.
    expect(isPaidStatus("completed")).toBe(false);
    expect(isPaidStatus(null)).toBe(false);
  });

  it("tells doctor consultations and BP / ECG visits apart from blood tests", () => {
    expect(isConsultationName("Video Call with Dr Ar Das (Pk)")).toBe(true);
    expect(isConsultationName("CBC | Lipid Profile")).toBe(false);
    expect(isVitalsOnlyName("Home BP Check")).toBe(true);
    expect(isVitalsOnlyName("BP Check | 12-Lead ECG")).toBe(true);
    expect(isVitalsOnlyName("CBC | BP Check")).toBe(false);
    expect(isVitalsOnlyName("")).toBe(false);
  });

  it("knows how the patient paid at home, and which bookings still need it recorded", () => {
    expect(homePaymentMethod({ payment_status: "paid", payment_method: "cash" })).toBe("cash");
    expect(homePaymentMethod({ payment_status: "paid", payment_method: "Online" })).toBe("online");
    // Older test orders were marked paid without anyone saying how.
    expect(homePaymentMethod({ payment_status: "paid", payment_method: "cod" })).toBeNull();
    expect(homePaymentMethod({ payment_status: "pending", payment_method: "cash" })).toBeNull();

    expect(needsHomePayment({ test_name: "CBC | Lipid Profile", payment_status: "pending" })).toBe(true);
    expect(needsHomePayment({ test_name: "Home BP Check", payment_status: "pending" })).toBe(true);
    expect(needsHomePayment({ test_name: "CBC", payment_status: "paid" })).toBe(false);
    expect(needsHomePayment({ test_name: "CBC", payment_status: "pending", status: "cancelled" })).toBe(false);
    expect(needsHomePayment({ test_name: "Audio Call with Dr Ar Das (Pk)", payment_status: "pending" })).toBe(false);
  });
});
