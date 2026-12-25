import { isLabClosed } from "@/lib/lab-reliability";

/** The columns of a lab's row that say whether it does home BP checks and home ECGs, and for how much. */
export interface HomeServicesLab {
  offers_home_bp?: boolean | null;
  home_bp_price?: number | string | null;
  offers_home_ecg?: boolean | null;
  ecg_available?: boolean | null;
  ecg_price?: number | string | null;
  is_active?: boolean | null;
  paused_until?: string | null;
  bookings_on_hold?: boolean | null;
}

const priceIf = (offered: boolean, price: number | string | null | undefined): number | null =>
  offered && Number(price) > 0 ? Number(price) : null;

/** The lab's price for a home BP check. Null when it doesn't offer one or saved no price: it isn't shown then. */
export const homeBpPrice = (lab: HomeServicesLab | null | undefined): number | null =>
  priceIf(lab?.offers_home_bp === true, lab?.home_bp_price);

/** The same for a home ECG, which a lab offers when either flag is on. */
export const homeEcgPrice = (lab: HomeServicesLab | null | undefined): number | null =>
  priceIf(lab?.offers_home_ecg === true || lab?.ecg_available === true, lab?.ecg_price);

/**
 * The lowest price among the labs that take bookings, for Home's tiles. Null = no such lab.
 * Undefined while the labs haven't loaded: that isn't "no lab", so the tile stays.
 */
export function lowestHomePrice<T extends HomeServicesLab>(
  labs: T[] | undefined,
  priceOf: (lab: T) => number | null,
): number | null | undefined {
  if (!labs) return undefined;
  const prices = labs.filter((lab) => !isLabClosed(lab)).map(priceOf).filter((price): price is number => price !== null);
  return prices.length > 0 ? Math.min(...prices) : null;
}

const amount = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/**
 * What the server charged for a home BP or ECG visit, for the success page. An older server
 * doesn't say, so then it is what the page showed.
 */
export function chargedForVisit(
  answer: { total?: unknown; platformFee?: unknown; collectionFee?: unknown } | null | undefined,
  shown: { price: number; platformFee: number },
) {
  const total = amount(answer?.total);
  const platformFee = amount(answer?.platformFee) ?? shown.platformFee;
  const collectionFee = amount(answer?.collectionFee);
  return {
    subtotal: total !== null && collectionFee !== null ? Math.max(0, total - platformFee - collectionFee) : shown.price,
    collectionFee: collectionFee ?? 0,
    platformFee,
    total: total ?? shown.price + platformFee,
  };
}
