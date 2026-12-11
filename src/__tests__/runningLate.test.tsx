import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { canReportMissedVisit, missedVisitReportOpensAt } from "@/lib/lab-slots";
import { runningLateNotification } from "@/lib/order-notifications";
import { collectionCheckAt } from "@/lib/collection-check-reminder";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    functions: { invoke: vi.fn() },
  },
}));
import CollectionConfirmPrompt from "@/components/orders/CollectionConfirmPrompt";

// The collector said "running late": the patient can't report a missed visit before the time it gave.
const slot = "Morning (6 AM - 8 AM)";
afterEach(() => { vi.useRealTimers(); });

describe("running late", () => {
  it("moves the report time to the lab's 'arriving by' when that is later", () => {
    // Slot ends 8 AM India time; the grace opens 8:30 AM (03:00 UTC). Lab said by 9:15 AM.
    const late = "2026-12-10T03:45:00Z";
    expect(missedVisitReportOpensAt("2026-12-10", slot, null, late)).toBe(Date.parse(late));
    expect(canReportMissedVisit("2026-12-10", slot, null, new Date("2026-12-10T03:30:00Z"), late)).toBe(false);
    expect(canReportMissedVisit("2026-12-10", slot, null, new Date("2026-12-10T03:45:00Z"), late)).toBe(true);
    // An earlier "arriving by" never shortens the 30-minute grace.
    expect(missedVisitReportOpensAt("2026-12-10", slot, null, "2026-12-10T02:40:00Z")).toBe(Date.parse("2026-12-10T03:00:00Z"));
  });

  it("moves the phone reminder too", () => {
    const order = { id: "o1", status: "partner_assigned", scheduled_date: "2026-12-10", scheduled_time_slot: slot, late_until: "2026-12-10T03:45:00Z" };
    expect(collectionCheckAt(order, Date.parse("2026-12-10T03:10:00Z"))).toBe(Date.parse("2026-12-10T03:45:00Z"));
  });

  it("tells the patient once, with the time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T03:10:00Z"));
    expect(runningLateNotification({ late_until: "2026-12-10T03:45:00Z", status: "partner_assigned" })?.message).toMatch(/will reach you by 9:15 AM/);
    expect(runningLateNotification({ late_until: "2026-12-10T03:00:00Z" })).toBeNull();
    expect(runningLateNotification({ late_until: null })).toBeNull();
  });

  it("shows the lab's time on the order and keeps No locked", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T03:10:00Z"));
    render(
      <CollectionConfirmPrompt orderId="12345678-1234-4234-8234-123456789012" scheduledDate="2026-12-10" scheduledTimeSlot={slot}
        lateUntil="2026-12-10T03:45:00Z" partnerName="Ravi Kumar" onConfirmed={() => {}} />,
    );
    expect(screen.getByText(/Ravi Kumar is on the way and will reach you by 9:15 AM/)).toBeInTheDocument();
  });
});
