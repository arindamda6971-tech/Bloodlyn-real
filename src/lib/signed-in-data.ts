import type { QueryClient } from "@tanstack/react-query";
import { clearOfflineReports } from "@/lib/offline-storage";

/**
 * What this device keeps about whoever is signed in: the saved copy of their reports,
 * bookings, prescriptions, family and addresses (the React Query cache), the cart, PIN
 * checks, support tickets, the details typed in at checkout, and report files kept for
 * offline viewing. All of it goes when they sign out, and whenever the app finds that what
 * it kept belongs to someone other than whoever is signed in now: a session that ran out
 * while the app was closed, or another account signing in on the same phone.
 *
 * The owner is recorded under DATA_OWNER_KEY, because the query cache is saved to
 * localStorage again a second after anything changes: deleting the saved copy alone left
 * the copy in memory to be written straight back, and the next person to sign in saw it.
 */

export const QUERY_CACHE_KEY = "bloodlyn-query-cache";
export const DATA_OWNER_KEY = "bloodlyn-data-owner";
const NOBODY = "signed-out";

const PERSONAL_KEYS = new Set([
  QUERY_CACHE_KEY,
  "addresses_fallback",
  "user_addresses",
  "family_members_fallback",
  "bloodlyn_last_address_title",
  "bloodlyn_last_address_line",
  "bloodlyn_support_tickets",
  "BloodLyn_real_orders",
]);
const PERSONAL_PREFIXES = ["BloodLyn_cart_items", "bloodlyn_service_pincode_", "location_checked_", "bloodlyn-family-members"];

// Kept across sign-outs: it only says the opening animation has played in this tab.
const KEEP_IN_SESSION = new Set(["bl_opening_shown"]);

let forgottenThisVisit = false;

const isPersonal = (key: string) => PERSONAL_KEYS.has(key) || PERSONAL_PREFIXES.some((prefix) => key.startsWith(prefix));

/** Removes everything this device keeps about the person who was signed in. */
export function forgetSignedInData(queryClient?: QueryClient | null): void {
  forgottenThisVisit = true;
  // Memory first, so nothing is left for the cache saver to write back.
  queryClient?.clear();
  try {
    for (const key of Object.keys(localStorage)) if (isPersonal(key)) localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable (private mode, quota); memory is already clear.
  }
  try {
    for (const key of Object.keys(sessionStorage)) if (!KEEP_IN_SESSION.has(key)) sessionStorage.removeItem(key);
  } catch {
    // As above.
  }
  void clearOfflineReports().catch(() => undefined);
}

/**
 * Called with whoever Supabase says is signed in (null for nobody) each time it says so.
 * If what the device keeps belongs to someone else, it's removed before anything is shown.
 * Returns true when it was.
 */
export function settleDataOwner(userId: string | null, queryClient?: QueryClient | null): boolean {
  let owner: string | null;
  try {
    owner = localStorage.getItem(DATA_OWNER_KEY);
  } catch {
    return false;
  }
  const now = userId ?? NOBODY;
  if (owner === now) return false;
  // Someone signed in before and it isn't them now. With no owner recorded (saved before
  // this existed) the data can't be trusted to anyone once nobody is signed in; a person
  // signing in over it keeps it, as it was almost certainly saved by them.
  const belongsToSomeoneElse = owner === null ? userId === null : owner !== NOBODY;
  if (belongsToSomeoneElse) forgetSignedInData(queryClient);
  try {
    localStorage.setItem(DATA_OWNER_KEY, now);
  } catch {
    // Without storage there's nothing saved to protect.
  }
  return belongsToSomeoneElse;
}

/**
 * True once anything was forgotten since the app opened. The saved query cache is read
 * when the app opens and put back a moment later, so if the person it belonged to was
 * already found to be gone, what's put back must be dropped too.
 */
export const forgotSignedInDataThisVisit = () => forgottenThisVisit;

/** For tests. */
export const resetSignedInDataForTests = () => {
  forgottenThisVisit = false;
};

/**
 * Removes the saved Supabase session from this device. Used when signing out couldn't
 * reach the server: Supabase then keeps the session, and the patient would still be
 * signed in the next time the app opens.
 */
export function removeSavedSession(): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith("sb-")) localStorage.removeItem(key);
  } catch {
    // Storage unavailable.
  }
}
