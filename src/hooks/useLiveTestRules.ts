import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCart } from "@/contexts/CartContext";
import {
  fetchLiveTestRules,
  livePriceChanges,
  prescriptionTestsFrom,
  withoutPrices,
  type LivePriceChange,
} from "@/lib/prescription-requirement";

/**
 * Keeps the cart in step with the lab's current rules while the patient books:
 * corrects the days and price saved on each test, says which tests need a prescription,
 * and which prices the lab changed.
 * Pass vendorId once a lab has been chosen. Always re-checked on opening, since
 * these screens decide what can be booked.
 */
export function useLiveTestRules(vendorId?: string | null, enabled = true) {
  const { items, refreshItemRules } = useCart();
  const { data: rules, isFetchedAfterMount, isError } = useQuery({
    queryKey: ["live-test-rules", vendorId ?? "", items.map((item) => `${item.labId}:${item.name}`).join("|")],
    queryFn: () => fetchLiveTestRules(items, vendorId),
    enabled: enabled && items.length > 0,
    staleTime: 0,
  });

  // The answer kept on the phone from an earlier visit may hold an old price, so prices
  // wait for the one read now.
  const pricesAreLive = isFetchedAfterMount && !isError;
  const [changes, setChanges] = useState<LivePriceChange[]>([]);

  useEffect(() => {
    if (!rules) return;
    if (!pricesAreLive) {
      refreshItemRules(withoutPrices(rules));
      return;
    }
    // Looked at before the items take the new price: afterwards nothing shows it changed.
    const found = livePriceChanges(items, rules);
    if (found.length > 0) setChanges((prev) => [...prev.filter((p) => !found.some((f) => f.name === p.name)), ...found]);
    refreshItemRules(rules);
  }, [rules, pricesAreLive, items, refreshItemRules]);

  const prescriptionTests = useMemo(() => prescriptionTestsFrom(items, rules), [items, rules]);
  // Only while the test is still in the cart at that price.
  const priceChanges = useMemo(
    () => changes.filter((change) => items.some((item) => item.name === change.name && Number(item.price) === change.price)),
    [changes, items],
  );
  return { prescriptionTests, rules, priceChanges };
}
