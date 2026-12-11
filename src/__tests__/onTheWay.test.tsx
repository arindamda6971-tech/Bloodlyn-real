import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { onTheWayNotification } from "@/lib/order-notifications";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    functions: { invoke: vi.fn() },
  },
}));
import CollectionConfirmPrompt from "@/components/orders/CollectionConfirmPrompt";

// The collector tapped Start in his app: the patient is told once to be ready.
afterEach(() => { vi.useRealTimers(); });

describe("collector on the way", () => {
  it("tells the patient to be ready, only while the booking waits for collection", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T02:00:00Z"));
    const at = "2026-12-10T01:55:00Z";
    expect(onTheWayNotification({ on_the_way_at: at, status: "partner_assigned" })?.title).toBe("Your sample collector is on the way 🚗");
    expect(onTheWayNotification({ on_the_way_at: at, status: "partner_assigned" })?.message).toMatch(/Please be ready/);
    expect(onTheWayNotification({ on_the_way_at: at, status: "sample_collected" })).toBeNull();
    expect(onTheWayNotification({ on_the_way_at: at, status: "cancelled" })).toBeNull();
    expect(onTheWayNotification({ on_the_way_at: null, status: "partner_assigned" })).toBeNull();
    expect(onTheWayNotification({ on_the_way_at: "2026-12-09T20:00:00Z", status: "partner_assigned" })).toBeNull(); // hours old
  });

  it("shows it on the order", () => {
    render(
      <CollectionConfirmPrompt orderId="12345678-1234-4234-8234-123456789012" scheduledDate="2099-01-01" scheduledTimeSlot="Morning (6 AM - 8 AM)"
        onTheWayAt="2026-12-10T01:55:00Z" partnerName="Ravi Kumar" onConfirmed={() => {}} />,
    );
    expect(screen.getByText(/Ravi Kumar is on the way and will reach you soon\. Please be ready/)).toBeInTheDocument();
  });
});
