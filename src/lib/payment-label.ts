/**
 * How a booking is or was paid, in the patient's words. Patients pay the lab at home after
 * the sample is collected; the collector's app records cash or online (the lab's QR code).
 */
export function paidHow(method: string | null | undefined, visit = false): string | null {
  const m = method?.trim().toLowerCase();
  if (!m) return null;
  if (m === "cod") return visit ? "Pay after the visit" : "Pay after blood collection";
  if (m === "cash") return "Paid by cash";
  if (m === "online") return "Paid online to the lab";
  if (m === "upi") return "UPI";
  if (m === "card") return "Credit / Debit Card";
  return method!.replace(/_/g, " ");
}
