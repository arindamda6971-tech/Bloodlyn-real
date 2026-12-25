import { calculateDeliveryFee } from "@/lib/delivery-fee";

const LAB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What is known about the lab's fee for coming home. */
export type HomeVisitFee =
  /** Nobody comes home: a consultation. */
  | { state: "none" }
  | { state: "no-lab" }
  | { state: "loading" }
  | { state: "unknown" }
  | { state: "known"; fee: number };

export interface CartBill {
  items: number;
  homeVisit: HomeVisitFee;
  /** The home visit fee as a number: ₹0 when there is none, or it isn't known. */
  visitFee: number;
  /** Null while it loads, or when it couldn't be read. */
  platformFee: number | null;
  platformFeeLoading: boolean;
  /** Null until every fee is known, so a half-known total never looks final. */
  total: number | null;
}

/**
 * What the patient pays, worked out as create-order does: the lab's own fee rules on the
 * whole subtotal before any discount, then the platform fee. The cart, step 2 and checkout
 * all use this, so they show the same total.
 */
export function cartBill(input: {
  subtotal: number;
  /** The items' lab. "physio-service" and the like are no lab: nobody comes home. */
  labId: string | null | undefined;
  /** Only consultations, whose lab id may be missing. */
  consultation?: boolean;
  /** The lab's fee rules. Undefined = not known; null or a list = known. */
  feeRules: unknown;
  feesLoading?: boolean;
  platformFee: number | null;
  platformFeeLoading?: boolean;
  /** From the lab's offer, picked at checkout. */
  discount?: number;
  freeVisit?: boolean;
}): CartBill {
  const homeVisit: HomeVisitFee = input.consultation || (input.labId && !LAB_ID.test(input.labId))
    ? { state: "none" }
    : !input.labId
      ? { state: "no-lab" }
      : input.feeRules === undefined
        ? { state: input.feesLoading ? "loading" : "unknown" }
        : { state: "known", fee: input.freeVisit ? 0 : calculateDeliveryFee(input.feeRules, input.subtotal) };
  const visitFee = homeVisit.state === "known" ? homeVisit.fee : 0;
  const visitKnown = homeVisit.state === "known" || homeVisit.state === "none";
  return {
    items: input.subtotal,
    homeVisit,
    visitFee,
    platformFee: input.platformFee,
    platformFeeLoading: input.platformFee === null && !!input.platformFeeLoading,
    total: visitKnown && input.platformFee !== null
      ? Math.max(0, input.subtotal - (input.discount ?? 0)) + visitFee + input.platformFee
      : null,
  };
}

/**
 * A lab's own price for a test in the cart: the same name first, then a near one. ₹0 when it
 * has none. The lab's saved list may hold plain names too, which carry no price.
 */
export function labPriceFor(labTests: unknown, testName: string): number {
  const wanted = testName.trim().toLowerCase();
  const priced = (Array.isArray(labTests) ? labTests : []).flatMap((test) => {
    const name = String(test?.test_name || test?.name || test?.product_name || "").trim().toLowerCase();
    const price = Number(test?.price) || 0;
    return name && price > 0 ? [{ name, price }] : [];
  });
  const match = priced.find((test) => test.name === wanted) ?? priced.find((test) => test.name.includes(wanted) || wanted.includes(test.name));
  return match?.price ?? 0;
}

/** The charges on a booked order, apart from the tests themselves. */
export function orderFeeLines(
  order: {
    total?: number | string | null;
    subtotal?: number | string | null;
    discount?: number | string | null;
    platform_fee?: number | string | null;
    collection_fee?: number | string | null;
  },
  isConsultation: boolean,
): Array<{ label: string; amount: number }> {
  const charges = Number(order.total) - Number(order.subtotal) + (Number(order.discount) || 0);
  if (!(charges > 0)) return [];
  const homeVisit = Number(order.collection_fee) || 0;
  const platformFee = Number(order.platform_fee) || 0;
  if (Math.abs(homeVisit + platformFee - charges) < 0.01) {
    return [
      { label: "Home collection", amount: homeVisit },
      { label: "Platform fee", amount: platformFee },
    ].filter((line) => line.amount > 0);
  }
  // Older orders don't have the two amounts saved. A consultation has no other charge.
  return [{ label: isConsultation ? "Platform fee" : "Home collection & other charges", amount: charges }];
}
