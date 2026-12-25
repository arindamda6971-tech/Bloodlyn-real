import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { render } from "@/test-utils";

// "You already booked CBC for this time. Book again?" asks before a second booking of the
// same test, for the same person, day and time. It never stops one.

const LAB = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const h = vi.hoisted(() => ({
  orders: (): Promise<unknown> => Promise.resolve({ data: [], error: null }),
  asked: [] as Array<[string, unknown]>,
}));

const user = { id: "user-1" };
vi.mock("@/contexts/CartContext", () => ({ useCart: () => ({ items: [], subtotal: 0 }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user, supabaseUserId: "user-1" }) }));
vi.mock("@/hooks/useUserPincode", async (original) => ({
  ...(await original<typeof import("@/hooks/useUserPincode")>()),
  useUserPincode: () => ({ pincode: "721424" }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const lab = { id: "lab", is_active: true, pincode: "721424", service_pincodes: [], delivery_fee_rules: null };
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (column: string, value: unknown) => { if (table === "orders") h.asked.push([column, value]); return q; },
        maybeSingle: () => Promise.resolve({ data: table === "diagnostic_centers" ? lab : null, error: null }),
        then: (done: (v: unknown) => unknown, failed: (e: unknown) => unknown) => h.orders().then(done, failed),
      };
      return q;
    },
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "t", expires_at: Date.now() / 1000 + 3600 } } }) },
    functions: { invoke: () => Promise.resolve({ data: { data: { lab_test_platform_fee_flat: 30 } }, error: null }) },
  },
}));

import PaymentScreen from "@/pages/PaymentScreen";
import { alreadyBooked } from "@/lib/repeat-booking";

const order = (over = {}) => ({
  status: "confirmed",
  test_name: "CBC | Lipid Profile",
  scheduled_time_slot: "Morning (6 AM - 8 AM)",
  special_instructions: "Patient: Asha Roy (Age: 36, Gender: Female, Phone: 9000000000)",
  ...over,
});

describe("a test already booked for the same person and time", () => {
  const booking = { timeSlot: "Morning (6 AM - 8 AM)", patientName: "asha  roy", tests: ["cbc", "TSH"] };
  const found = (over = {}, wanted = {}) => alreadyBooked([order(over)], { ...booking, ...wanted });

  it("is found whatever the capitals and spaces", () => {
    expect(found()).toEqual(["cbc"]);
  });

  it("is not one at another time, for someone else, cancelled, or with other tests", () => {
    expect(found({ scheduled_time_slot: "Evening (4 PM - 6 PM)" })).toEqual([]);
    expect(found({ special_instructions: "Patient: Ravi Roy (Age: 60)" })).toEqual([]);
    expect(found({ special_instructions: null })).toEqual([]);
    expect(found({ status: "cancelled" })).toEqual([]);
    expect(found({ test_name: "HbA1c" })).toEqual([]);
    expect(found({ test_name: null })).toEqual([]);
  });

  it("knows a test whose own name holds a comma, and a name with brackets", () => {
    expect(found({ test_name: "Aldosterone, 24-Hour Urine" }, { tests: ["Aldosterone, 24-Hour Urine"] })).toHaveLength(1);
    expect(found({ special_instructions: "Patient: Asha (Mother) (Age: 60)" }, { patientName: "Asha (Mother)" })).toEqual(["cbc"]);
  });

  it("knows a home BP check or ECG from any lab, or added at checkout", () => {
    expect(found({ test_name: "Home BP Check — Apex Lab" }, { tests: ["CBC", "Home BP Check (Add-on)"] })).toEqual(["Home BP Check"]);
    expect(found({ test_name: "CBC | Home ECG Check (Add-on)" }, { tests: ["12-Lead ECG Test — Other Lab"] })).toEqual(["ECG"]);
  });
});

describe("checkout asks first", () => {
  const Processing = () => <p>sent with key {String(useLocation().state?.idempotencyKey)}</p>;
  const cbc = { id: "t1", name: "CBC", price: 200, quantity: 1, labId: LAB, labName: "Apex Lab" };
  const open = (over: Record<string, unknown> = {}) =>
    render(
      <MemoryRouter initialEntries={[{
        pathname: "/payment", key: "entry-1",
        state: { cartItems: [cbc], subtotal: 200, selectedLabId: LAB, selectedLabName: "Apex Lab", scheduledDate: "2026-12-26", scheduledTimeSlot: "Morning (6 AM - 8 AM)", patientName: "Asha Roy", ...over },
      }]}>
        <Routes>
          <Route path="/payment" element={<PaymentScreen />} />
          <Route path="/payment-processing" element={<Processing />} />
        </Routes>
      </MemoryRouter>,
    );
  const placeOrder = async () => {
    const button = screen.getByRole("button", { name: /Place Order/ });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
  };

  beforeEach(() => {
    h.orders = () => Promise.resolve({ data: [order()], error: null });
    h.asked = [];
  });

  it("No books nothing; Book again goes on with the same key", async () => {
    open();
    await placeOrder();
    expect(await screen.findByText("You already booked CBC for this time.")).toBeInTheDocument();
    expect(h.asked).toEqual([["user_id", "user-1"], ["scheduled_date", "2026-12-26"]]);
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    await waitFor(() => expect(screen.queryByText("Book again?")).toBeNull());
    expect(screen.queryByText(/sent with key/)).toBeNull();

    await placeOrder();
    fireEvent.click(await screen.findByRole("button", { name: "Book again" }));
    const again = (await screen.findByText(/sent with key/)).textContent;

    // The key belongs to this visit to checkout, as before: the question doesn't make a new one.
    const { checkoutKeyFor } = await import("@/lib/checkout-key");
    expect(again).toBe(`sent with key ${checkoutKeyFor("entry-1")}`);
  });

  it("goes on when nothing like it is booked, and when the read fails", async () => {
    h.orders = () => Promise.resolve({ data: null, error: { message: "Failed to fetch" } });
    const first = open();
    await placeOrder();
    expect(await screen.findByText(/sent with key/)).toBeInTheDocument();
    first.unmount();

    h.orders = () => Promise.reject(new Error("offline"));
    open();
    await placeOrder();
    expect(await screen.findByText(/sent with key/)).toBeInTheDocument();
  });

  it("doesn't look at all for a doctor's consultation", async () => {
    open({ cartItems: [{ id: "doc-video-1", name: "Video call with Dr. Sen", price: 300, quantity: 1, labId: "doctor-service" }], selectedLabId: undefined });
    await placeOrder();
    expect(await screen.findByText(/sent with key/)).toBeInTheDocument();
    expect(h.asked).toEqual([]);
  });
});
