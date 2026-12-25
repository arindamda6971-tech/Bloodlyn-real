import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { render } from "@/test-utils";

// Checkout's bill: Place Order waits for the lab's own fees, but never for a platform fee
// that can't be read (the server charges the real one either way).

const LAB = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const h = vi.hoisted(() => ({
  lab: (): Promise<unknown> => Promise.resolve({ data: null, error: null }),
  platformFee: (): Promise<unknown> => Promise.resolve({ data: null, error: null }),
}));

vi.mock("@/contexts/CartContext", () => ({ useCart: () => ({ items: [], subtotal: 0 }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "user-1" }, supabaseUserId: "user-1" }) }));
vi.mock("@/hooks/useUserPincode", async (original) => ({
  ...(await original<typeof import("@/hooks/useUserPincode")>()),
  useUserPincode: () => ({ pincode: "721424" }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      let columns = "";
      const q: Record<string, unknown> = {
        select: (c: string) => { columns = c; return q; },
        eq: () => q,
        maybeSingle: () => (columns.includes("delivery_fee_rules") ? h.lab() : Promise.resolve({ data: null, error: null })),
      };
      return q;
    },
    functions: { invoke: () => h.platformFee() },
  },
}));

import PaymentScreen from "@/pages/PaymentScreen";

const labRow = (over = {}) => ({ data: { delivery_fee_rules: [{ min_mrp: 0, max_mrp: null, fee: 50 }], ...over }, error: null });
const item = { id: "t1", name: "CBC", price: 200, quantity: 1, labId: LAB, labName: "Apex Lab" };

const open = (over: Record<string, unknown> = {}) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: "/payment", state: { cartItems: [item], subtotal: 200, selectedLabId: LAB, selectedLabName: "Apex Lab", ...over } }]}>
      <Routes><Route path="/payment" element={<PaymentScreen />} /></Routes>
    </MemoryRouter>,
  );
const placeOrder = () => screen.getByRole("button", { name: /Place Order/ });

describe("the fees at checkout", () => {
  beforeEach(() => {
    h.lab = () => Promise.resolve(labRow());
    h.platformFee = () => Promise.resolve({ data: { data: { lab_test_platform_fee_flat: 30 } }, error: null });
  });

  it("shows no fee and no Free while they load, and lets the patient book once they are known", async () => {
    let answer: (v: unknown) => void = () => {};
    h.lab = () => new Promise((done) => { answer = done; });
    open();
    expect(screen.getByText("Home Collection").nextSibling).toHaveTextContent("…");
    expect(screen.queryByText("FREE")).toBeNull();
    expect(placeOrder()).toBeDisabled();

    answer(labRow());
    await waitFor(() => expect(placeOrder()).toBeEnabled());
    expect(screen.getByText("Home Collection").nextSibling).toHaveTextContent("₹ 50.00");
    expect(screen.getByText("Platform fee").nextSibling).toHaveTextContent("₹ 30.00");
    expect(screen.getByText("Payable Amount").nextSibling).toHaveTextContent("₹ 280.00");
  });

  it("says FREE only when the lab really has no fee", async () => {
    h.lab = () => Promise.resolve(labRow({ delivery_fee_rules: null }));
    open();
    expect(await screen.findByText("FREE")).toBeInTheDocument();
  });

  it("asks to try again when the lab's fees couldn't be read", async () => {
    h.lab = () => Promise.resolve({ data: null, error: { message: "Failed to fetch" } });
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the fees.");
    expect(placeOrder()).toBeDisabled();
    expect(screen.queryByText("FREE")).toBeNull();

    h.lab = () => Promise.resolve(labRow());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(placeOrder()).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("still books when the platform fee can't be read, without a made-up ₹0", async () => {
    h.platformFee = () => Promise.resolve({ data: null, error: new Error("down") });
    open();
    await waitFor(() => expect(placeOrder()).toBeEnabled(), { timeout: 5000 });
    expect(screen.getByText("Platform fee").nextSibling).toHaveTextContent("—");
    expect(screen.getByText("Payable Amount").nextSibling).toHaveTextContent("₹250 + fees");
  });

  it("doesn't wait for a lab when the order has none", async () => {
    h.lab = () => new Promise(() => {});
    open({ cartItems: [{ ...item, id: "physio-1", labId: "physio-service" }], selectedLabId: undefined });
    await waitFor(() => expect(placeOrder()).toBeEnabled());
    expect(screen.queryByText("Home Collection")).toBeNull();
    expect(screen.getByText("Payable Amount").nextSibling).toHaveTextContent("₹ 230.00");
  });
});
