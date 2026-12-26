import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
// Admin's switch for paying online when booking: off here, so these are the bookings paid
// after the consultation (payDoctor.test.tsx has the others).
vi.mock("@/hooks/useConsultPay", async (original) => ({
  ...(await original<typeof import("@/hooks/useConsultPay")>()),
  useConsultPayRules: () => ({ data: { on: false, demo: true }, isError: false, refetch: vi.fn() }),
}));
// What the server answers: the doctor's free times by day (doctor-directory), and
// create-order's replies in turn (an order by default).
const server = vi.hoisted(() => ({ sessions: {} as Record<string, unknown[]>, orders: [] as unknown[] }));
// The patient's lab reports (the same list as My Reports).
const reports = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("@/hooks/useMyReports", () => ({ useMyReports: () => ({ data: reports.list }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
// The platform fee Admin sets (the same one lab tests pay).
const platform = vi.hoisted(() => ({ fee: 0 }));
vi.mock("@/hooks/usePlatformFee", () => ({ usePlatformFeeFlat: () => platform.fee }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "patient-1" } }) }));
vi.mock("@/components/layout/MobileLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/useSelfPatient", () => ({ useSelfPatient: () => ({ name: "Ar", age: "30", gender: "Male", phone: "9000000000" }) }));
vi.mock("@/hooks/useFamilyMembers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useFamilyMembers")>()),
  useFamilyMembers: () => ({
    members: [{ id: "fm-1", fullName: "Rina", age: "60", gender: "Female", phone: "9111111111", relationship: "Mother" }],
    addMember: vi.fn(),
  }),
}));

import BookDoctorScreen, { type BookDoctorState } from "@/pages/BookDoctorScreen";

const booking: BookDoctorState = {
  doctor: {
    id: "3fdc95ff-7f47-4823-a115-c6abcf905041",
    name: "Dr Ar Das",
    specialty: "General Physician",
    experience: 5,
    rating: 0,
    reviews: 0,
    available: true,
    nextSlot: "",
    videoCallFee: 400,
    audioCallFee: 400,
    qualification: "MBBS",
  },
  type: "audio",
  specialty: "ent",
  patient: { name: "Pk", age: "43", gender: "Female", phone: "8575575757" },
};

const renderScreen = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[{ pathname: "/book-doctor", state: booking }]}>
        <Routes>
          <Route path="/book-doctor" element={<BookDoctorScreen />} />
          <Route path="/appointment/:id" element={<p>appointment page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const sentBody = () => invoke.mock.calls.find(([name]) => name === "create-order")![1].body;
const orderCalls = () => invoke.mock.calls.filter(([name]) => name === "create-order");
const istDay = (plusDays: number) => new Date(Date.now() + 330 * 60_000 + plusDays * 86_400_000).toISOString().slice(0, 10);
const refused = (status: number, body: object) => ({ data: null, error: { context: new Response(JSON.stringify(body), { status }) } });
// The doctor's online sessions as the directory sends them; every day has these unless a test says otherwise.
const session = (label: string, starts: string, left: number) => ({ label, starts, ends: "", capacity: 12, left, open: left > 0, ...(left > 0 ? {} : { reason: "full" }) });
const MORNING = (left = 5) => session("8:00 AM - 10:00 AM", "8:00 AM", left);
const EVENING = (left = 5) => session("6:00 PM - 8:00 PM", "6:00 PM", left);
const pickSession = async (name: RegExp = /Morning/) => fireEvent.click(await screen.findByRole("radio", { name }));

describe("Book doctor screen", () => {
  beforeEach(() => {
    invoke.mockReset();
    server.sessions = {};
    server.orders = [];
    reports.list = [];
    invoke.mockImplementation(async (name: string) => {
      if (name.startsWith("doctor-directory?")) {
        const date = new URLSearchParams(name.split("?")[1]).get("date")!;
        return { data: { date, sessions: server.sessions[date] ?? [MORNING(), EVENING()] }, error: null };
      }
      return server.orders.shift() ?? { data: { orderId: "order-9" }, error: null };
    });
    platform.fee = 0;
    Object.values(toast).forEach((f) => f.mockReset());
  });

  it("adds the platform fee to the bill, as lab tests pay it", async () => {
    platform.fee = 20;
    renderScreen();
    expect(screen.getByText("Platform fee")).toBeInTheDocument();
    expect(screen.getByText("₹20")).toBeInTheDocument();
    await pickSession();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    const body = sentBody();
    // The server works out the real total; the app's own matches it.
    expect(body.total).toBe(body.subtotal + 20);
  });

  it("shows no platform fee line while Admin's fee is ₹0", () => {
    renderScreen();
    expect(screen.queryByText("Platform fee")).toBeNull();
  });

  it("asks for a session: nothing is booked without one", async () => {
    renderScreen();
    expect(screen.getByText("When?")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Today" })).toHaveAttribute("aria-checked", "true");
    expect(await screen.findByRole("radio", { name: /Morning · 8 AM – 10 AM/ })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Pick a session that suits you.")).toBeTruthy();
    expect(screen.getByText("Confirm booking").closest("button")).toBeDisabled();
    expect(screen.queryByText(/As soon as possible/)).toBeNull();
  });

  it("shows the doctor's sessions for the day picked, with the tokens left, and books the session picked", async () => {
    server.sessions[istDay(2)] = [MORNING(3), EVENING(0)];
    renderScreen();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Day" })).getAllByRole("radio")[2]);
    const morning = await screen.findByRole("radio", { name: /Morning · 8 AM – 10 AM/ });
    expect(morning).toHaveTextContent("3 of 12 tokens left");
    const evening = screen.getByRole("radio", { name: /Evening · 6 PM – 8 PM/ });
    expect(evening).toBeDisabled();
    expect(evening).toHaveTextContent("Full");
    fireEvent.click(morning);
    expect(screen.getByText(/You get a token for .+ 8 AM – 10 AM session .+ in token order, on Google Meet/)).toBeTruthy();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody()).toMatchObject({ scheduledDate: istDay(2), scheduledTimeSlot: "8:00 AM - 10:00 AM" });
    expect(orderCalls()[0][1].headers["Idempotency-Key"]).toContain(istDay(2));
  });

  it("tells the patient their token and likely time before they book", async () => {
    // 10:30 AM in India is 5:00 AM UTC.
    server.sessions[istDay(1)] = [{ ...MORNING(6), next: { token: 31, at: `${istDay(1)}T05:00:00Z` } }, { ...EVENING(0), next: { token: 9, at: `${istDay(1)}T12:30:00Z` } }];
    renderScreen();
    fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
    const morning = await screen.findByRole("radio", { name: /Morning/ });
    expect(morning).toHaveTextContent("You'd be token 31 · about 10:30 AM");
    // Nothing is promised for a session that can't be booked.
    expect(screen.getByRole("radio", { name: /Evening/ })).not.toHaveTextContent("You'd be token");
    fireEvent.click(morning);
    expect(screen.getByText(/You'd be token 31 in .+ 8 AM – 10 AM session tomorrow, at about 10:30 AM. .+ Open the app around then/)).toBeTruthy();
  });

  it("says so when the doctor has no session that day", async () => {
    server.sessions[istDay(1)] = [];
    renderScreen();
    fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
    expect(await screen.findByText("The doctor has no online session on this day. Try another day.")).toBeTruthy();
    expect(screen.getByText("Confirm booking").closest("button")).toBeDisabled();
  });

  it("asks for another session when the one picked filled up first", async () => {
    server.orders.push(refused(409, { error: "That session is full now. Please pick another session.", code: "session_full" }));
    renderScreen();
    fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
    await pickSession();
    server.sessions[istDay(1)] = [MORNING(0), EVENING(2)];
    fireEvent.click(screen.getByText("Confirm booking"));
    // Nothing was paid, so nothing is said about money, for the usual time.
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith("That session is full now. Please pick another session.", undefined));
    // The list is read again: the full session can't be picked, the other still can.
    await vi.waitFor(() => expect(screen.getByRole("radio", { name: /Morning/ })).toBeDisabled());
    expect(screen.getByRole("radio", { name: /Evening/ })).not.toBeDisabled();
    expect(screen.queryByText("appointment page")).toBeNull();
  });

  it("opens on tomorrow for a doctor full today", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[{ pathname: "/book-doctor", state: { ...booking, doctor: { ...booking.doctor, fullToday: true } } }]}>
          <Routes>
            <Route path="/book-doctor" element={<BookDoctorScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("radio", { name: "Today, fully booked" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Tomorrow" })).toHaveAttribute("aria-checked", "true");
  });

  it("opens on the doctor's first day with a session, and greys out the days without one", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[{ pathname: "/book-doctor", state: { ...booking, doctor: { ...booking.doctor, bookableDates: [istDay(2), istDay(4)] } } }]}>
          <Routes>
            <Route path="/book-doctor" element={<BookDoctorScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const day = within(screen.getByRole("radiogroup", { name: "Day" })).getAllByRole("radio");
    expect(day[2]).toHaveAttribute("aria-checked", "true");
    expect(day.map((d) => (d as HTMLButtonElement).disabled)).toEqual([true, true, false, true, false, true, true]);
    expect(screen.getByRole("radio", { name: "Today, no session" })).toBeDisabled();
  });

  it("shows a later day that is already full as full, and opens on the next free one", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter
          initialEntries={[{ pathname: "/book-doctor", state: { ...booking, doctor: { ...booking.doctor, bookableDates: [istDay(1), istDay(3)], fullDates: [istDay(1)] } } }]}
        >
          <Routes>
            <Route path="/book-doctor" element={<BookDoctorScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const tomorrow = screen.getByRole("radio", { name: "Tomorrow, fully booked" });
    expect(tomorrow).toBeDisabled();
    expect(tomorrow).toHaveTextContent("Full");
    expect(within(screen.getByRole("radiogroup", { name: "Day" })).getAllByRole("radio")[3]).toHaveAttribute("aria-checked", "true");
  });

  it("says the sessions couldn't be loaded, not that there are none, when the directory fails", async () => {
    invoke.mockResolvedValue({ data: { error: "Failed to fetch doctor directory", doctors: [] }, error: null });
    renderScreen();
    await vi.waitFor(() => expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy(), { timeout: 6000 });
    expect(screen.queryByText(/no online session on this day/)).toBeNull();
  }, 10_000);

  it("sends the reports the patient ticks, up to five", async () => {
    reports.list = Array.from({ length: 7 }, (_, i) => ({
      id: `r${i}`,
      test_name: i === 0 ? "Complete Blood Count" : `Test ${i}`,
      report_url: "https://x/r.pdf",
      lab_name: "City Lab",
      updated_at: "2026-12-10T05:00:00Z",
      family_members: i === 1 ? { full_name: "Rina" } : null,
    }));
    renderScreen();
    expect(screen.getByText("Share your reports")).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
    fireEvent.click(screen.getByText("Show 3 more"));
    const boxes = screen.getAllByRole("checkbox");
    expect(within(boxes[1]).getByText(/Rina/)).toBeTruthy();
    boxes.slice(0, 5).forEach((b) => fireEvent.click(b));
    expect(boxes[5]).toBeDisabled();
    fireEvent.click(boxes[2]);
    await pickSession();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().sharedReportIds).toEqual(["r0", "r1", "r3", "r4"]);
  });

  it("sends no reports when none are ticked, and hides the list when there are none", async () => {
    renderScreen();
    expect(screen.queryByText("Share your reports")).toBeNull();
    await pickSession();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().sharedReportIds).toBeUndefined();
  });

  it("books the session picked today, with no lab id", async () => {
    renderScreen();
    await pickSession(/Evening/);
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    const body = sentBody();
    expect(body.scheduledTimeSlot).toBe("6:00 PM - 8:00 PM");
    expect(body.labId).toBeNull();
    expect(body.cartItems[0]).toMatchObject({ id: `doc-audio-${booking.doctor.id}`, price: 400, labId: null, name: "Audio Call with Dr Ar Das (Pk)" });
    // Saying what's wrong is optional: the patient can tell the doctor on the call.
    expect(body.reason).toBeUndefined();
  });

  it("books for today unless another day is picked", async () => {
    renderScreen();
    await pickSession();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().scheduledDate).toBe(istDay(0));
  });

  const sentKey = (call: number) =>
    invoke.mock.calls.filter(([name]) => name === "create-order")[call][1].headers["Idempotency-Key"] as string;

  it("retries a booking under the same key, and books again under a new one", async () => {
    server.orders.push(refused(502, { error: "We couldn't reach the doctor" }));
    const first = renderScreen();
    await pickSession();
    fireEvent.click(screen.getByText("Confirm booking"));
    await vi.waitFor(() => expect(orderCalls()).toHaveLength(1));
    await vi.waitFor(() => expect(screen.getByText("Confirm booking").closest("button")!.disabled).toBe(false));
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentKey(1)).toBe(sentKey(0));
    // Not the patient's id, doctor and day alone: that made a second family member's
    // booking (or one made after cancelling) come back as the first booking.
    expect(sentKey(0)).not.toContain("patient-1");
    first.unmount();

    renderScreen();
    await pickSession();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentKey(2)).not.toBe(sentKey(0));
  });

  it("opens the booking the patient already has instead of booking twice", async () => {
    server.orders.push(refused(409, { error: "Already booked", code: "already_booked", orderId: "order-1" }));
    renderScreen();
    await pickSession();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
  });
  it("offers the chosen specialty's problems, and sends them with the note and health details", async () => {
    renderScreen();
    // ENT was picked on the doctor list, so ear and throat problems are offered, not fever.
    expect(screen.queryByRole("button", { name: "Fever" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ear pain" }));
    fireEvent.click(screen.getByRole("button", { name: "Sore throat" }));
    fireEvent.change(screen.getByLabelText("Describe the problem"), { target: { value: "since 3 days" } });
    fireEvent.click(screen.getByText(/Health details/));
    fireEvent.change(screen.getByPlaceholderText("120/80"), { target: { value: "130/85" } });
    await pickSession();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().reason).toBe("Ear pain, Sore throat. since 3 days, BP 130/85");
  });

  it("offers the doctor's own specialty's problems when none was chosen", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[{ pathname: "/book-doctor", state: { ...booking, specialty: null } }]}>
          <Routes>
            <Route path="/book-doctor" element={<BookDoctorScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: "Fever" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ear pain" })).toBeNull();
  });

  it("books for a family member, and for the consultation type picked", async () => {
    const withoutPatient = { ...booking, patient: undefined };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[{ pathname: "/book-doctor", state: withoutPatient }]}>
          <Routes>
            <Route path="/book-doctor" element={<BookDoctorScreen />} />
            <Route path="/appointment/:id" element={<p>appointment page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("radio", { name: /Video/ }));
    fireEvent.click(screen.getByRole("button", { name: /Rina/ }));
    await pickSession();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    const body = sentBody();
    expect(body.cartItems[0]).toMatchObject({ id: `doc-video-${booking.doctor.id}`, name: "Video Call with Dr Ar Das (Rina)" });
    expect(body).toMatchObject({ patientName: "Rina", patientAge: 60, patientGender: "Female", patientPhone: "9111111111" });
  });
});
