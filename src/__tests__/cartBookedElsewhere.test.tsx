import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";

// A test booked on one phone must not come back into the cart from an old copy on another
// (24 Dec 2026: a booked CBC was in the cart again the next morning).

const USER = "user-1";
const KEY = `BloodLyn_cart_items:${USER}`;
const h = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  failDelete: false,
  /** The rows go, but the answer never reaches the phone. */
  loseDeleteReply: false,
  failInsert: false,
  failRead: false,
  reads: 0,
  signedIn: true,
  /** Holds back the answer of the cart read, or of the check on the labs. */
  holdCart: null as Promise<void> | null,
  holdLabs: null as Promise<void> | null,
  labs: null as { id: string; is_active: boolean }[] | null,
}));

vi.mock("@/hooks/useAuth", () => {
  const user = { id: "user-1" };
  return { useAuth: () => ({ user }) };
});
vi.mock("@/hooks/useHaptics", () => ({ useHaptics: () => ({ impactMedium: vi.fn(), notificationSuccess: vi.fn(), impactLight: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: h.signedIn ? { user: { id: "user-1" } } : null } }) },
    from: (table: string) => ({
      select: () =>
        table === "cart_items"
          ? { eq: async () => { h.reads++; const data = [...h.rows]; const fail = h.failRead; await h.holdCart; return fail ? { data: null, error: { message: "Failed to fetch" } } : { data, error: null }; } }
          : { in: async () => { await h.holdLabs; return { data: h.labs, error: null }; } },
      delete: () => ({
        eq: async () => {
          if (h.failDelete) return { error: { message: "Failed to fetch" } };
          h.rows = [];
          if (h.loseDeleteReply) return { error: { message: "Failed to fetch" } };
          return { error: null };
        },
        in: async () => ({ error: null }),
      }),
      insert: async (rows: Record<string, unknown>[]) => {
        if (h.failInsert) return { error: { message: "Failed to fetch" } };
        h.rows = [...h.rows, ...rows.map((r, i) => ({ id: `row-${i}`, created_at: new Date().toISOString(), ...r }))];
        return { error: null };
      },
    }),
  },
}));

import { CartProvider, useCart } from "@/contexts/CartContext";
import { mergeCartChanges } from "@/lib/cart-cleanup";

let cart: ReturnType<typeof useCart>;
const Probe = () => {
  cart = useCart();
  return <p data-testid="names">{cart.isLoading ? "loading" : cart.items.map((i) => i.name).join(", ") || "empty"}</p>;
};
const open = () => render(<CartProvider><Probe /></CartProvider>);
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const cbc = (addedAt: string) => ({ id: "cbc", name: "CBC", price: 300, quantity: 1, addedAt });
const row = (name: string, created_at: string) => ({ id: name, test_name: name, price: 300, created_at });
const backToTheApp = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); });

describe("a test booked on another phone", () => {
  beforeEach(() => {
    localStorage.clear();
    h.rows = [];
    h.failDelete = h.loseDeleteReply = h.failInsert = h.failRead = false;
    h.reads = 0;
    h.signedIn = true;
    h.holdCart = h.holdLabs = h.labs = null;
  });

  it("doesn't come back from this phone's old copy", async () => {
    localStorage.setItem(KEY, JSON.stringify([cbc(minutesAgo(600))]));
    open();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("empty"));
    expect(h.rows).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([]);
  });

  it("leaves an app that was still open, on coming back to it", async () => {
    h.rows = [row("CBC", minutesAgo(5))];
    open();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("CBC"));
    h.rows = []; // booked on the other phone
    await backToTheApp();
    expect(h.reads).toBe(1); // just checked: no second read yet

    const later = Date.now() + 3 * 60_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(later);
    await backToTheApp();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("empty"));
    clock.mockRestore();
  });
});

describe("a change that didn't reach the account", () => {
  beforeEach(() => {
    localStorage.clear();
    h.rows = [];
    h.failDelete = h.loseDeleteReply = h.failInsert = h.failRead = false;
    h.reads = 0;
    h.signedIn = true;
    h.holdCart = h.holdLabs = h.labs = null;
  });

  it("keeps a test added while the internet was off, and saves it on the next open", async () => {
    const first = open();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("empty"));
    h.failDelete = true;
    await act(async () => { cart.addToCart({ id: "cbc", name: "CBC", price: 300 }); });
    expect(h.rows).toHaveLength(0);
    first.unmount();

    h.failDelete = false;
    open();
    await waitFor(() => expect(h.rows).toHaveLength(1));
    expect(screen.getByTestId("names")).toHaveTextContent("CBC");
    expect(localStorage.getItem(`${KEY}:unsaved`)).toBeNull();
  });

  it("keeps the cart empty after a booking even if emptying it failed at first", async () => {
    h.rows = [row("CBC", minutesAgo(5))];
    const first = open();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("CBC"));
    h.failDelete = true;
    await act(async () => { cart.clearCart(); });
    expect(h.rows).toHaveLength(1);
    first.unmount();

    h.failDelete = false;
    open();
    await waitFor(() => expect(h.rows).toHaveLength(0));
    expect(screen.getByTestId("names")).toHaveTextContent("empty");
  });

  it("joins a cart filled on another phone meanwhile", async () => {
    localStorage.setItem(KEY, JSON.stringify([cbc(minutesAgo(60))]));
    localStorage.setItem(`${KEY}:unsaved`, JSON.stringify({ id: "1", before: [] }));
    h.rows = [row("Lipid Profile", minutesAgo(2))];
    open();
    await waitFor(() => expect(h.rows.map((r) => r.test_name)).toEqual(["Lipid Profile", "CBC"]));
    expect(screen.getByTestId("names")).toHaveTextContent("Lipid Profile, CBC");
  });

  it("wipes nothing when the cart couldn't be read first: the next change reads it and joins it", async () => {
    h.rows = [row("CBC", minutesAgo(5)), row("Thyroid", minutesAgo(4))];
    h.failRead = true;
    open();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("empty"));
    h.failRead = false;
    await act(async () => { cart.addToCart({ id: "lipid", name: "Lipid Profile", price: 500 }); });
    await waitFor(() => expect(h.rows.map((r) => r.test_name)).toEqual(["CBC", "Thyroid", "Lipid Profile"]));
    expect(screen.getByTestId("names")).toHaveTextContent("CBC, Thyroid, Lipid Profile");
  });

  it("wipes nothing when the app was closed before the first answer", async () => {
    h.rows = [row("CBC", minutesAgo(5))];
    localStorage.setItem(KEY, JSON.stringify([{ ...cbc(minutesAgo(600)), id: "old", name: "Booked elsewhere" }]));
    h.holdCart = new Promise(() => {});
    const first = open();
    await act(async () => { cart.addToCart({ id: "lipid", name: "Lipid Profile", price: 500 }); });
    first.unmount();

    h.holdCart = null;
    open();
    await waitFor(() => expect(h.rows.map((r) => r.test_name)).toEqual(["CBC", "Lipid Profile"]));
  });

  it("keeps every test when the old rows went but the phone never heard back", async () => {
    h.rows = [row("CBC", minutesAgo(5))];
    const first = open();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("CBC"));
    h.loseDeleteReply = true;
    await act(async () => { cart.addToCart({ id: "lipid", name: "Lipid Profile", price: 500 }); });
    await act(async () => { cart.addToCart({ id: "tsh", name: "TSH", price: 200 }); });
    expect(h.rows).toHaveLength(0);
    first.unmount();

    h.loseDeleteReply = false;
    open();
    await waitFor(() => expect(h.rows.map((r) => r.test_name)).toEqual(["CBC", "Lipid Profile", "TSH"]));
  });

  it("keeps every test when the old rows went but the new ones couldn't be written", async () => {
    h.rows = [row("CBC", minutesAgo(5))];
    const first = open();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("CBC"));
    h.failInsert = true;
    await act(async () => { cart.addToCart({ id: "lipid", name: "Lipid Profile", price: 500 }); });
    expect(h.rows).toHaveLength(0);
    first.unmount();

    h.failInsert = false;
    open();
    await waitFor(() => expect(h.rows.map((r) => r.test_name)).toEqual(["CBC", "Lipid Profile"]));
  });
});

describe("a change made while the account's cart is on its way", () => {
  const LAB = "11111111-1111-4111-8111-111111111111";
  const held = () => {
    let letGo = () => {};
    const gate = new Promise<void>((resolve) => { letGo = resolve; });
    return { gate, letGo: () => act(async () => letGo()) };
  };
  beforeEach(() => {
    localStorage.clear();
    h.rows = [];
    h.failDelete = h.loseDeleteReply = h.failInsert = h.failRead = false;
    h.reads = 0;
    h.signedIn = true;
    h.holdCart = h.holdLabs = h.labs = null;
  });

  it("adds a test to the account's cart and wipes nothing", async () => {
    h.rows = [row("CBC", minutesAgo(5)), row("Thyroid", minutesAgo(4))];
    const cartRead = held();
    h.holdCart = cartRead.gate;
    open();
    await act(async () => { cart.addToCart({ id: "lipid", name: "Lipid Profile", price: 500 }); });
    await cartRead.letGo();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("CBC, Thyroid, Lipid Profile"));
    await waitFor(() => expect(h.rows.map((r) => r.test_name)).toEqual(["CBC", "Thyroid", "Lipid Profile"]));
    await waitFor(() => expect(localStorage.getItem(`${KEY}:unsaved`)).toBeNull());
  });

  it("takes out only the test that was removed", async () => {
    localStorage.setItem(KEY, JSON.stringify([cbc(minutesAgo(5)), { ...cbc(minutesAgo(5)), id: "Thyroid", name: "Thyroid" }]));
    h.rows = [row("CBC", minutesAgo(5)), row("Thyroid", minutesAgo(4))];
    const cartRead = held();
    h.holdCart = cartRead.gate;
    open();
    await act(async () => { cart.removeFromCart("Thyroid"); });
    await cartRead.letGo();
    await waitFor(() => expect(h.rows.map((r) => r.test_name)).toEqual(["CBC"]));
    expect(screen.getByTestId("names")).toHaveTextContent(/^CBC$/);
  });

  it("isn't undone by the check on coming back to the app", async () => {
    h.rows = [{ ...row("CBC", minutesAgo(5)), lab_id: LAB }];
    h.labs = [{ id: LAB, is_active: true }];
    open();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("CBC"));

    const labCheck = held();
    h.holdLabs = labCheck.gate;
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3 * 60_000);
    await backToTheApp();
    expect(h.reads).toBe(2);
    await act(async () => { cart.clearCart(); }); // just booked
    await labCheck.letGo();
    clock.mockRestore();
    expect(screen.getByTestId("names")).toHaveTextContent("empty");
    expect(h.rows).toHaveLength(0);
  });
});

describe("a sign-in that couldn't be renewed", () => {
  beforeEach(() => {
    localStorage.clear();
    h.rows = [];
    h.failDelete = h.loseDeleteReply = h.failInsert = h.failRead = false;
    h.reads = 0;
    h.signedIn = true;
    h.holdCart = h.holdLabs = h.labs = null;
  });

  it("doesn't empty the cart, and a change made then is saved later", async () => {
    h.rows = [row("CBC", minutesAgo(5))];
    const first = open();
    await waitFor(() => expect(screen.getByTestId("names")).toHaveTextContent("CBC"));

    h.signedIn = false;
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3 * 60_000);
    await backToTheApp();
    clock.mockRestore();
    expect(screen.getByTestId("names")).toHaveTextContent("CBC");

    await act(async () => { cart.addToCart({ id: "lipid", name: "Lipid Profile", price: 500 }); });
    expect(h.rows).toHaveLength(1);
    expect(localStorage.getItem(`${KEY}:unsaved`)).not.toBeNull();
    first.unmount();

    h.signedIn = true;
    open();
    await waitFor(() => expect(h.rows.map((r) => r.test_name)).toEqual(["CBC", "Lipid Profile"]));
  });
});

describe("mergeCartChanges", () => {
  type Item = { id: string; lab: string; member?: string };
  const same = (a: Item, b: Item) => a.id === b.id;
  const sameLab = (a: Item, b: Item) => a.lab === b.lab;

  it("leaves out an added test of another lab instead of mixing two labs", () => {
    const account = [{ id: "cbc", lab: "A" }];
    expect(mergeCartChanges({ before: [], now: [{ id: "tsh", lab: "B" }], account }, same, sameLab)).toEqual({ items: account, leftOut: [{ id: "tsh", lab: "B" }] });
  });

  it("drops a test booked on another phone, though this phone still showed it", () => {
    const cbcA = { id: "cbc", lab: "A" };
    const tsh = { id: "tsh", lab: "A" };
    expect(mergeCartChanges({ before: [cbcA], now: [cbcA, tsh], account: [] }, same, sameLab).items).toEqual([tsh]);
  });

  it("doesn't swap a test for the same one from another lab while the rest stays", () => {
    const account = [{ id: "cbc", lab: "A" }, { id: "tsh", lab: "A" }];
    const other = { id: "cbc", lab: "B" };
    expect(mergeCartChanges({ before: [], now: [other], account }, same, sameLab)).toEqual({ items: account, leftOut: [other] });
    // The whole cart moved to another lab is one change, and stays one.
    const moved = [other, { id: "tsh", lab: "B" }];
    expect(mergeCartChanges({ before: account, now: moved, account }, same, sameLab)).toEqual({ items: moved, leftOut: [] });
  });

  it("keeps a detail changed on a test that is in both", () => {
    const now = [{ id: "cbc", lab: "A", member: "ma" }];
    expect(mergeCartChanges({ before: [{ id: "cbc", lab: "A" }], now, account: [{ id: "cbc", lab: "A" }] }, same, sameLab).items).toEqual(now);
  });
});
