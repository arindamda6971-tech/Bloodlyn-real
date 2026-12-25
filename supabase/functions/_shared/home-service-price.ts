/**
 * Home BP checks and home ECGs in a booking: the lab's own price for them, and whether the
 * lab still offers them. The item's id carries the lab's id: "bp-<lab id>", "ecg-<lab id>",
 * or "ecg-<lab id>-addon" when it is added to a lab test.
 *
 * No Deno code here, so the app's tests can run it.
 */
export interface HomeServiceLab {
  id: string;
  offers_home_bp?: boolean | null;
  home_bp_price?: number | string | null;
  offers_home_ecg?: boolean | null;
  ecg_available?: boolean | null;
  ecg_price?: number | string | null;
}

/** The lab's columns this needs. */
export const HOME_SERVICE_COLUMNS = "id, offers_home_bp, home_bp_price, offers_home_ecg, ecg_available, ecg_price";

const ITEM_ID = /^(bp|ecg)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-|$)/i;

/** The whole lab id in a BP or ECG item's id, else null. */
export const homeServiceLabId = (itemId: string): string | null => ITEM_ID.exec(itemId)?.[2].toLowerCase() ?? null;

/**
 * What the lab says about this item: its price, or that it doesn't offer the service.
 * Null when nothing is known (another kind of item, the lab wasn't read, no price saved):
 * the booking then goes on with the price the app sent, as before.
 */
export function homeServiceAnswer(
  itemId: string,
  labs: HomeServiceLab[] | null | undefined,
): { price: number } | { refused: string } | null {
  const labId = homeServiceLabId(itemId);
  const lab = labId ? labs?.find((l) => l.id.toLowerCase() === labId) : undefined;
  if (!lab) return null;

  if (/^ecg-/i.test(itemId)) {
    // The app offers ECG when either flag is on. A flag never filled in on an older lab
    // doesn't say "no", so only two plain noes refuse the booking.
    if (lab.offers_home_ecg === false && lab.ecg_available === false) {
      return { refused: "This lab doesn't offer home ECG any more." };
    }
    const price = Number(lab.ecg_price);
    return price > 0 ? { price } : null;
  }

  if (lab.offers_home_bp === false) return { refused: "This lab doesn't offer home BP check any more." };
  return lab.offers_home_bp === true && lab.home_bp_price != null ? { price: Number(lab.home_bp_price) } : null;
}
