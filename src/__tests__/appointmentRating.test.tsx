import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AppointmentDetailScreen from "@/pages/AppointmentDetailScreen";

const mocks = vi.hoisted(() => ({ order: {} as Record<string, unknown>, getUser: vi.fn(), update: vi.fn(), single: vi.fn(), eq: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@/hooks/useOrderDetails", () => ({ useOrderDetails: () => ({ data: { order: mocks.order }, isLoading: false, isError: false }) }));
vi.mock("@/hooks/useRealtimeOrders", () => ({ useRealtimeOrders: () => ({}) }));
vi.mock("@/hooks/useSEO", () => ({ useSEO: () => {} }));
vi.mock("@/components/layout/MobileLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/layout/ScreenHeader", () => ({ default: () => <h1>Appointment</h1> }));
vi.mock("@/components/doctors/DoctorAvatar", () => ({ DoctorAvatar: () => null }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getUser: mocks.getUser },
  from: () => ({ update: mocks.update }),
} }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.order = { id: "order-1", test_name: "Video Call with Dr Ar Das (Ar)", status: "completed", scheduled_date: "2026-11-16", created_at: "2026-11-16T00:00:00Z", total: 400, consult_rating: null };
  const chain = { eq: mocks.eq, select: () => chain, single: mocks.single };
  mocks.update.mockReturnValue(chain);
  mocks.eq.mockReturnValue(chain);
  mocks.getUser.mockResolvedValue({ data: { user: { id: "patient-1" } }, error: null });
  mocks.single.mockResolvedValue({ data: { id: "order-1", consult_rating: 4, consult_review: "Helpful" }, error: null });
});
afterEach(cleanup);

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["order", "order-1", "patient-1"], { order: mocks.order });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/appointment/order-1"]}><Routes><Route path="/appointment/:id" element={<AppointmentDetailScreen />} /></Routes></MemoryRouter></QueryClientProvider>);
  return client;
}
function submit() {
  fireEvent.click(screen.getByRole("button", { name: "4 stars" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: " Helpful " } });
  fireEvent.click(screen.getByRole("button", { name: "Submit rating" }));
}

describe("completed doctor consultation ratings", () => {
  it("saves the selected rating and comment to the patient's order and updates the cached result", async () => {
    const client = mount();
    submit();
    // No pop-up: the saved rating shows on the page through the order cache.
    await waitFor(() => expect(client.getQueryData<{ order: { consult_rating: number | null } }>(["order", "order-1", "patient-1"])?.order.consult_rating).toBe(4));
    expect(mocks.update).toHaveBeenCalledWith({ consult_rating: 4, consult_review: "Helpful", consult_rated_at: expect.any(String) });
    expect(mocks.eq).toHaveBeenCalledWith("id", "order-1");
    expect(mocks.eq).toHaveBeenCalledWith("user_id", "patient-1");
    expect(client.getQueryData<{ order: { consult_rating: number } }>(["order", "order-1", "patient-1"])?.order.consult_rating).toBe(4);
  });
  it("does not report success when no saved row comes back", async () => {
    mocks.single.mockResolvedValue({ data: null, error: null });
    const client = mount(); submit();
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(client.getQueryData<{ order: { consult_rating: number | null } }>(["order", "order-1", "patient-1"])?.order.consult_rating).not.toBe(4);
    expect(screen.getByRole("button", { name: "Submit rating" })).toBeEnabled();
  });
  it("allows retry after a network failure", async () => {
    mocks.single.mockRejectedValueOnce(new Error("Offline"));
    const client = mount(); submit();
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Submit rating" }));
    await waitFor(() => expect(client.getQueryData<{ order: { consult_rating: number | null } }>(["order", "order-1", "patient-1"])?.order.consult_rating).toBe(4));
  });
  it.each(["pending", "cancelled"])("does not offer a rating for a %s consultation", (status) => {
    mocks.order.status = status;
    mount();
    expect(screen.queryByRole("button", { name: "4 stars" })).not.toBeInTheDocument();
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("refuses saving after the session expires", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    mount(); submit();
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(mocks.update).not.toHaveBeenCalled();
  });
});