/**
 * One home visit for several people: each person gets an order of their own (their own
 * tests, report and cancel button), and the orders share a `visit_group_id`.
 *
 * - A visit takes one place in the lab's collection slot, however many people it has.
 * - The collection fee and the platform fee are charged once, on the visit's first order.
 * - A lab offer is worked out on the visit's whole subtotal and shared out between the
 *   orders in proportion to their subtotals.
 *
 * No Deno code here, so the app's tests can run it.
 */
import { normalizeCollectionSlot } from "./slot-capacity.ts";

/** Most people one collection visit can take. */
export const MAX_VISIT_PEOPLE = 4;

export interface VisitShare {
  subtotal: number;
  discount: number;
  collectionFee: number;
  platformFee: number;
  /** What this person's order costs the patient. */
  total: number;
  /** The lab's share of this order: its tests after the lab's own offer, plus the collection fee. */
  labAmount: number;
}

const money = (v: number) => (Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0);

export function splitVisitCharges(input: {
  /** Each person's subtotal, in order; the first carries the visit's fees. */
  subtotals: number[];
  discount: number;
  collectionFee: number;
  platformFee: number;
  /** True when the discount is the lab's own offer, so it lowers the lab's share too. */
  labOffer: boolean;
}): VisitShare[] {
  const subtotals = input.subtotals.map(money);
  const whole = subtotals.reduce((sum, value) => sum + value, 0);
  const discount = Math.min(money(input.discount), whole);
  const collectionFee = money(input.collectionFee);
  const platformFee = money(input.platformFee);

  let discountLeft = discount;
  return subtotals.map((subtotal, index) => {
    const last = index === subtotals.length - 1;
    const share = last
      ? discountLeft
      : Math.min(discountLeft, whole > 0 ? money((discount * subtotal) / whole) : 0);
    discountLeft = money(discountLeft - share);
    const fees = index === 0 ? { collectionFee, platformFee } : { collectionFee: 0, platformFee: 0 };
    const net = money(subtotal - share);
    return {
      subtotal,
      discount: share,
      ...fees,
      total: money(net + fees.collectionFee + fees.platformFee),
      labAmount: money((input.labOffer ? net : subtotal) + fees.collectionFee),
    };
  });
}

interface BookedOrder {
  id: string;
  visit_group_id?: string | null;
  scheduled_date?: string | null;
  scheduled_time_slot?: string | null;
  status?: string | null;
}

/**
 * Visits booked in each slot, keyed `YYYY-MM-DD|slot-id`. Orders of one visit count once;
 * cancelled orders don't count. Pass `skipVisit` to leave one visit out (it is being moved).
 */
export function bookedVisitsBySlot(orders: BookedOrder[], skipVisit?: string | null): Record<string, number> {
  const visits: Record<string, Set<string>> = {};
  for (const order of orders) {
    if (String(order.status ?? "").toLowerCase() === "cancelled") continue;
    const visit = order.visit_group_id || order.id;
    if (skipVisit && visit === skipVisit) continue;
    const slot = normalizeCollectionSlot(order.scheduled_time_slot);
    if (!slot || !order.scheduled_date) continue;
    const key = `${String(order.scheduled_date).slice(0, 10)}|${slot.id}`;
    (visits[key] ??= new Set()).add(visit);
  }
  return Object.fromEntries(Object.entries(visits).map(([key, set]) => [key, set.size]));
}
