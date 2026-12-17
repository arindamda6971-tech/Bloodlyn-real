import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// The doctor sets the consultation's time with the Google Meet link (16 Dec 2026). The
// patient sees the time, "Join" opens 10 minutes before, and the phone reminds them then.
// Nothing rings.

const mocks = vi.hoisted(() => ({ order: {} as Record<string, unknown> }));
vi.mock("@/hooks/useOrderDetails", () => ({ useOrderDetails: () => ({ data: { order: mocks.order }, isLoading: false, isError: false }) }));
vi.mock("@/hooks/useRealtimeOrders", () => ({ useRealtimeOrders: () => ({}) }));
vi.mock("@/hooks/useSEO", () => ({ useSEO: () => {} }));
vi.mock("@/components/layout/MobileLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/layout/ScreenHeader", () => ({ default: () => <h1>Appointment</h1> }));
vi.mock("@/components/doctors/DoctorAvatar", () => ({ DoctorAvatar: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() }, from: () => ({}) } }));

import AppointmentDetailScreen from "@/pages/AppointmentDetailScreen";
import { consultWhen, joinableLink } from "@/lib/consult-time";
import { consultReminderAt, consultReminderId } from "@/lib/consult-reminder";
import { reminderId } from "@/lib/collection-check-reminder";
import { inboxNotification } from "@/lib/patient-inbox";
import { consultProgress } from "@/lib/doctor-orders";

// 11:32 AM in India on 16 Dec 2026.
const NOW = new Date("2026-12-16T06:02:00Z");
const LINK = "https://meet.google.com/abc-defg-hij";
const AT_430 = "2026-12-16T11:00:00.000Z"; // 4:30 PM in India
const consult = (over: Record<string, unknown> = {}) => ({
  id: "order-1",
  test_name: "Video Call with Dr Ar Das (Self)",
  order_number: "DOC-1",
  status: "confirmed",
  scheduled_date: "2026-12-16",
  created_at: "2026-12-16T05:50:00Z",
  call_status: null,
  meet_link: null,
  consult_at: null,
  total: 400,
  ...over,
});

describe("when the patient can join", () => {
  it("opens Join 10 minutes before the time, not earlier", () => {
    const order = consult({ meet_link: LINK, consult_at: AT_430, call_status: "scheduled" });
    expect(joinableLink(order, Date.parse("2026-12-16T10:49:00Z"))).toBeNull();
    expect(joinableLink(order, Date.parse("2026-12-16T10:50:00Z"))).toBe(LINK);
    expect(joinableLink(order, Date.parse("2026-12-16T11:20:00Z"))).toBe(LINK);
  });

  it("lets a link sent without a time (an older doctor portal) be joined at once", () => {
    expect(joinableLink(consult({ meet_link: LINK, call_status: "ringing" }), NOW.getTime())).toBe(LINK);
  });

  it("never once the doctor has ended the call", () => {
    expect(joinableLink(consult({ meet_link: LINK, consult_at: AT_430, call_status: "ended" }), Date.parse(AT_430))).toBeNull();
  });

  it("says the time in India", () => {
    expect(consultWhen(Date.parse(AT_430), NOW.getTime())).toBe("Today, 4:30 PM");
    expect(consultWhen(Date.parse("2026-12-17T04:30:00Z"), NOW.getTime())).toBe("Tomorrow, 10:00 AM");
  });
});

describe("the phone reminder", () => {
  it("is 10 minutes before the time of an open consultation", () => {
    expect(consultReminderAt(consult({ consult_at: AT_430 }), NOW.getTime())).toBe(Date.parse("2026-12-16T10:50:00Z"));
  });

  it("is taken away when there's nothing to remind about", () => {
    expect(consultReminderAt(consult(), NOW.getTime())).toBeNull();
    expect(consultReminderAt(consult({ consult_at: AT_430, status: "cancelled" }), NOW.getTime())).toBeNull();
    expect(consultReminderAt(consult({ consult_at: AT_430, status: "completed" }), NOW.getTime())).toBeNull();
    expect(consultReminderAt(consult({ consult_at: AT_430, call_status: "ended" }), NOW.getTime())).toBeNull();
    // Already inside the 10 minutes: Join is open, no reminder needed.
    expect(consultReminderAt(consult({ consult_at: AT_430 }), Date.parse("2026-12-16T10:55:00Z"))).toBeNull();
    // A lab booking never gets one.
    expect(consultReminderAt(consult({ test_name: "CBC", order_number: "HS-1", consult_at: AT_430 }), NOW.getTime())).toBeNull();
  });

  it("has its own notification id, apart from the collection reminder's", () => {
    const id = consultReminderId("order-1");
    expect(id).toBe(consultReminderId("order-1"));
    expect(id).toBeGreaterThanOrEqual(2_000_000_000);
    expect(id).toBeLessThan(2 ** 31);
    expect(id).not.toBe(reminderId("order-1"));
  });
});

describe("the 'time is set' alert and the steps", () => {
  it("tells the patient the doctor and the time", () => {
    const content = inboxNotification({
      id: "n1",
      order_id: "order-1",
      kind: "consult_time",
      status: "scheduled",
      data: { test_name: "Video Call with Dr Ar Das (Self)", order_number: "DOC-1", consult_at: AT_430 },
      dedupe_key: `consult_time:order-1:${AT_430}`,
      read_at: null,
      created_at: NOW.toISOString(),
    });
    expect(content?.title).toBe("Your consultation time is set");
    expect(content?.message).toMatch(/^Dr Ar Das will see you .*4:30 PM on Google Meet\. Join from your booking 10 minutes before\.$/);
  });

  it("marks 'Time set' done once the doctor sets it", () => {
    const steps = consultProgress(consult({ consult_at: AT_430, meet_link: LINK }), "video", NOW)!;
    expect(steps.map((s) => `${s.label}:${s.state}`)).toEqual(["Booked:done", "Time set:done", "Consultation:current", "Prescription:todo"]);
  });
});

describe("the appointment page", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  const mount = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/appointment/order-1"]}>
          <Routes>
            <Route path="/appointment/:id" element={<AppointmentDetailScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("before a time is set, says the doctor will set one, once", () => {
    mocks.order = consult();
    mount();
    expect(screen.getByText("Waiting for the doctor to set a time.")).toBeInTheDocument();
    expect(screen.queryByText(/will set a time for/)).toBeNull();
    expect(screen.getByText("If the doctor doesn't respond in time, you will be refunded.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Join on Google Meet/ })).toBeNull();
    expect(screen.queryByText(/sound on/)).toBeNull();
  });

  it("shows the time and when Join opens, without Join yet", () => {
    mocks.order = consult({ meet_link: LINK, consult_at: AT_430, call_status: "scheduled" });
    mount();
    expect(screen.getByText("Today, 4:30 PM")).toBeInTheDocument();
    expect(screen.getByText(/Join opens at 4:20 PM/)).toBeInTheDocument();
    // The details card shows the set time, not "As soon as possible".
    expect(screen.getByText("4:30 PM")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Join on Google Meet/ })).toBeNull();
    // The doctor has sent the link: the no-reply note has done its job.
    expect(screen.queryByText(/you will be refunded/)).toBeNull();
  });

  it("a picked time without the link yet says the link comes before then", () => {
    mocks.order = consult({ consult_at: AT_430 });
    mount();
    expect(screen.getByText("Today, 4:30 PM")).toBeInTheDocument();
    expect(screen.getByText("The Meet link comes before then.")).toBeInTheDocument();
    expect(screen.getByText("If the doctor doesn't respond in time, you will be refunded.")).toBeInTheDocument();
  });

  it("opens Join at the time", () => {
    vi.setSystemTime(new Date("2026-12-16T10:55:00Z"));
    mocks.order = consult({ meet_link: LINK, consult_at: AT_430, call_status: "scheduled" });
    mount();
    expect(screen.getByRole("button", { name: /Join on Google Meet/ })).toBeInTheDocument();
    expect(screen.getByText("It's time for your consultation.")).toBeInTheDocument();
  });
});
