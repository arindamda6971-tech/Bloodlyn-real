/**
 * An Indian mobile number as typed by a patient: "+91 98765 43210", "098765 43210" or
 * "9876543210" all give "9876543210". null when it isn't a 10-digit mobile number.
 *
 * Shared by the doctor booking screen and create-order: a doctor booking needs a number
 * the doctor can call, because the in-app ring only reaches a patient while BloodLyn is
 * open.
 */
export function indianMobile(raw: unknown): string | null {
  let digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
