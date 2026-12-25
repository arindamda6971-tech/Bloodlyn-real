import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { render } from "@/test-utils";
import { MemoryRouter, Routes, Route } from "react-router-dom";

// A lab can close (switched off in Admin) while its tests sit in the cart. The cart then
// keeps the patient from checking out and points them to another lab.

const LAB = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const h = vi.hoisted(() => ({ closed: true, feeRules: [{ min_mrp: 0, max_mrp: null, fee: 40 }] as unknown }));

vi.mock("@/hooks/useLabOpen", () => ({ useLabOpen: () => ({ isClosed: h.closed, labName: "Apex Analytics Lab", feeRules: h.feeRules, feesLoading: false }) }));
vi.mock("@/hooks/usePlatformFee", () => ({ usePlatformFee: () => ({ fee: 30, isLoading: false }) }));
vi.mock("@/contexts/CartContext", () => ({
  useCart: () => ({
    items: [{ id: "test-1", name: "Complete Blood Count", price: 210, quantity: 1, labId: LAB, labName: "Apex Analytics Lab" }],
    refreshItemRules: () => {},
    subtotal: 210,
    currentLabId: LAB,
    currentLabName: "Apex Analytics Lab",
    isLoading: false,
    addToCart: vi.fn(),
    removeFromCart: vi.fn(),
    updateFamilyMember: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ supabaseUserId: "user-1" }) }));
vi.mock("@/integrations/supabase/client", () => {
  const chainable: Record<string, unknown> = {
    select: () => chainable,
    eq: () => chainable,
    in: () => chainable,
    order: () => chainable,
    maybeSingle: async () => ({ data: { full_name: "John", date_of_birth: "1990-01-01", gender: "Male", phone: "9876543210" }, error: null }),
    then: async (cb: (v: unknown) => unknown) => cb({ data: [], error: null }),
  };
  return {
    supabase: {
      from: () => chainable,
      channel: () => ({ on: () => ({ subscribe: () => ({ unsubscribe: vi.fn() }) }) }),
      removeChannel: vi.fn(),
    },
  };
});

import CartScreen from "@/pages/CartScreen";

const openCart = () =>
  render(
    <MemoryRouter initialEntries={["/cart"]}>
      <Routes>
        <Route path="/cart" element={<CartScreen />} />
        <Route path="/change-lab" element={<p>Choose another lab screen</p>} />
        <Route path="/lab-selection" element={<p>Lab selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe("the cart's lab is closed", () => {
  beforeEach(() => {
    h.closed = true;
  });

  it("says so on the cart, and Checkout explains instead of going on", async () => {
    openCart();
    expect(await screen.findByText("Apex Analytics Lab isn't taking bookings")).toBeInTheDocument();
    expect(screen.getByText("Closed")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Checkout/i }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Please choose another lab to continue.");
    expect(screen.queryByText("Lab selection")).not.toBeInTheDocument();

    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: /Choose another lab/ }));
    expect(await screen.findByText("Choose another lab screen")).toBeInTheDocument();
  });

  it("doesn't get in the way when the lab is open", async () => {
    h.closed = false;
    openCart();
    fireEvent.click(await screen.findByRole("button", { name: /Checkout/i }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Apex Analytics Lab isn't taking bookings")).not.toBeInTheDocument();
  });

  it("shows what will be paid from the start: tests, home visit and platform fee", async () => {
    h.closed = false;
    openCart();
    const bill = within(await screen.findByRole("region", { name: "Bill" }));
    expect(bill.getByText("Home visit").nextSibling).toHaveTextContent("₹40");
    expect(bill.getByText("Platform fee").nextSibling).toHaveTextContent("₹30");
    // The bill's total and the checkout bar's.
    expect(screen.getAllByText("₹280")).toHaveLength(2);
  });

  it("opens the lab picker from the notice on the cart", async () => {
    openCart();
    fireEvent.click(await screen.findByRole("button", { name: /Choose another lab/ }));
    expect(await screen.findByText("Choose another lab screen")).toBeInTheDocument();
  });
});
