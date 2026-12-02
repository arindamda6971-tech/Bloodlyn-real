import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLabSlots } from "@/hooks/useLabSlots";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke } },
}));

const labId = "4c56aa5c-6364-4215-a8f9-8ee43b7b9d59";
const date = "2026-12-03";

function answer(remaining: number) {
  return {
    data: {
      rows: [],
      availability_by_date: {
        [date]: {
          "morning-6-8": { capacity: 3, booked: 3 - remaining, remaining },
        },
      },
    },
    error: null,
  };
}

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe("live collection-slot counts", () => {
  beforeEach(() => invoke.mockReset());

  it("fetches the reduced count when the slot screen is opened again immediately", async () => {
    invoke.mockResolvedValueOnce(answer(3)).mockResolvedValueOnce(answer(2));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const options = { wrapper: wrapper(client) };

    const firstVisit = renderHook(() => useLabSlots(labId), options);
    await waitFor(() => {
      expect(firstVisit.result.current.data?.availabilityByDate[date]["morning-6-8"].remaining).toBe(3);
    });
    firstVisit.unmount();

    // This is the customer's path after placing an order: revisit within the old
    // one-minute cache window. The second visit must not keep showing 3 left.
    const secondVisit = renderHook(() => useLabSlots(labId), options);
    await waitFor(() => {
      expect(secondVisit.result.current.data?.availabilityByDate[date]["morning-6-8"].remaining).toBe(2);
    });
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
