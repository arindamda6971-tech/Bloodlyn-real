/** Items older than this leave the cart, so an old test never turns up in a new booking. */
export const CART_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Before per-account keys every account on a device shared this one, so items moved between accounts. */
export const LEGACY_CART_KEY = "BloodLyn_cart_items";

/** The device copy of one account's cart. */
export const cartStorageKey = (userId?: string | null) => `${LEGACY_CART_KEY}:${userId || "guest"}`;

/** What this device changed that the account's cart doesn't have yet: `{ id, before }`. */
export const unsavedCartKey = (cartKey: string) => `${cartKey}:unsaved`;

/**
 * The cart was changed here and the account doesn't know yet (no internet, or its cart was
 * still loading). What was added or removed since `before`, the last cart both agreed on, is
 * applied to the account's items: neither side is lost, and a test booked on another phone
 * can't come back from this phone's copy. `leftOut` holds added tests that can't be booked
 * together with the account's items.
 */
export function mergeCartChanges<T>(
  { before, now, account }: { before: T[]; now: T[]; account: T[] },
  same: (a: T, b: T) => boolean,
  goTogether: (a: T, b: T) => boolean,
): { items: T[]; leftOut: T[] } {
  const find = (list: T[], item: T) => list.find((other) => same(other, item));
  const kept = account.filter((item) => !find(before, item) || find(now, item));
  const items = kept.map((item) => {
    const edited = find(now, item);
    return edited && JSON.stringify(edited) !== JSON.stringify(find(before, item)) ? edited : item;
  });
  const leftOut: T[] = [];
  // The same test, but now from another lab than the rest of the account's cart.
  kept.forEach((item, i) => {
    if (goTogether(item, items[i]) || items.every((other, j) => i === j || goTogether(other, items[i]))) return;
    leftOut.push(items[i]);
    items[i] = item;
  });
  for (const item of now) {
    if (find(before, item) || find(account, item)) continue;
    if (items.every((other) => goTogether(other, item))) items.push(item);
    else leftOut.push(item);
  }
  return { items, leftOut };
}

/** True while an item is under a day old. An item with no time (older builds) is kept. */
export function isFreshCartItem(addedAt: string | null | undefined, now: number = Date.now()): boolean {
  if (!addedAt) return true;
  const time = new Date(addedAt).getTime();
  if (Number.isNaN(time)) return true;
  return now - time < CART_MAX_AGE_MS;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lab ids worth checking: real diagnostic centres, not "doctor-service" style placeholders. */
export const labIdsToCheck = (items: { labId?: string }[]) =>
  [...new Set(items.map((item) => item.labId).filter((id): id is string => !!id && UUID.test(id)))];

/**
 * Splits the cart into items whose lab still takes bookings and items whose lab
 * was removed or switched off. `labs` is what the database returned for labIdsToCheck.
 */
export function splitByOpenLab<T extends { labId?: string }>(
  items: T[],
  labs: { id: string; is_active: boolean | null }[],
): { kept: T[]; removed: T[] } {
  const open = new Set(labs.filter((lab) => lab.is_active !== false).map((lab) => lab.id));
  const kept: T[] = [];
  const removed: T[] = [];
  for (const item of items) {
    if (item.labId && UUID.test(item.labId) && !open.has(item.labId)) removed.push(item);
    else kept.push(item);
  }
  return { kept, removed };
}

/** "Add more tests" goes back to the cart's lab page; with no lab yet, to the test list. */
export const addMoreTestsPath = (labId: string | null | undefined): string =>
  labId && labId.trim() ? `/lab/${encodeURIComponent(labId.trim())}` : "/categories";
