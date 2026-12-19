import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrderRatingCard from "@/components/orders/OrderRatingCard";
import { isFinishedForRating, ratingNote } from "@/lib/order-ratings";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), update: vi.fn(), single: vi.fn(), eq: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getUser: mocks.getUser }, from: () => ({ update: mocks.update }) } }));

const onSaved = vi.fn();
const mount = (over: Partial<React.ComponentProps<typeof OrderRatingCard>> = {}) =>
  render(
    <OrderRatingCard
      orderId="order-1"
      labName="DXB Diagnostics"
      collectorName="Amit Pal"
      isVitals={false}
      labRating={null}
      collectorRating={null}
      onSaved={onSaved}
      {...over}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  const chain = { eq: mocks.eq, select: () => chain, single: mocks.single };
  mocks.update.mockReturnValue(chain);
  mocks.eq.mockReturnValue(chain);
  mocks.getUser.mockResolvedValue({ data: { user: { id: "patient-1" } }, error: null });
  mocks.single.mockImplementation(async () => {
    const patch = mocks.update.mock.calls.at(-1)?.[0] ?? {};
    return { data: { id: "order-1", lab_rating: null, lab_rating_note: null, collector_rating: null, collector_rating_note: null, ...patch }, error: null };
  });
});
afterEach(cleanup);

describe("rating a finished booking", () => {
  it("asks about the lab, then the collector by name", () => {
    mount();
    expect(screen.getByText("How was DXB Diagnostics?")).toBeInTheDocument();
    expect(screen.getByText("How was Amit Pal, your sample collector?")).toBeInTheDocument();
  });

  it("has no collector row when nobody was assigned, and says service partner for BP/ECG", () => {
    mount({ collectorName: null });
    expect(screen.queryByText(/your sample collector/)).toBeNull();
    cleanup();
    mount({ isVitals: true });
    expect(screen.getByText("How was Amit Pal, your service partner?")).toBeInTheDocument();
  });

  it("sends 3 to 5 stars at once, on the patient's own order, and shows what was saved", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "DXB Diagnostics: 5 out of 5, Excellent" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ lab_rating: 5 })));
    expect(mocks.update).toHaveBeenCalledWith({ lab_rating: 5, lab_rating_note: null });
    expect(mocks.eq).toHaveBeenCalledWith("id", "order-1");
    expect(mocks.eq).toHaveBeenCalledWith("user_id", "patient-1");
    expect(mocks.success).not.toHaveBeenCalled(); // no pop-up: the card shows the saved stars
  });

  it("asks what went wrong for 1 or 2 stars before sending", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Amit Pal: 2 out of 5, Poor" }));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(screen.getByText(/What went wrong\?/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Came late" }));
    fireEvent.click(screen.getByRole("button", { name: "Other" }));
    // Other needs a few words before it can be sent.
    expect(screen.getByRole("button", { name: "Send rating" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("What went wrong, in your words"), { target: { value: "Waited 2 hours" } });
    fireEvent.click(screen.getByRole("button", { name: "Send rating" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ collector_rating: 2, collector_rating_note: "Came late, Waited 2 hours" }));
  });

  it("shows a saved rating instead of the stars, and thanks when both are in", () => {
    mount({ labRating: 4, collectorRating: 5 });
    expect(screen.getByText("Thanks for your ratings")).toBeInTheDocument();
    expect(screen.getByLabelText("You rated DXB Diagnostics 4 out of 5")).toBeInTheDocument();
    expect(screen.getByLabelText("You rated Amit Pal 5 out of 5")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /out of 5/ })).toBeNull();
  });

  it("says so when the rating didn't save, and lets the patient try again", async () => {
    mocks.single.mockResolvedValueOnce({ data: null, error: { message: "This booking can't be rated", details: "rating_not_allowed" } });
    mount();
    fireEvent.click(screen.getByRole("button", { name: "DXB Diagnostics: 4 out of 5, Good" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This booking can't be rated.");
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "DXB Diagnostics: 4 out of 5, Good" })).toBeEnabled();
  });
});

describe("rating rules on the phone", () => {
  it("counts the same finished statuses as the database", () => {
    expect(["report_ready", "report_delivered", "completed", "checked"].every(isFinishedForRating)).toBe(true);
    expect(isFinishedForRating("sample_collected")).toBe(false);
  });

  it("joins what went wrong into one short line", () => {
    expect(ratingNote([], "")).toBeNull();
    expect(ratingNote(["Came late", "Rude or careless"], null)).toBe("Came late, Rude or careless");
    expect(ratingNote([], "x".repeat(400))).toHaveLength(300);
  });
});
