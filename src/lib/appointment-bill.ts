/**
 * A doctor booking's bill as the server saved it: the consultation fee, BloodLyn's flat
 * platform fee (₹0 on bookings made before it was charged) and the total the patient pays.
 */
export function appointmentBill(order: { total?: number | string | null; platform_fee?: number | string | null }): {
  consultationFee: number;
  platformFee: number;
  total: number;
} {
  const total = Math.max(0, Number(order.total) || 0);
  const platformFee = Math.min(total, Math.max(0, Number(order.platform_fee) || 0));
  return { consultationFee: total - platformFee, platformFee, total };
}
