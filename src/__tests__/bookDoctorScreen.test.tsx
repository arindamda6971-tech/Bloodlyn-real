import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
// What the server answers: the doctor's free times by day (doctor-directory), and
// create-order's replies in turn (an order by default).
const server = vi.hoisted(() => ({ slots: {} as Record<string, string[]>, hours: {} as Record<string, string[]>, orders: [] as unknown[] }));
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

describe("Book doctor screen", () => {
  beforeEach(() => {
    invoke.mockReset();
    server.slots = {};
    server.hours = {};
    server.orders = [];
    reports.list = [];
    invoke.mockImplementation(async (name: string) => {
      if (name.startsWith("doctor-directory?")) {
        const date = new URLSearchParams(name.split("?")[1]).get("date")!;
        return { data: { date, slots: server.slots[date] ?? [], ...(server.hours[date] ? { hours: server.hours[date] } : {}) }, error: null };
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

  it("books today as soon as possible unless a time is picked: the doctor then sets one", () => {
    renderScreen();
    expect(screen.getByText("When?")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Today" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: /As soon as possible/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/will set a time for your consultation soon/)).toBeTruthy();
    expect(screen.queryByText(/phone rings/)).toBeNull();
  });

  it("shows the doctor's free times for the day picked, and books the time picked", async () => {
    server.slots[istDay(2)] = ["9:00 AM", "10:30 AM", "2:15 PM", "6:00 PM"];
    renderScreen();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Day" })).getAllByRole("radio")[2]);
    // No "as soon as possible" on a later day: a time is needed.
    expect(screen.queryByRole("button", { name: /As soon as possible/ })).toBeNull();
    expect(screen.getByText("Confirm booking").closest("button")).toBeDisabled();
    // Morning first; afternoon and evening a tap away.
    await screen.findByRole("button", { name: "10:30 AM" });
    expect(screen.getByRole("tab", { name: /Morning/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("button", { name: "2:15 PM" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Afternoon/ }));
    expect(screen.getByRole("button", { name: "2:15 PM" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Morning/ }));
    fireEvent.click(screen.getByRole("button", { name: "10:30 AM" }));
    expect(screen.getByText(/at 10:30 AM\. .+ sends the Google Meet link before then/)).toBeTruthy();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody()).toMatchObject({ scheduledDate: istDay(2), scheduledTimeSlot: "10:30 AM" });
    expect(orderCalls()[0][1].headers["Idempotency-Key"]).toContain(istDay(2));
  });

  it("says so when a day has no free times", async () => {
    renderScreen();
    fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
    expect(await screen.findByText(/No free times on this day/)).toBeTruthy();
    expect(screen.getByText("Confirm booking").closest("button")).toBeDisabled();
  });

  it("shows the doctor's own hours with their times, and says when the doctor isn't seeing patients", async () => {
    server.slots[istDay(1)] = ["12:00 PM", "12:15 PM", "6:00 PM"];
    server.hours[istDay(1)] = ["12:00 PM - 4:00 PM", "6:00 PM - 8:00 PM"];
    server.hours[istDay(2)] = [];
    renderScreen();
    fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
    expect(await screen.findByText(/The doctor sees patients 12 PM – 4 PM, 6 PM – 8 PM/)).toBeTruthy();
    const hours = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(hours).toEqual(["12 PM – 4 PM 2", "6 PM – 8 PM 1"]);
    expect(screen.getByRole("button", { name: "12:15 PM" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /6 PM – 8 PM/ }));
    expect(screen.getByRole("button", { name: "6:00 PM" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "12:15 PM" })).toBeNull();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Day" })).getAllByRole("radio")[2]);
    expect(await screen.findByText("The doctor isn't seeing patients on this day. Try another day.")).toBeTruthy();
  });

  it("asks for another time when someone else took it first", async () => {
    server.slots[istDay(1)] = ["11:00 AM", "11:15 AM"];
    server.orders.push(refused(409, { error: "That time has just been taken. Please pick another time.", code: "slot_taken" }));
    renderScreen();
    fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
    fireEvent.click(await screen.findByRole("button", { name: "11:00 AM" }));
    server.slots[istDay(1)] = ["11:15 AM"];
    fireEvent.click(screen.getByText("Confirm booking"));
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith("That time has just been taken. Please pick another time."));
    // The list is read again and the taken time is gone.
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "11:00 AM" })).toBeNull());
    expect(screen.getByRole("button", { name: "11:15 AM" })).toBeTruthy();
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
    expect(screen.queryByRole("button", { name: /As soon as possible/ })).toBeNull();
  });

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
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().sharedReportIds).toEqual(["r0", "r1", "r3", "r4"]);
  });

  it("sends no reports when none are ticked, and hides the list when there are none", async () => {
    renderScreen();
    expect(screen.queryByText("Share your reports")).toBeNull();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().sharedReportIds).toBeUndefined();
  });

  it("books today straight away, as soon as possible, with no lab id", async () => {
    renderScreen();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    const body = sentBody();
    expect(body.scheduledTimeSlot).toBe("As soon as possible");
    expect(body.labId).toBeNull();
    expect(body.cartItems[0]).toMatchObject({ id: `doc-audio-${booking.doctor.id}`, price: 400, labId: null, name: "Audio Call with Dr Ar Das (Pk)" });
    // Saying what's wrong is optional: the patient can tell the doctor on the call.
    expect(body.reason).toBeUndefined();
  });

  it("books for today unless another day is picked", async () => {
    renderScreen();
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().scheduledDate).toBe(istDay(0));
  });

  const sentKey = (call: number) =>
    invoke.mock.calls.filter(([name]) => name === "create-order")[call][1].headers["Idempotency-Key"] as string;

  it("retries a booking under the same key, and books again under a new one", async () => {
    server.orders.push(refused(502, { error: "We couldn't reach the doctor" }));
    const first = renderScreen();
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
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentKey(2)).not.toBe(sentKey(0));
  });

  it("opens the booking the patient already has instead of booking twice", async () => {
    server.orders.push(refused(409, { error: "Already booked", code: "already_booked", orderId: "order-1" }));
    renderScreen();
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
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    const body = sentBody();
    expect(body.cartItems[0]).toMatchObject({ id: `doc-video-${booking.doctor.id}`, name: "Video Call with Dr Ar Das (Rina)" });
    expect(body).toMatchObject({ patientName: "Rina", patientAge: 60, patientGender: "Female", patientPhone: "9111111111" });
  });
});
