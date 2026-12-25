import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { longWaitMinutes, sessionIsLate, waitedFor } from "@/lib/doctor-orders";

// A patient who has waited a long time today for the doctor's call is told so and can
// switch doctors in one step, instead of waiting on with no word.

const mocks = vi.hoisted(() => ({ order: {} as Record<string, unknown>, invoke: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@/hooks/useOrderDetails", () => ({ useOrderDetails: () => ({ data: { order: mocks.order }, isLoading: false, isError: false }) }));
vi.mock("@/hooks/useRealtimeOrders", () => ({ useRealtimeOrders: () => ({}) }));
vi.mock("@/hooks/useSEO", () => ({ useSEO: () => {} }));
vi.mock("@/components/layout/MobileLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/layout/ScreenHeader", () => ({ default: () => <h1>Appointment</h1> }));
vi.mock("@/components/doctors/DoctorAvatar", () => ({ DoctorAvatar: () => null }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke }, from: () => ({}) } }));

import AppointmentDetailScreen from "@/pages/AppointmentDetailScreen";

const NOW = new Date("2026-12-06T08:00:00Z"); // 1:30 pm in India
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const consult = (over: Record<string, unknown> = {}) => ({
  id: "order-1",
  test_name: "Video Call with Dr Ar Das (Ar)",
  status: "confirmed",
  scheduled_date: "2026-12-06",
  created_at: minutesAgo(95),
  call_status: null,
  meet_link: null,
  total: 400,
  ...over,
});

describe("how long the patient has waited", () => {
  it("counts once the wait is an hour or more, the doctor hasn't rung, and it's still today", () => {
    expect(longWaitMinutes(consult(), NOW)).toBe(95);
    expect(longWaitMinutes(consult({ created_at: minutesAgo(40) }), NOW)).toBeNull();
    expect(longWaitMinutes(consult({ call_status: "ringing" }), NOW)).toBeNull();
    expect(longWaitMinutes(consult({ meet_link: "https://meet.google.com/abc-defg-hij" }), NOW)).toBeNull();
    expect(longWaitMinutes(consult({ status: "cancelled" }), NOW)).toBeNull();
    expect(longWaitMinutes(consult({ status: "completed" }), NOW)).toBeNull();
    // Yesterday's booking is "missed", which the screen already explains.
    expect(longWaitMinutes(consult({ scheduled_date: "2026-12-05" }), NOW)).toBeNull();
  });

  it("counts from the likely time for a token booking, which has a time from the start", () => {
    const token = (over = {}) => consult({ consult_token: 4, consult_at: minutesAgo(75), ...over });
    expect(longWaitMinutes(token(), NOW)).toBeNull();
    expect(sessionIsLate(token(), NOW)).toBe(true);
    expect(sessionIsLate(token({ consult_at: minutesAgo(30) }), NOW)).toBe(false);
    expect(sessionIsLate(token({ meet_link: "https://meet.google.com/abc-defg-hij" }), NOW)).toBe(false);
    expect(sessionIsLate(token({ call_status: "ended" }), NOW)).toBe(false);
    expect(sessionIsLate(token({ status: "completed" }), NOW)).toBe(false);
    expect(sessionIsLate(consult({ consult_at: minutesAgo(75) }), NOW)).toBe(false);
  });

  it("is said plainly", () => {
    expect(waitedFor(60)).toBe("1 hour");
    expect(waitedFor(95)).toBe("1 hr 35 min");
    expect(waitedFor(185)).toBe("3 hours");
  });
});

describe("the 'Still waiting?' card", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    mocks.invoke.mockResolvedValue({ data: { order: { id: "order-1" } }, error: null });
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  const mount = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/appointment/order-1"]}>
          <Routes>
            <Route path="/appointment/:id" element={<AppointmentDetailScreen />} />
            <Route path="/doctor-consult" element={<p>Doctor list</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("offers another doctor after a long wait, and goes to the list once cancelled", async () => {
    mocks.order = consult();
    mount();
    expect(screen.getByText("Still waiting for Dr Ar Das?")).toBeInTheDocument();
    expect(screen.getByText(/You booked 1 hr 35 min ago/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Choose another doctor" }));
    expect(await screen.findByText("Choose another doctor?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel and choose" }));

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("cancel-order", { body: { orderId: "order-1" } }));
    expect(await screen.findByText("Doctor list")).toBeInTheDocument();
  });

  it("is shown when the doctor's session is an hour late", () => {
    mocks.order = consult({ consult_token: 4, consult_at: minutesAgo(90) });
    mount();
    expect(screen.getByText("Still waiting for Dr Ar Das?")).toBeInTheDocument();
    expect(screen.getByText(/Your time was about 12:00 PM, and the doctor hasn't called you yet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose another doctor" })).toBeInTheDocument();
  });

  it("says a consultation held yesterday took place, while its prescription is awaited", () => {
    mocks.order = consult({ scheduled_date: "2026-12-05", call_status: "ended" });
    mount();
    expect(screen.getByText("Consulted")).toBeInTheDocument();
    expect(screen.queryByText(/didn't happen/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull();
  });

  it("isn't shown for a short wait", () => {
    mocks.order = consult({ created_at: minutesAgo(20) });
    mount();
    expect(screen.queryByText(/Still waiting for/)).toBeNull();
  });

  it("isn't shown once the doctor is ringing", () => {
    mocks.order = consult({ call_status: "ringing" });
    mount();
    expect(screen.queryByText(/Still waiting for/)).toBeNull();
  });
});
