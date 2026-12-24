import { applyLiveRules, type LiveTestRules } from "@/lib/prescription-requirement";
import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { triggerHaptic } from "@/utils/haptics";
import { useHaptics } from "@/hooks/useHaptics";
import { toast } from "sonner";
import { Analytics } from "@/lib/analytics";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { getCommonSpecializedDays, normalizeAvailabilityType, normalizeAvailableDays } from "@/lib/test-availability";
import { simplifyTestName } from "@/utils/simplify-test-name";
import {
  LEGACY_CART_KEY,
  cartStorageKey,
  isFreshCartItem,
  labIdsToCheck,
  mergeCartChanges,
  splitByOpenLab,
  unsavedCartKey,
} from "@/lib/cart-cleanup";

interface CartItem {
  id: string;
  name: string;
  price: number;
  labId?: string;
  labName?: string;
  vendorId?: string;
  quantity: number;
  familyMemberId?: string;
  category?: string;
  kind?: "test" | "package";
  availabilityType?: "GENERAL" | "SPECIALIZED";
  availableDays?: string[];
  sampleType?: string;
  preparationRequired?: boolean;
  preparationInstruction?: string;
  fastingRequired?: boolean;
  fastingInstruction?: string;
  reportType?: string;
  /** When the patient added it; kept through every save so the 24-hour clean-up works. */
  addedAt?: string;
}

export const isSameCartItem = (
  a: { id: string; name: string },
  b: { id: string; name?: string }
): boolean => {
  if (a.id && b.id) {
    if (a.id === b.id) return true;
    // Handle composite IDs like "test-123-lab-456" vs "test-123"
    if (a.id.startsWith(b.id + "-") || b.id.startsWith(a.id + "-")) return true;
  }
  if (a.name && b.name) {
    const cleanA = a.name.trim().toLowerCase();
    const cleanB = b.name.trim().toLowerCase();
    if (cleanA === cleanB) return true;
    const simA = simplifyTestName(a.name).trim().toLowerCase();
    const simB = simplifyTestName(b.name).trim().toLowerCase();
    if (simA && simB && simA === simB) return true;
  }
  return false;
};


interface PendingItem {
  item: Omit<CartItem, "quantity">;
  existingLabName: string;
}

// Temporary type to bypass missing schema definitions safely
type CartItemDBRow = {
  id: string;
  user_id: string;
  test_id: string | null;
  package_id: string | null;
  test_name: string | null;
  price: number | null;
  lab_id: string | null;
  lab_name: string | null;
  vendor_id?: string | null;
  quantity: number | null;
  family_member_id: string | null;
  created_at?: string;
  availability_type?: string | null;
  available_days?: string[] | null;
  sample_type?: string | null;
  preparation_required?: boolean | null;
  preparation_instruction?: string | null;
  fasting_required?: boolean | null;
  fasting_instruction?: string | null;
  report_type?: string | null;
};

interface CartContextType {
  items: CartItem[];
  addToCart: (item: Omit<CartItem, "quantity">) => boolean;
  removeFromCart: (id: string) => void;
  updateQuantity: (id: string, delta: number) => void;
  updateFamilyMember: (id: string, familyMemberId: string | undefined) => void;
  updateLabForItems: (labId: string, labName: string, itemPrices?: Record<string, number>) => void;
  /** Brings the days saved on cart items in line with the lab's current rules. */
  refreshItemRules: (rules: LiveTestRules) => void;
  clearCart: () => void;
  replaceCart: (newItems: Omit<CartItem, "quantity">[]) => void;
  itemCount: number;
  subtotal: number;
  currentLabId: string | null;
  currentLabName: string | null;
  pendingItem: PendingItem | null;
  confirmReplace: (callback?: () => void) => void;
  cancelReplace: () => void;
  isLoading: boolean;
  validateFamilyMember: (activeMemberIds: string[]) => void;
  hasItem: (testId: string, testName?: string) => boolean;
}

// The signed-in account's device copy of the cart. Each account has its own, so
// one account's items can never be uploaded into another's.
let activeCartKey = cartStorageKey(null);

const getLocalCart = (): CartItem[] => {
  try {
    const saved = localStorage.getItem(activeCartKey);
    if (!saved) return [];
    const parsed: CartItem[] = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    const unique: CartItem[] = [];
    for (const item of parsed) {
      if (isFreshCartItem(item.addedAt) && !unique.some((u) => isSameCartItem(u, item))) {
        unique.push(item);
      }
    }
    return unique;
  } catch {
    return [];
  }
};

/** Counts the patient's changes, so an answer from the server can tell it is older than one. */
let cartChanges = 0;

/** A change the account's cart doesn't have yet, and the cart both had before it. */
interface UnsavedChange {
  id: string;
  before: CartItem[];
  /** A save began to empty the account's cart and no answer came: no rows there may be our own doing. */
  emptying?: boolean;
}

const unsavedChange = (key = activeCartKey): UnsavedChange | null => {
  try {
    const parsed = JSON.parse(localStorage.getItem(unsavedCartKey(key)) ?? "null");
    return parsed && Array.isArray(parsed.before) ? parsed : null;
  } catch {
    return null;
  }
};

const setUnsavedChange = (key: string, change: UnsavedChange | null) => {
  try {
    if (change) localStorage.setItem(unsavedCartKey(key), JSON.stringify(change));
    else localStorage.removeItem(unsavedCartKey(key));
  } catch {
    // Storage can be unavailable
  }
};

/**
 * Keeps the device copy. A change made here stays "unsaved" until the account's cart has it
 * (markCartSaved), together with the cart as it was before: only that difference is ever
 * applied to the account's cart. The rest of the copy is old news, so it never puts a test
 * booked elsewhere back. `account` is what the account's cart holds, when just read.
 */
const setLocalCart = (cartItems: CartItem[], { saved = false, account }: { saved?: boolean; account?: CartItem[] } = {}) => {
  if (saved) setUnsavedChange(activeCartKey, null);
  else {
    const id = `${Date.now()}-${++cartChanges}`;
    setUnsavedChange(activeCartKey, account ? { id, before: account } : { ...(unsavedChange() ?? { before: getLocalCart() }), id });
  }
  try {
    localStorage.setItem(activeCartKey, JSON.stringify(cartItems));
  } catch {
    // Ignore storage write failures
  }
};

/** The account's cart now holds `items`. A change newer than `id` stays unsaved, on top of them. */
const markCartSaved = (key: string, id: string | undefined, items: CartItem[]) => {
  const change = unsavedChange(key);
  if (change) setUnsavedChange(key, change.id === id ? null : { id: change.id, before: items });
};

/** How long the cart is trusted before coming back to the app checks it again. */
const CART_RECHECK_MS = 2 * 60_000;

/** Tests of one lab with the same kind of booking days (the rules addToCart applies). */
const canBookTogether = (a: CartItem, b: CartItem): boolean => {
  const days = (item: CartItem) => (item.kind === "package" ? "PACKAGE" : normalizeAvailabilityType(item.availabilityType));
  return a.labId === b.labId && (!a.kind || !b.kind || days(a) === days(b));
};

const newCartItem = (item: Omit<CartItem, "quantity">): CartItem => ({ ...item, quantity: 1, addedAt: new Date().toISOString() });

const CartContext = createContext<CartContextType | undefined>(undefined);

export const CartProvider = ({ children }: { children: ReactNode }) => {
  const { user } = useAuth();
  const { impactMedium, notificationSuccess, impactLight } = useHaptics();
  const [items, setItems] = useState<CartItem[]>(() => {
    activeCartKey = cartStorageKey(user?.id);
    return getLocalCart();
  });
  const [pendingItem, setPendingItem] = useState<PendingItem | null>(null);
  const [showAvailabilityError, setShowAvailabilityError] = useState(false);
  const [blockedItem, setBlockedItem] = useState<Omit<CartItem, "quantity"> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const isInitialized = useRef(false);
  const isSyncing = useRef(false);
  const pendingSyncItems = useRef<CartItem[] | null>(null);
  const itemsNow = useRef(items);
  itemsNow.current = items;
  const loadedAt = useRef(0);
  const loadRun = useRef(0);
  /** The account's cart was read at least once: until then a change is merged into it, never saved over it. */
  const accountRead = useRef(false);

  // Load the account's cart. `quiet` is the check on coming back to the app: no messages,
  // and the cart is only touched when it really changed on another phone.
  const loadCartFromSupabase = useCallback(async ({ quiet = false }: { quiet?: boolean } = {}) => {
    activeCartKey = cartStorageKey(user?.id);
    const run = ++loadRun.current;
    /** The account changed, or the cart is being loaded again: this answer no longer counts. */
    const outdated = () => run !== loadRun.current;
    try {
      // The old device copy was shared by every account here, so it can't be trusted for anyone.
      localStorage.removeItem(LEGACY_CART_KEY);
    } catch {
      // Storage can be unavailable
    }
    if (!user) {
      // For non-logged-in users, keep existing localStorage items
      const local = getLocalCart();
      setItems(local);
      setIsLoading(false);
      isInitialized.current = true;
      return;
    }

    // This device's copy stands in while the account's cart loads, so a test added or removed
    // meanwhile changes the real cart and not an empty one.
    const unsavedBefore = unsavedChange();
    const changesBefore = cartChanges;
    if (!quiet) setItems(getLocalCart());

    try {
      // A sign-in that couldn't be renewed reads as a stranger's: no rows and no error. That
      // must not look like an empty cart.
      const { data: live } = await supabase.auth.getSession();
      const { data, error } = live.session
        ? await supabase.from("cart_items").select("*").eq("user_id", user.id)
        : { data: null, error: new Error("Not signed in right now") };
      if (outdated()) return;

      if (error) {
        console.error("Error loading cart:", error);
        if (!quiet) toast.error("Failed to load your cart. Please try refreshing.");
      } else {
        // Filter out stale items older than 24 hours to prevent unwanted items
        const now = Date.now();
        const MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
        const rows = data ?? [];
        const freshData = rows.filter((item: CartItemDBRow) => {
          if (item.created_at) {
            const age = now - new Date(item.created_at).getTime();
            return age < MAX_AGE_MS;
          }
          return true; // keep items without created_at for safety
        });

        // Delete stale items from DB
        const staleIds = rows.filter(d => !freshData.includes(d)).map(d => d.id);
        if (staleIds.length > 0) {
          await supabase.from("cart_items").delete().in("id", staleIds);
        }

        const rawCartItems = freshData
          .filter((item: CartItemDBRow) => item.test_name && item.test_name.trim() !== "" && (Number(item.price) || 0) > 0)
          .map((item: CartItemDBRow): CartItem => ({
            id: item.package_id || item.test_id || item.id,
            name: item.test_name!,
            price: Number(item.price) || 0,
            labId: item.lab_id || undefined,
            labName: item.lab_name || undefined,
            vendorId: item.vendor_id || undefined,
            quantity: item.quantity || 1,
            familyMemberId: item.family_member_id || undefined,
            kind: item.package_id ? "package" : item.test_id ? "test" : undefined,
            availabilityType: normalizeAvailabilityType(item.availability_type),
            availableDays: item.available_days || undefined,
            sampleType: item.sample_type || undefined,
            preparationRequired: item.preparation_required || undefined,
            preparationInstruction: item.preparation_instruction || undefined,
            fastingRequired: item.fasting_required ?? undefined,
            fastingInstruction: item.fasting_instruction || undefined,
            reportType: item.report_type || undefined,
            addedAt: item.created_at || undefined,
          }));

        let cartItems: CartItem[] = [];
        for (const item of rawCartItems) {
          if (!cartItems.some((existing) => isSameCartItem(existing, item))) {
            cartItems.push(item);
          }
        }

        // A lab that was removed or stopped taking bookings can't do these tests any more.
        const labIds = labIdsToCheck(cartItems);
        let closed: CartItem[] = [];
        if (labIds.length > 0) {
          const { data: labs, error: labsError } = await supabase
            .from("diagnostic_centers")
            .select("id, is_active")
            .in("id", labIds);
          if (!labsError && labs) ({ kept: cartItems, removed: closed } = splitByOpenLab(cartItems, labs));
        }
        if (outdated()) return;

        const unsaved = unsavedChange();
        // Changed here while the check was on its way, or saved since: this answer is the older one.
        if (accountRead.current && quiet && cartChanges !== changesBefore) return;
        accountRead.current = true;
        if (unsavedBefore && !unsaved) return;

        if (closed.length > 0) {
          toast(`Removed ${closed.length === 1 ? closed[0].name : `${closed.length} tests`} from your cart`, {
            description: `${closed[0].labName || "That lab"} isn't taking bookings any more.`,
          });
        }

        // A change made here that the account doesn't have yet (the internet dropped, the app was
        // closed, or the cart was still loading). An emptied cart counts too: a booked test stays out.
        const account = cartItems;
        if (unsaved) {
          const before = unsaved.emptying && rows.length === 0 ? [] : unsaved.before;
          const { items: merged, leftOut } = mergeCartChanges({ before, now: getLocalCart(), account }, isSameCartItem, canBookTogether);
          cartItems = merged;
          if (leftOut.length > 0) {
            toast.error(`${leftOut[0].name} wasn't added`, { description: "It can't be booked together with the tests already in your cart." });
          }
        }
        if (unsaved || closed.length > 0) {
          setItems(cartItems);
          setLocalCart(cartItems, { account });
          isInitialized.current = true; // a change made during this save is queued behind it
          await saveCart(cartItems, user.id);
          return;
        }

        const shown = itemsNow.current;
        const unchanged = shown.length === cartItems.length && cartItems.every((item) => shown.some((other) => isSameCartItem(other, item) && other.labId === item.labId));
        if (!quiet || !unchanged) {
          setItems(cartItems);
          setLocalCart(cartItems, { saved: true });
        }
      }
    } catch (err) {
      console.error("Error loading cart:", err);
      if (!quiet && !outdated()) toast.error("Network error while loading cart.");
    } finally {
      if (!outdated()) {
        loadedAt.current = Date.now();
        setIsLoading(false);
        isInitialized.current = true;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saveCart only uses refs
  }, [user]);

  // Sync items to Supabase safely (Delete first, then insert)
  const syncItemsToSupabase = async (cartItems: CartItem[], userId: string): Promise<boolean> => {
    try {
      // Without a valid sign-in the delete changes nothing and still reports success.
      const { data: live } = await supabase.auth.getSession();
      if (live.session?.user.id !== userId) return false;

      const key = cartStorageKey(userId);
      const sending = unsavedChange(key);
      if (sending) setUnsavedChange(key, { ...sending, emptying: true });

      // Always delete all existing cart items for user first
      const { error: deleteError } = await supabase.from("cart_items").delete().eq("user_id", userId);
      if (deleteError) {
        // Not saved: adding rows beside the old ones would double the cart. The device keeps
        // the change and saves it the next time the cart loads or changes.
        console.error("Error syncing cart (delete failed):", deleteError);
        return false;
      }
      // Empty now. If adding the rows fails, none of them may look like booked elsewhere.
      const change = unsavedChange(key);
      if (change) setUnsavedChange(key, { id: change.id, before: [] });

      if (cartItems.length === 0) {
        return true; // Cart cleared, nothing to insert
      }

      const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
      let cartItemsToInsert = cartItems.map((item): Omit<CartItemDBRow, "id" | "created_at"> => ({
        user_id: userId,
        test_id: item.kind === "test" && isUuid(item.id) ? item.id : null,
        package_id: item.kind === "package" && isUuid(item.id) ? item.id : null,
        test_name: item.name,
        price: item.price,
        lab_id: item.labId && isUuid(item.labId) ? item.labId : null,
        lab_name: item.labName || null,
        quantity: item.quantity,
        availability_type: item.availabilityType || null,
        available_days: item.availableDays || null,
        sample_type: item.sampleType || null,
        preparation_required: item.preparationRequired ?? null,
        preparation_instruction: item.preparationInstruction || null,
        fasting_required: item.fastingRequired ?? null,
        fasting_instruction: item.fastingInstruction || null,
        report_type: item.reportType || null,
        // Every save re-inserts the rows; keeping the added time is what lets old items expire.
        ...(item.addedAt ? { created_at: item.addedAt } : {}),
      } as any));

      let { error } = await supabase
        .from("cart_items")
        .insert(cartItemsToInsert);

      // Handle mock data foreign key violations
      if (error && error.message?.includes("cart_items_test_id_fkey")) {
        cartItemsToInsert = cartItemsToInsert.map(item => ({ ...item, test_id: null }));
        const retry = await supabase.from("cart_items").insert(cartItemsToInsert);
        error = retry.error;
      }
      if (error && error.message?.includes("cart_items_package_id_fkey")) {
        cartItemsToInsert = cartItemsToInsert.map(item => ({ ...item, package_id: null }));
        const retry = await supabase.from("cart_items").insert(cartItemsToInsert);
        error = retry.error;
      }
      if (error && error.message?.includes("cart_items_lab_id_fkey")) {
        cartItemsToInsert = cartItemsToInsert.map(item => ({ ...item, lab_id: null }));
        const retry = await supabase.from("cart_items").insert(cartItemsToInsert);
        error = retry.error;
      }

      if (error) {
        console.error("Error syncing cart (insert failed):", error);
        toast.error(`Failed to save items: ${error.message || error.details || "Unknown error"}`);
        return false;
      }
      return true;
    } catch (err) {
      console.error("Error syncing cart:", err);
      toast.error("Network error while syncing cart.");
      return false;
    }
  };

  // Saves one cart at a time; the last change made meanwhile goes next.
  const saveCart = async (newItems: CartItem[], userId: string) => {
    if (isSyncing.current) {
      pendingSyncItems.current = newItems;
      return;
    }

    isSyncing.current = true;
    let itemsToSync: CartItem[] | null = newItems;

    while (itemsToSync) {
      pendingSyncItems.current = null;
      const key = cartStorageKey(userId);
      const id = unsavedChange(key)?.id;
      if (await syncItemsToSupabase(itemsToSync, userId)) markCartSaved(key, id, itemsToSync);
      itemsToSync = pendingSyncItems.current;
    }

    isSyncing.current = false;
  };

  // A change made before the first load has finished is saved by that load.
  const syncCartToSupabase = useCallback(async (newItems: CartItem[]) => {
    if (!user || !isInitialized.current) return;
    // The first load failed: read the account's cart now and add this change to it.
    if (!accountRead.current) return loadCartFromSupabase({ quiet: true });
    await saveCart(newItems, user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saveCart only uses refs
  }, [user, loadCartFromSupabase]);

  // Load cart on mount when user changes (guarded against unmount to prevent leaks/crashes)
  useEffect(() => {
    isInitialized.current = false;
    accountRead.current = false;
    void loadCartFromSupabase();

    return () => {
      loadRun.current++; // an answer still on its way is for the old account
      isSyncing.current = false;
    };
  }, [user, loadCartFromSupabase]);

  // Coming back to an app left open with tests in the cart: they may have been booked on
  // another phone meanwhile. One small read, at most every 2 minutes, none for an empty cart.
  useEffect(() => {
    if (!user) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible" || (itemsNow.current.length === 0 && accountRead.current)) return;
      if (!isInitialized.current || isSyncing.current || Date.now() - loadedAt.current < CART_RECHECK_MS) return;
      void loadCartFromSupabase({ quiet: true });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [user, loadCartFromSupabase]);

  // Get current lab from cart items
  const currentLabId = items.length > 0 ? items[0].labId || null : null;
  const currentLabName = items.length > 0 ? items[0].labName || null : null;

  const hasItem = useCallback((testId: string, testName?: string) => {
    return items.some((i) => isSameCartItem(i, { id: testId, name: testName }));
  }, [items]);

  const addToCart = useCallback((item: Omit<CartItem, "quantity">): boolean => {
    if (import.meta.env.DEV) console.log("CartContext.addToCart called with:", item);

    // Prevent duplicate adds — same test cannot be added twice
    if (hasItem(item.id, item.name)) {
      toast.error("This test is already in your cart.");
      return false;
    }

    const isMedical = item.kind === "test" || item.kind === "package";
    if (isMedical) {
      const incomingType = item.kind === "package" ? "PACKAGE" : normalizeAvailabilityType(item.availabilityType);

      if (incomingType === "SPECIALIZED" && normalizeAvailableDays(item.availableDays).length === 0) {
        toast.error("This test has no booking days set. Please contact the lab.");
        return false;
      }

      const existingMedical = items.filter((existing) => existing.kind === "test" || existing.kind === "package");
      const existingTypes = existingMedical.map((existing) => 
        existing.kind === "package" ? "PACKAGE" : normalizeAvailabilityType(existing.availabilityType)
      );
      
      if (existingTypes.some((type) => type !== incomingType)) {
        setBlockedItem(item);
        setShowAvailabilityError(true);
        return false;
      }

      if (incomingType === "SPECIALIZED") {
        const commonDays = getCommonSpecializedDays([...existingMedical, item]);
        if (commonDays?.length === 0) {
          toast.error("These tests aren't available on a common day. Please book them separately.");
          return false;
        }
      }
    }

    const isServiceItem = (i: { id: string; labId?: string; name: string }) =>
      i.id.startsWith("doc-") || i.id.startsWith("physio-") || i.id.startsWith("ecg-") ||
      i.labId === "ecg-service" || i.labId === "physio-service" || i.labId === "doctor-service" ||
      i.name.includes(" with ");

    // If the cart already has items, and the user is trying to add an ECG, Doctor, or Physio service,
    // OR if the cart already has an ECG, Doctor, or Physio service and the user is trying to add anything else:
    if (items.length > 0 && (isServiceItem(item as any) || items.some((i) => isServiceItem(i as any)))) {
      setPendingItem({ item, existingLabName: items[0].name });
      return false;
    }

    // If there are items in cart and the existing cart is tied to a specific lab,
    // prevent adding an item from a different lab (or an item without labId)
    if (items.length > 0 && currentLabId && item.labId !== currentLabId) {
      setPendingItem({ item, existingLabName: currentLabName || "another lab" });
      return false;
    }

    setItems((prev) => {
      // Defensive guard inside setter as well (handles race conditions)
      if (prev.some((i) => isSameCartItem(i, item))) return prev;
      const updated = [...prev, newCartItem(item)];
      setLocalCart(updated);
      syncCartToSupabase(updated);
      impactMedium();
      return updated;
    });

    Analytics.trackAddToCart({ id: item.id, name: item.name, price: item.price, kind: item.kind });
    triggerHaptic('success');
    return true;
  }, [items, currentLabId, currentLabName, hasItem, syncCartToSupabase]);

  const confirmReplace = useCallback((callback?: () => void) => {
    if (pendingItem) {
      const newItems = [newCartItem(pendingItem.item)];
      setItems(newItems);
      setLocalCart(newItems);
      syncCartToSupabase(newItems);
      setPendingItem(null);
      if (callback) callback();
    }
  }, [pendingItem, syncCartToSupabase]);

  const cancelReplace = useCallback(() => {
    setPendingItem(null);
  }, []);

  const removeFromCart = useCallback((id: string) => {
    setItems((prev) => {
      const updated = prev.filter((item) => item.id !== id);
      setLocalCart(updated);
      syncCartToSupabase(updated);
      impactLight();
      return updated;
    });
  }, [syncCartToSupabase, impactLight]);

  const updateQuantity = useCallback((id: string, delta: number) => {
    setItems((prev) => {
      const updated = prev.map((item) =>
        item.id === id
          ? { ...item, quantity: Math.max(1, item.quantity + delta) }
          : item
      );
      setLocalCart(updated);
      syncCartToSupabase(updated);
      return updated;
    });
  }, [syncCartToSupabase]);

  const updateFamilyMember = useCallback((id: string, familyMemberId: string | undefined) => {
    setItems((prev) => {
      const updated = prev.map((item) =>
        item.id === id
          ? { ...item, familyMemberId }
          : item
      );
      setLocalCart(updated);
      syncCartToSupabase(updated);
      return updated;
    });
  }, [syncCartToSupabase]);

  const refreshItemRules = useCallback((rules: LiveTestRules) => {
    setItems((prev) => {
      const updated = applyLiveRules(prev, rules);
      if (updated === prev) return prev;
      setLocalCart(updated);
      syncCartToSupabase(updated);
      return updated;
    });
  }, [syncCartToSupabase]);

  const updateLabForItems = useCallback((labId: string, labName: string, itemPrices?: Record<string, number>) => {
    setItems((prev) => {
      const updated = prev.map((item) => {
        const key = item.id;
        const newPrice = itemPrices && itemPrices[key] !== undefined ? itemPrices[key] : item.price;
        return {
          ...item,
          labId,
          labName,
          price: newPrice,
        };
      });
      setLocalCart(updated);
      syncCartToSupabase(updated);
      return updated;
    });
  }, [syncCartToSupabase]);

  const clearCart = useCallback(() => {
    setItems([]);
    setLocalCart([]);
    syncCartToSupabase([]);
  }, [syncCartToSupabase]);

  const replaceCart = useCallback((newItems: Omit<CartItem, "quantity">[]) => {
    const updated = newItems.map((item) => newCartItem(item));
    setItems(updated);
    setLocalCart(updated);
    // wait for next tick to bypass any isSyncing locks from previous clearCart if any
    setTimeout(() => {
      syncCartToSupabase(updated);
    }, 50);
  }, [syncCartToSupabase]);

  const validateFamilyMember = useCallback((activeMemberIds: string[]) => {
    setItems((prev) => {
      let changed = false;
      const updated = prev.map((item) => {
        if (item.familyMemberId && !activeMemberIds.includes(item.familyMemberId)) {
          changed = true;
          return { ...item, familyMemberId: undefined };
        }
        return item;
      });
      if (changed) {
        setLocalCart(updated);
        syncCartToSupabase(updated);
        return updated;
      }
      return prev;
    });
  }, [syncCartToSupabase]);

  const { itemCount, subtotal } = useMemo(
    () => ({
      itemCount: items.reduce((acc, item) => acc + item.quantity, 0),
      subtotal: items.reduce((acc, item) => acc + item.price * item.quantity, 0),
    }),
    [items]
  );

  // Stable context value: consumers only re-render when cart state actually
  // changes, not when an ancestor provider (theme/auth) re-renders.
  const value = useMemo<CartContextType>(
    () => ({
      items,
      addToCart,
      removeFromCart,
      updateQuantity,
      updateFamilyMember,
      updateLabForItems,
      refreshItemRules,
      clearCart,
      replaceCart,
      itemCount,
      subtotal,
      currentLabId,
      currentLabName,
      pendingItem,
      confirmReplace,
      cancelReplace,
      isLoading,
      validateFamilyMember,
      hasItem,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, itemCount, subtotal, currentLabId, currentLabName, pendingItem, isLoading, validateFamilyMember, hasItem]
  );

  return (
    <CartContext.Provider value={value}>
      {children}
      <AlertDialog open={showAvailabilityError} onOpenChange={(open) => { setShowAvailabilityError(open); if (!open) setBlockedItem(null); }}>
        <AlertDialogContent className="w-[90%] max-w-[400px] rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Cannot add test</AlertDialogTitle>
            <AlertDialogDescription>
              Tests done every day, tests done on selected days, and health packages can't be booked together. Please place separate orders.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col sm:flex-col items-stretch gap-2 mt-4 sm:space-x-0">
            <AlertDialogAction
              onClick={() => {
                if (blockedItem) {
                  const newItems = [newCartItem(blockedItem)];
                  setItems(newItems);
                  setLocalCart(newItems);
                  syncCartToSupabase(newItems);
                  Analytics.trackAddToCart({ id: blockedItem.id, name: blockedItem.name, price: blockedItem.price, kind: blockedItem.kind });
                  triggerHaptic('success');
                }
                setBlockedItem(null);
                setShowAvailabilityError(false);
              }}
              className="w-full bg-destructive hover:bg-destructive/90 text-white"
            >
              Clear cart & add this test
            </AlertDialogAction>
            <AlertDialogAction
              onClick={() => { setShowAvailabilityError(false); setBlockedItem(null); }}
              className="w-full text-white"
            >
              Got it
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    // Provide safe defaults when CartProvider is not present (useful for isolated tests)
    return {
      items: [],
      addToCart: () => false,
      removeFromCart: () => {},
      updateQuantity: () => {},
      updateFamilyMember: () => {},
      updateLabForItems: () => {},
      refreshItemRules: () => {},
      clearCart: () => {},
      replaceCart: () => {},
      itemCount: 0,
      subtotal: 0,
      currentLabId: null,
      currentLabName: null,
      pendingItem: null,
      confirmReplace: () => {},
      cancelReplace: () => {},
      isLoading: false,
      validateFamilyMember: () => {},
      hasItem: () => false,
    } as CartContextType;
  }
  return context;
};
