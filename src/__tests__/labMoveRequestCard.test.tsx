import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// A lab that can't come at the booked time asks to move the visit. The patient sees the
// new time and either takes it or cancels (after confirming); nothing changes until then.

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke } } }));

import LabMoveRequestCard from "@/components/orders/LabMoveRequestCard";

const request = {
  id: "req-1",
  order_id: "order-1",
  from_date: "2026-12-15",
  from_slot: "Morning (8 AM - 10 AM)",
  to_date: "2026-12-16",
  to_slot: "Afternoon (2 PM - 4 PM)",
  answer_by: "2026-12-15T01:30:00Z",
  created_at: "2026-12-14T10:00:00Z",
};

const show = (onCancelled = vi.fn()) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <LabMoveRequestCard request={request} visitId="order-1" orderId="order-1" labName="Good Lab" onCancelled={onCancelled} />
    </QueryClientProvider>,
  );
  return { client, onCancelled };
};

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.success.mockReset();
  mocks.error.mockReset();
});
afterEach(cleanup);

describe("the lab asks to move the visit", () => {
  it("shows the booked and the new time", () => {
    show();
    expect(screen.getByText("The lab asks to move your visit")).toBeTruthy();
    expect(screen.getByText(/Good Lab can't come on Tue, 15 Dec · 8 AM - 10 AM/)).toBeTruthy();
    expect(screen.getByText("Wed, 16 Dec · 2 PM - 4 PM")).toBeTruthy();
  });

  it("accepting sends the answer once and clears the card's request", async () => {
    mocks.invoke.mockResolvedValue({ data: { result: { accepted: true } }, error: null });
    const { client } = show();
    fireEvent.click(screen.getByRole("button", { name: "Accept new time" }));
    await waitFor(() => expect(mocks.success).toHaveBeenCalled());
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledWith("answer-lab-request", { body: { requestId: "req-1", accept: true } });
    expect(mocks.success.mock.calls[0][0]).toBe("Visit moved");
    expect(client.getQueryData(["lab-visit-request", "order-1"])).toBeNull();
  });

  it("cancelling asks first, then cancels", async () => {
    mocks.invoke.mockResolvedValue({ data: { result: { cancelled: true } }, error: null });
    const { onCancelled } = show();
    fireEvent.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(await screen.findByText("Cancel this booking?")).toBeTruthy();
    const confirm = screen.getAllByRole("button", { name: "Cancel booking" }).at(-1)!;
    fireEvent.click(confirm);
    await waitFor(() => expect(onCancelled).toHaveBeenCalled());
    expect(mocks.invoke).toHaveBeenCalledWith("answer-lab-request", { body: { requestId: "req-1", accept: false } });
  });

  it("a refusal shows the server's words and keeps the buttons", async () => {
    mocks.invoke.mockResolvedValue({ data: { error: "That time has just filled up at the lab." }, error: null });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Accept new time" }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Couldn't move your visit", { description: "That time has just filled up at the lab." }));
    expect(mocks.success).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Accept new time" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
