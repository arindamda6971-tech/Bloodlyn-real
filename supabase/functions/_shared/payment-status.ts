/**
 * An order's payment state, in one place for the order functions and the app.
 *
 * The patient pays the lab at home, right after the sample is collected (or at the BP / ECG
 * visit): in cash, or online on the lab's own UPI QR. BloodLyn takes no payment itself. So a
 * new booking is "pending" (payment due) and becomes "paid" when the lab's sample collector,
 * or the lab, records how it was paid (record_order_payment in the database, which also keeps
 * payment_method as "cash" or "online"). Doctor consultations are paid through their own steps.
 */
export const PAYMENT_DUE = "pending";
export const PAYMENT_PAID = "paid";

/**
 * Words that mean the payment is confirmed. "completed" is deliberately not one: every
 * order used to be saved as "completed" before anything was paid.
 */
const PAID_WORDS = new Set(["paid", "captured", "success", "successful"]);

export const isPaidStatus = (status: unknown): boolean => PAID_WORDS.has(String(status ?? "").trim().toLowerCase());

const CONSULTATION = /^(Video Call|Audio Call|Physical Appointment|Clinic Visit) with /i;
const VITAL = /(home\s*bp|bp\s*check|blood\s*pressure|ecg|electrocardiogram)/i;

/** A doctor consultation, as the consult flow names the order. */
export const isConsultationName = (testName: unknown): boolean => CONSULTATION.test(String(testName ?? "").trim());

/** A BP or ECG visit with no blood test in it. Order names list the items as "A | B". */
export function isVitalsOnlyName(testName: unknown): boolean {
  const items = String(testName ?? "").split("|").map((s) => s.trim()).filter(Boolean);
  return items.length > 0 && items.every((item) => VITAL.test(item));
}

type Payment = { payment_status?: string | null; payment_method?: string | null };

/** How the patient paid the lab at home, once it's recorded; null for anything else. */
export function homePaymentMethod(order: Payment): "cash" | "online" | null {
  const method = String(order.payment_method ?? "").trim().toLowerCase();
  return isPaidStatus(order.payment_status) && (method === "cash" || method === "online") ? method : null;
}

/** A lab's booking whose payment at home isn't recorded yet. */
export const needsHomePayment = (order: Payment & { test_name?: string | null; status?: string | null }): boolean =>
  !isConsultationName(order.test_name) && !isPaidStatus(order.payment_status) && String(order.status ?? "").toLowerCase() !== "cancelled";

/** What the patient still has to pay at home; null when it's paid already or nothing is due. */
export function homePaymentDue(
  order: Payment & { test_name?: string | null; status?: string | null; total?: number | string | null },
): number | null {
  const total = Number(order.total ?? 0);
  return total > 0 && needsHomePayment(order) ? total : null;
}
