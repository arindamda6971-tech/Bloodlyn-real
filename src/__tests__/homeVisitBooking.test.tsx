import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { render } from "@/test-utils";

// Booking a home BP check or ECG. A patient without a usable address used to get a made-up
// one ("Home BP Visit Location…, City, State"), and after midnight the day before was booked.

const LAB = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const h = vi.hoisted(() => ({
  addresses: [] as Array<Record<string, unknown>>,
  addressError: null as unknown,
  saved: [] as Array<{ table: string; row: Record<string, unknown> }>,
  earlier: [] as Array<Record<string, unknown>>,
  orders: [] as Array<Record<string, unknown>>,
  orderAnswer: {} as Record<string, unknown>,
}));

const user = { id: "user-1" };
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user, supabaseUserId: "user-1", loading: false }) }));
vi.mock("@/hooks/useAfterTransition", () => ({ useAfterTransition: () => true }));
vi.mock("@/hooks/useLabClosedOnDay", () => ({ useLabClosedOnDay: () => ({ isClosed: false }) }));
vi.mock("@/hooks/useFamilyMembers", () => ({ useFamilyMembers: () => ({ members: [], addMember: vi.fn() }) }));
vi.mock("@/components/AddFamilyMemberDialog", () => ({ default: () => null }));
vi.mock("@/hooks/useLabSlots", () => ({ useLabSlots: () => ({ data: undefined, isLoading: false, isError: false }) }));
vi.mock("@/components/booking/CollectionSlotPicker", () => ({
  default: (p: { dates: Array<{ fullDate: string }>; onSelectSlot: (s: string) => void }) => (
    <button onClick={() => p.onSelectSlot("Morning (6 AM - 8 AM)")}>pick a time on {p.dates[0].fullDate}</button>
  ),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const profile = { full_name: "Asha Roy", phone: "+91 90000 00000", gender: "female", date_of_birth: "1990-01-01" };
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        or: () => q,
        order: () => q,
        insert: (row: Record<string, unknown>) => {
          h.saved.push({ table, row });
          if (table === "addresses") h.addresses = [...h.addresses, { id: "new-address", ...row }];
          return Promise.resolve({ data: null, error: null });
        },
        maybeSingle: () => Promise.resolve({ data: table === "profiles" ? profile : null, error: null }),
        then: (done: (v: unknown) => unknown) =>
          Promise.resolve(table === "addresses"
            ? { data: h.addressError ? null : h.addresses, error: h.addressError }
            : { data: table === "orders" ? h.earlier : [], error: null }).then(done),
      };
      return q;
    },
    channel: () => { const c = { on: () => c, subscribe: () => c }; return c; },
    removeChannel: () => {},
    functions: {
      invoke: (name: string, options: { body: Record<string, unknown> }) => {
        if (name !== "create-order") return Promise.resolve({ data: { data: { lab_test_platform_fee_flat: 30 } }, error: null });
        h.orders.push(options.body);
        return Promise.resolve({ data: h.orderAnswer, error: null });
      },
    },
  },
}));

import BPCheckScreen from "@/pages/BPCheckScreen";
import ECGTestScreen from "@/pages/ECGTestScreen";
import SavedAddressesScreen from "@/pages/SavedAddressesScreen";
import { addressToVisit, toVisitAddresses } from "@/lib/visit-address";
import { chargedForVisit } from "@/lib/home-services";

const good = { id: "home", user_id: "user-1", type: "Home", address_line1: "12 Park Street", address_line2: "Near the temple", city: "Kolkata", state: "West Bengal", pincode: "700001" };

let success: Record<string, unknown> | null = null;
const Success = () => { success = useLocation().state; return <p>booked</p>; };
const lab = { id: LAB, name: "Apex Lab", vendor_id: null, home_bp_price: 120, home_ecg_price: 450 };
const open = (path: string, state: Record<string, unknown> = {}) =>
  render(
    <MemoryRouter initialEntries={["/before", { pathname: path, state }]} initialIndex={1}>
      <Routes>
        <Route path="/bp-check" element={<BPCheckScreen />} />
        <Route path="/ecg-test" element={<ECGTestScreen />} />
        <Route path="/saved-addresses" element={<SavedAddressesScreen />} />
        <Route path="/order-success" element={<Success />} />
        <Route path="*" element={<p>another screen</p>} />
      </Routes>
    </MemoryRouter>,
  );
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("bloodlyn_service_pincode_user-1", "700001");
  Object.assign(h, { addresses: [good], addressError: null, saved: [], earlier: [], orders: [], orderAnswer: { orderId: "order-1" } });
  success = null;
});
afterEach(() => { vi.useRealTimers(); });

describe.each([["/bp-check", "BP"], ["/ecg-test", "ECG"]])("%s", (path, kind) => {
  it("goes straight on with a findable address at the patient's own PIN", async () => {
    open(path);
    await click("Proceed to Booking");
    expect(await screen.findByText("Pick a lab")).toBeInTheDocument();
  });

  it("asks instead of inventing an address, and goes on after the patient saves one", async () => {
    h.addresses = [];
    open(path, { preselectedLab: lab });
    await click("Proceed to Booking");
    expect(await screen.findByText("No saved addresses")).toBeInTheDocument();
    expect(screen.queryByText(/pincode manually/i)).toBeNull();

    await click("Add New Address");
    // The form itself reads ?add=1 from the browser's address, which this test doesn't have.
    await click("Add Address");
    const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fill(/House/, "12 Park Street");
    fill(/Landmark/, "Near the temple");
    fill(/City/, "Kolkata");
    fill(/State/, "West Bengal");
    fill(/Pincode/, "700001");
    await click("Save Address");

    // Back in the same booking, at the lab it was opened from, without the welcome page.
    expect(await screen.findByText(/pick a time on/)).toBeInTheDocument();
    expect(h.saved.map((s) => s.row.city)).toEqual(["Kolkata"]);
  });

  it("sends an address a collector couldn't find back to its form", async () => {
    h.addresses = [{ ...good, address_line2: null }];
    open(path);
    await click("Proceed to Booking");
    await click(/Add a landmark near your home/);
    expect(await screen.findByText("Edit Address")).toBeInTheDocument();
    expect(screen.getByLabelText(/House/)).toHaveValue("12 Park Street");
  });

  it("doesn't use an address at another PIN without asking", async () => {
    h.addresses = [{ ...good, pincode: "711101" }];
    open(path, { preselectedLab: lab });
    await click("Proceed to Booking");
    await click(/12 Park Street/);
    // Chosen by the patient: now the labs that come to that PIN, not the one checked for the other PIN.
    expect(await screen.findByText("Pick a lab")).toBeInTheDocument();
    expect(screen.getByText("711101")).toBeInTheDocument();
  });

  it("says when the addresses couldn't be read", async () => {
    h.addressError = { message: "Failed to fetch" };
    open(path);
    await click("Proceed to Booking");
    expect(await screen.findByText("Couldn't load your addresses")).toBeInTheDocument();
    h.addressError = null;
    await click("Try again");
    expect(await screen.findByText("Pick a lab")).toBeInTheDocument();
  });

  it("books India's date just after midnight, and shows what the server charged", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T20:00:00Z")); // 1:30 in the morning of the 25th in India
    h.orderAnswer = { orderId: "order-1", orderNumber: "BL-1", total: 165, platformFee: 35, collectionFee: 0 };
    open(path, { preselectedLab: lab });
    await click("Proceed to Booking");
    await click("pick a time on 2026-12-25");
    await click("Continue to Patient Details");
    await click("Proceed to Check Out");
    await click(kind === "BP" ? /Place Order • ₹150/ : /Place Order • ₹480/);

    expect(await screen.findByText("booked")).toBeInTheDocument();
    expect(h.orders).toHaveLength(1);
    expect(h.orders[0]).toMatchObject({ addressId: "home", scheduledDate: "2026-12-25" });
    expect(success).toMatchObject({ addressId: "home", scheduledDate: "2026-12-25", subtotal: 130, platformFee: 35, collectionFee: 0, total: 165 });
    expect(h.saved).toEqual([]);
  });

  it("asks before booking the same check twice, and books when the patient says so", async () => {
    h.earlier = [{
      status: "confirmed",
      test_name: kind === "BP" ? "Home BP Check — Another Lab" : "12-Lead ECG Test — Another Lab",
      scheduled_time_slot: "Morning (6 AM - 8 AM)",
      special_instructions: "Patient: Asha Roy (Age: 36, Gender: Female, Phone: 9000000000)",
    }];
    open(path, { preselectedLab: lab });
    await click("Proceed to Booking");
    await click(/pick a time on/);
    await click("Continue to Patient Details");
    await click("Proceed to Check Out");
    await click(/Place Order/);
    expect(await screen.findByText(`You already booked ${kind === "BP" ? "Home BP Check" : "ECG"} for this time.`)).toBeInTheDocument();
    await click("No");
    await waitFor(() => expect(screen.queryByText("Book again?")).toBeNull());
    expect(h.orders).toEqual([]);

    await click(/Place Order/);
    await click("Book again");
    expect(await screen.findByText("booked")).toBeInTheDocument();
    expect(h.orders).toHaveLength(1);
  });
});

describe("which address a home visit uses", () => {
  const rows = [
    { ...good, id: "no-landmark", address_line2: "" },
    { ...good, id: "other-pin", pincode: "711101" },
    good,
    { ...good, id: "old-stand-in", address_line1: "PIN 700001" },
  ];
  it("is a findable one at the patient's PIN", () => {
    expect(addressToVisit(toVisitAddresses(rows), "700001")?.id).toBe("home");
    expect(addressToVisit(toVisitAddresses(rows), "560001")).toBeNull();
    expect(addressToVisit(toVisitAddresses(rows.slice(0, 1)), "700001")).toBeNull();
  });
  it("is the first findable one when no PIN is set", () => {
    expect(addressToVisit(toVisitAddresses(rows), null)?.id).toBe("other-pin");
  });
  it("leaves out what Saved Addresses hides", () => {
    expect(toVisitAddresses(rows).map((a) => a.id)).not.toContain("old-stand-in");
  });
});

describe("what a home visit cost", () => {
  it("is what the server says, else what the page showed", () => {
    const shown = { price: 120, platformFee: 30 };
    expect(chargedForVisit({ total: 165, platformFee: 35, collectionFee: 0 }, shown)).toEqual({ subtotal: 130, collectionFee: 0, platformFee: 35, total: 165 });
    expect(chargedForVisit({}, shown)).toEqual({ subtotal: 120, collectionFee: 0, platformFee: 30, total: 150 });
    expect(chargedForVisit({ total: 170 }, shown)).toEqual({ subtotal: 120, collectionFee: 0, platformFee: 30, total: 170 });
  });
});
