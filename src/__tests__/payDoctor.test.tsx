import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Paying a doctor online when booking: the only way to pay while Admin's switch is on.

const h = vi.hoisted(() => ({ invoke: vi.fn(), order: null as unknown, rules: { on: true, demo: true } as { on: boolean; demo: boolean } | undefined, fee: 20 }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: h.invoke } } }));
vi.mock("@/hooks/useConsultPay", async (original) => ({
  ...(await original<typeof import("@/hooks/useConsultPay")>()),
  useConsultPayRules: () => ({ data: h.rules, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/hooks/useMyReports", () => ({ useMyReports: () => ({ data: [] }) }));
vi.mock("@/hooks/usePlatformFee", () => ({ usePlatformFeeFlat: () => h.fee }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "patient-1" } }) }));
vi.mock("@/components/layout/MobileLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/useSelfPatient", () => ({ useSelfPatient: () => ({ name: "Ar", age: "30", gender: "Male", phone: "9000000000" }) }));
vi.mock("@/hooks/useFamilyMembers", async (original) => ({ ...(await original<typeof import("@/hooks/useFamilyMembers")>()), useFamilyMembers: () => ({ members: [], addMember: vi.fn() }) }));

import BookDoctorScreen, { type BookDoctorState } from "@/pages/BookDoctorScreen";
import { ConsultPaymentCard } from "@/components/doctors/ConsultPaymentCard";
import { REFUND_RULE, type ConsultPayment } from "../../supabase/functions/_shared/consultMoney";

const state: BookDoctorState = {
  doctor: { id: "3fdc95ff-7f47-4823-a115-c6abcf905041", name: "Dr Ar Das", specialty: "General Physician", experience: 5, rating: 0, reviews: 0, available: true, nextSlot: "", videoCallFee: 400, audioCallFee: 400, qualification: "MBBS" },
  type: "video",
  specialty: "ent",
};
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[{ pathname: "/book-doctor", state }]}>
        <Routes>
          <Route path="/book-doctor" element={<BookDoctorScreen />} />
          <Route path="/appointment/:id" element={<p>appointment page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
const orders = () => h.invoke.mock.calls.filter(([name]) => name === "create-order");
const refused = (status: number, body: object) => ({ data: null, error: { context: new Response(JSON.stringify(body), { status }) } });
const openSheet = async () => {
  fireEvent.click(await screen.findByRole("radio", { name: /Morning/ }));
  fireEvent.click(screen.getByRole("button", { name: "Pay ₹420 online" }));
  return screen.findByRole("dialog");
};

describe("booking a doctor and paying online", () => {
  beforeEach(() => {
    h.rules = { on: true, demo: true };
    h.order = { data: { orderId: "order-9", paid: 420, demoPayment: true }, error: null };
    h.invoke.mockReset();
    h.invoke.mockImplementation(async (name: string) =>
      name.startsWith("doctor-directory?")
        ? { data: { sessions: [{ label: "8:00 AM - 10:00 AM", starts: "8:00 AM", ends: "", capacity: 12, left: 5, open: true }] }, error: null }
        : h.order,
    );
    Object.values(toast).forEach((f) => f.mockReset());
  });

  it("shows the refund rule and takes nothing before the patient pays", async () => {
    show();
    expect(screen.getByText(REFUND_RULE)).toBeInTheDocument();
    expect(screen.queryByText(/pay only after/i)).toBeNull();
    const sheet = await openSheet();
    expect(within(sheet).getByText("Demo payment: no real money is taken.")).toBeInTheDocument();
    expect(within(sheet).getByText(REFUND_RULE)).toBeInTheDocument();
    expect(orders()).toHaveLength(0);
  });

  it("books with the exact amount agreed to", async () => {
    show();
    fireEvent.click(within(await openSheet()).getByRole("button", { name: /Pay ₹420/ }));
    await screen.findByText("appointment page");
    expect(orders()).toHaveLength(1);
    expect(orders()[0][1].body).toMatchObject({ paymentMethod: "online", payment: { amount: 420 }, total: 420 });
  });

  it("says the money came back when the session filled up meanwhile", async () => {
    h.order = refused(409, { error: "That session is full now. Please pick another. Your ₹420 has been returned.", code: "slot_taken", refunded: 420 });
    show();
    fireEvent.click(within(await openSheet()).getByRole("button", { name: /Pay ₹420/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Your ₹420 has been returned"), { duration: 10_000 }));
    expect(screen.queryByText("appointment page")).toBeNull();
  });

  it("asks again when the price changed, under the same attempt", async () => {
    h.order = refused(409, { error: "The total is now ₹430. Please check it and pay again. No money was taken.", code: "amount_changed", total: 430, platformFee: 30 });
    show();
    fireEvent.click(within(await openSheet()).getByRole("button", { name: /Pay ₹420/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("The total is now ₹430")));
  });

  it("promises no second charge when no answer came, and retries with the same key", async () => {
    h.order = { data: null, error: new Error("Failed to fetch") };
    show();
    fireEvent.click(within(await openSheet()).getByRole("button", { name: /Pay ₹420/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(String(toast.error.mock.calls[0][0])).toContain("You won't be charged twice");
    h.order = { data: { orderId: "order-9" }, error: null };
    await waitFor(() => expect(screen.getByRole("button", { name: "Pay ₹420 online", hidden: true })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Pay ₹420 online", hidden: true }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Pay ₹420/ }));
    await screen.findByText("appointment page");
    const keys = orders().map((c) => c[1].headers["Idempotency-Key"]);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("can't be booked until it is known how to pay", async () => {
    h.rules = undefined;
    show();
    fireEvent.click(await screen.findByRole("radio", { name: /Morning/ }));
    expect(screen.getByRole("button", { name: "Confirm booking" })).toBeDisabled();
  });
});

describe("the receipt", () => {
  const paid: ConsultPayment = { id: "p", fee: 400, platform_fee: 20, amount: 420, demo: true, state: "held", outcome: null, refund_amount: 0, settled_at: null, created_at: "2026-12-25T10:00:00Z" };
  it("shows what was paid, and the refund rule while the consultation is still to come", () => {
    render(<ConsultPaymentCard payment={paid} />);
    const card = screen.getByRole("region", { name: "Payment" });
    expect(card).toHaveTextContent("₹420");
    expect(card).toHaveTextContent("Demo");
    expect(card).toHaveTextContent(REFUND_RULE);
    expect(card).not.toHaveTextContent("Returned to you");
  });
  it("shows what came back, and why", () => {
    render(<ConsultPaymentCard payment={{ ...paid, state: "refunded", outcome: "early_cancel", refund_amount: 400 }} />);
    const card = screen.getByRole("region", { name: "Payment" });
    expect(card).toHaveTextContent("Returned to you₹400");
    expect(card).toHaveTextContent("The ₹20 platform fee isn't returned.");
  });
});
