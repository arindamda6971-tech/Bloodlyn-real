import { cancelledByPatient } from "@/lib/booking-changes";
import type { MovableItem } from "@/lib/lab-switch";

/**
 * "Book this test from another lab": when a lab declines or cancels a booking, the
 * patient can book the same tests at another lab from the order (ChangeLabScreen, with
 * this state). The lab that cancelled is never offered again, and nothing is booked
 * until the patient picks a lab and checks out as usual.
 */
export interface RebookState {
  tests: MovableItem[];
  labName: string | null;
  vendorId: string | null;
  /** What the patient was paying at the first lab, so other labs' prices compare to it. */
  subtotal: number;
}

interface CancelledOrder {
  status?: string | null;
  is_escalated?: boolean | null;
  cancellation_reason?: string | null;
}

/**
 * The lab declined or cancelled it: not the patient's own cancel and not a missed home
 * visit the patient reported. Lab tests only (BP/ECG home checks book differently).
 */
export function cancelledByLab(order: CancelledOrder, isVitals: boolean): boolean {
  return (
    String(order.status ?? "").toLowerCase() === "cancelled" &&
    !isVitals &&
    !order.is_escalated &&
    !cancelledByPatient(order.cancellation_reason)
  );
}

/**
 * The patient reported that no one came for the home visit (the order was closed as a
 * missed visit). Lab tests only: say sorry and offer the same tests at another lab.
 */
export function missedHomeVisit(order: CancelledOrder, isVitals: boolean): boolean {
  return String(order.status ?? "").toLowerCase() === "cancelled" && !isVitals && !!order.is_escalated;
}

/**
 * The lab asked to move the visit and the patient cancelled instead: the patient's own
 * cancel, but because of the lab, so the same tests are offered at another lab.
 */
export function declinedLabMove(order: CancelledOrder, isVitals: boolean): boolean {
  return (
    String(order.status ?? "").toLowerCase() === "cancelled" &&
    !isVitals &&
    /^cancelled by patient: didn't accept the lab's new time/i.test(order.cancellation_reason?.trim() ?? "")
  );
}

export const DECLINED_MOVE_MESSAGE = {
  title: "Booking cancelled",
  message: "You didn't take the lab's new time. You can book the same tests from another lab.",
};

export const MISSED_VISIT_SORRY = {
  title: "We're sorry the sample collector didn't come",
  message: "We've told the lab. You can book the same tests from another lab.",
};

export function rebookState(
  order: { id: string; lab_name?: string | null; vendor_id?: string | null; family_member_id?: string | null },
  testNames: string[],
  items: { test_id?: string | null; package_id?: string | null; price?: number | null; quantity?: number | null }[] = [],
): RebookState {
  return {
    tests: testNames.map((name, i) => ({
      id: items[i]?.test_id || items[i]?.package_id || `rebook-${order.id}-${i}`,
      name,
      price: Number(items[i]?.price) || 0,
      familyMemberId: order.family_member_id || undefined,
    })),
    labName: order.lab_name ?? null,
    vendorId: order.vendor_id ?? null,
    subtotal: items.reduce((sum, item) => sum + (Number(item.price) || 0) * (item.quantity || 1), 0),
  };
}
