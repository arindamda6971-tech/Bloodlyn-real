import { useMemo, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { applyLiveRules, livePriceChanges, rulesFromProducts, withoutPrices } from "@/lib/prescription-requirement";

// A lab can change a price after its test went into the cart. create-order charges the lab's
// price of now, so the cart takes it over and says so.

const LAB = "33333333-3333-3333-3333-333333333333";
const VENDOR = "11111111-1111-1111-1111-111111111111";
const product = (price: number, over: Record<string, unknown> = {}) => ({ name: "CBC", product_name: "CBC", price, availability_type: "GENERAL", ...over });
const cbc = { id: "t1", name: "CBC", price: 200, quantity: 1, labId: LAB, vendorId: VENDOR, availabilityType: "GENERAL" };

const h = vi.hoisted(() => ({ products: [] as unknown[], fail: false, items: [] as unknown[] }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q,
        in: () => q,
        eq: () => q,
        then: (ok: (v: unknown) => unknown) => Promise.resolve(h.fail ? { data: null, error: new Error("offline") } : { data: h.products, error: null }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock("@/contexts/CartContext", () => ({
  useCart: () => {
    const [items, setItems] = useState(h.items as Array<typeof cbc>);
    return useMemo(() => ({
      items,
      refreshItemRules: (rules: Parameters<typeof applyLiveRules>[1]) => setItems((prev) => applyLiveRules(prev, rules)),
      setItems,
    }), [items]);
  },
}));

import { useCart } from "@/contexts/CartContext";
import { useLiveTestRules } from "@/hooks/useLiveTestRules";

describe("the lab's live price", () => {
  const rules = rulesFromProducts([product(250)]);

  it("replaces the cart's price, and is news only when a price really changed", () => {
    expect(livePriceChanges([cbc], rules)).toEqual([{ name: "CBC", price: 250 }]);
    expect(applyLiveRules([cbc], rules)[0]).toMatchObject({ price: 250, quantity: 1 });
    expect(livePriceChanges([{ ...cbc, price: 250 }], rules)).toEqual([]);
    // No price saved on the item: corrected, but nothing "changed".
    expect(livePriceChanges([{ ...cbc, price: 0 }], rules)).toEqual([]);
    expect(applyLiveRules([{ ...cbc, price: 0 }], rules)[0].price).toBe(250);
  });

  it("goes by the exact name, ignoring capitals", () => {
    expect(applyLiveRules([{ ...cbc, name: "cbc" }], rules)[0].price).toBe(250);
    expect(applyLiveRules([{ ...cbc, name: "CBC with ESR" }], rules)[0].price).toBe(200);
  });

  it("leaves alone a test with no lab yet, and packages", () => {
    // Step 2 reads the rules of a lab the patient only tapped.
    expect(applyLiveRules([{ ...cbc, labId: undefined }], rules)[0].price).toBe(200);
    expect(applyLiveRules([{ ...cbc, kind: "package" }], rules)[0].price).toBe(200);
    expect(livePriceChanges([{ ...cbc, labId: undefined }, { ...cbc, kind: "package" }], rules)).toEqual([]);
  });

  it("never takes ₹0, or picks between two tests of the same name", () => {
    for (const products of [[product(0)], [product(250), product(300)]]) {
      const unsure = rulesFromProducts(products);
      expect(applyLiveRules([cbc], unsure)[0].price).toBe(200);
      expect(livePriceChanges([cbc], unsure)).toEqual([]);
    }
  });

  it("isn't taken from rules saved on the phone", () => {
    expect(applyLiveRules([cbc], withoutPrices(rules))[0].price).toBe(200);
  });
});

describe("useLiveTestRules", () => {
  const open = (saved?: unknown) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    if (saved) client.setQueryData(["live-test-rules", "", `${LAB}:CBC`], saved);
    return renderHook(() => {
      const cart = useCart() as unknown as { items: Array<typeof cbc>; setItems: (items: Array<typeof cbc>) => void };
      return { ...useLiveTestRules(), cart };
    }, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  };

  beforeEach(() => {
    h.products = [product(250)];
    h.fail = false;
    h.items = [cbc];
  });

  it("tells which price the lab changed", async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.priceChanges).toEqual([{ name: "CBC", price: 250 }]));
  });

  it("says nothing when the price is the same", async () => {
    h.products = [product(200)];
    const { result } = open();
    await waitFor(() => expect(result.current.rules).toBeDefined());
    await act(async () => {});
    expect(result.current.priceChanges).toEqual([]);
  });

  it("waits for a fresh answer: a price saved on the phone may be old", async () => {
    h.fail = true;
    const { result } = open(rulesFromProducts([product(180)]));
    await waitFor(() => expect(result.current.rules).toBeDefined());
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(result.current.priceChanges).toEqual([]);
  });
});
