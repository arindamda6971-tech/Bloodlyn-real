/**
 * What a booking costs the patient, and what the lab or doctor is told it earns.
 *
 * - The flat platform fee (Admin → Revenue → Platform fee) is charged on every booking:
 *   lab tests and doctor consultations alike.
 * - The collection fee is for lab tests only; a consultation never has one.
 * - The partner's amount never includes the platform fee: that is BloodLyn's, and labs
 *   and doctors don't see it.
 *
 * No Deno code here, so the app's tests can run it.
 */
export interface BookingCharges {
  /** Subtotal after discounts. */
  net: number;
  collectionFee: number;
  platformFee: number;
  /** What the patient pays. */
  total: number;
  /** A doctor's consultation fee as sent to him: the net amount, no platform fee. */
  doctorFee: number;
}

const money = (v: number) => (Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0);

export function bookingCharges(input: {
  isDoctorOnly: boolean;
  subtotal: number;
  discount: number;
  collectionFee: number;
  platformFee: number;
}): BookingCharges {
  const net = money(input.subtotal - money(input.discount));
  const collectionFee = input.isDoctorOnly ? 0 : money(input.collectionFee);
  const platformFee = money(input.platformFee);
  return { net, collectionFee, platformFee, total: money(net + collectionFee + platformFee), doctorFee: net };
}
