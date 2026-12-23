import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "@/test-utils";
import { MemoryRouter, Routes, Route } from "react-router-dom";

// "Choose another lab" from a cart whose lab closed: the labs near the patient that do
// every test, and one tap moves the cart there and goes back to it.

const h = vi.hoisted(() => ({
  replaceCart: vi.fn(),
  labs: [] as unknown[],
  products: [] as unknown[],
}));

vi.mock("@/contexts/CartContext", () => ({
  useCart: () => ({
    items: [{ id: "apex-hb", name: "Haemoglobin", price: 210, quantity: 1, labId: "apex", labName: "Apex Analytics Lab", vendorId: "v-apex", familyMemberId: "mum" }],
    currentLabId: "apex",
    currentLabName: "Apex Analytics Lab",
    subtotal: 210,
    replaceCart: h.replaceCart,
  }),
}));
vi.mock("@/hooks/useUserPincode", () => ({ useUserPincode: () => ({ pincode: "721424" }), labServesPincode: () => true, labReachesPoint: () => true }));
vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in"]) q[m] = () => q;
    q.order = async () => ({ data: h.labs, error: null });
    q.then = (resolve: (v: unknown) => void) => resolve({ data: table === "products" ? h.products : h.labs, error: null });
    return q;
  };
  return { supabase: { from } };
});

import ChangeLabScreen from "@/pages/ChangeLabScreen";

const open = () =>
  render(
    <MemoryRouter initialEntries={["/change-lab"]}>
      <Routes>
        <Route path="/change-lab" element={<ChangeLabScreen />} />
        <Route path="/cart" element={<p>Cart</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe("choosing another lab for the cart's tests", () => {
  beforeEach(() => {
    h.replaceCart.mockClear();
    h.labs = [
      { id: "apex", name: "Apex Analytics Lab", vendor_id: "v-apex", is_active: false },
      { id: "city", name: "City Diagnostics", vendor_id: "v-city", is_active: true, city: "Belda" },
      { id: "far", name: "No Haemoglobin Lab", vendor_id: "v-far", is_active: true },
    ];
    h.products = [
      { id: "city-hb", vendor_id: "v-city", name: "Haemoglobin", price: 180 },
      { id: "far-x", vendor_id: "v-far", name: "Lipid Profile", price: 400 },
    ];
  });

  it("shows only labs that do the test, with their price against the cart's", async () => {
    open();
    expect(await screen.findByText("City Diagnostics")).toBeInTheDocument();
    expect(screen.getByText("₹180")).toBeInTheDocument();
    expect(screen.getByText("₹30 less")).toBeInTheDocument();
    expect(screen.queryByText("No Haemoglobin Lab")).not.toBeInTheDocument();
    expect(screen.queryByText("Apex Analytics Lab", { selector: "h3" })).not.toBeInTheDocument();
  });

  it("moves the cart to the chosen lab's own test and goes back to the cart", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: /Move here/ }));
    await waitFor(() => expect(screen.getByText("Cart")).toBeInTheDocument());
    expect(h.replaceCart).toHaveBeenCalledWith([
      expect.objectContaining({ id: "city-hb", price: 180, labId: "city", labName: "City Diagnostics", vendorId: "v-city", familyMemberId: "mum" }),
    ]);
  });

  it("says so when no other lab near the patient does the test", async () => {
    h.products = [];
    open();
    expect(await screen.findByText("No other lab near you does all of these")).toBeInTheDocument();
  });
});
