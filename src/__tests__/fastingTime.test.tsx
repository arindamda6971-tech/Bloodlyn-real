import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { render } from "@/test-utils";
import { FIXED_COLLECTION_SLOTS } from "@/lib/lab-slots";

// A test that needs an empty stomach, booked for an afternoon visit: the patient is told
// and asked once more. The lab's own setting decides, not the test's name.

const LAB = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const h = vi.hoisted(() => ({ items: [] as Array<Record<string, unknown>> }));
vi.mock("@/contexts/CartContext", () => ({
  useCart: () => ({ items: h.items, subtotal: 210, currentLabId: LAB, currentLabName: "Oly Labs", updateLabForItems: vi.fn() }),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ supabaseUserId: "user-1" }) }));
vi.mock("@/hooks/useUserPincode", () => ({ useUserPincode: () => ({ pincode: null }), labServesPincode: () => true, labReachesPoint: () => true }));
vi.mock("@/hooks/useLiveTestRules", () => ({ useLiveTestRules: () => ({ prescriptionTests: [] }) }));
vi.mock("@/hooks/useLabSlots", () => ({
  useLabSlots: () => ({
    data: { byDay: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, { is_open: true, slots: [], slotCapacities: {} }])), availabilityByDate: {} },
    isLoading: false,
  }),
}));

import LabSelectionScreen from "@/pages/LabSelectionScreen";

const morning = FIXED_COLLECTION_SLOTS.find((s) => s.startMinutes === 8 * 60)!;
const afternoon = FIXED_COLLECTION_SLOTS.find((s) => s.startMinutes >= 14 * 60)!;

const Payment = () => <p>Paying for {(useLocation().state as { scheduledTimeSlot: string }).scheduledTimeSlot}</p>;
const book = (time: string) => {
  render(
    <MemoryRouter initialEntries={["/lab-selection"]}>
      <Routes>
        <Route path="/lab-selection" element={<LabSelectionScreen />} />
        <Route path="/payment" element={<Payment />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Tomorrow/ }));
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${time}`) }));
};
const confirm = () => fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
const item = (name: string, fastingRequired?: boolean) => ({ id: name, name, price: 210, quantity: 1, labId: LAB, labName: "Oly Labs", vendorId: "v1", fastingRequired });

describe("a fasting test and the visit time", () => {
  beforeEach(() => {
    h.items = [item("HAEMOGRAM", true), item("Random Sugar", false)];
  });

  it("warns on an afternoon time and asks before going on", async () => {
    book(afternoon.time);
    expect(screen.getByRole("alert")).toHaveTextContent("HAEMOGRAM needs an empty stomach.");
    confirm();
    const ask = await screen.findByRole("alertdialog");
    expect(ask).toHaveTextContent(`Your visit is ${afternoon.time}`);
    expect(screen.queryByText(/Paying for/)).toBeNull();

    // Back to the times, with none picked.
    fireEvent.click(within(ask).getByRole("button", { name: "Pick a morning time" }));
    expect(screen.queryByText(/Paying for/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${morning.time}`) }));
    expect(screen.queryByRole("alert")).toBeNull();
    confirm();
    expect(await screen.findByText(`Paying for ${morning.display}`)).toBeInTheDocument();
  });

  it("lets someone who can fast until then keep the time", async () => {
    book(afternoon.time);
    confirm();
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /keep this time/ }));
    expect(await screen.findByText(`Paying for ${afternoon.display}`)).toBeInTheDocument();
  });

  it("says nothing when no test needs fasting", async () => {
    h.items = [item("Lipid Profile (Non-Fasting)", false), item("Blood Sugar Random", false)];
    book(afternoon.time);
    expect(screen.queryByRole("alert")).toBeNull();
    confirm();
    expect(await screen.findByText(`Paying for ${afternoon.display}`)).toBeInTheDocument();
  });
});
