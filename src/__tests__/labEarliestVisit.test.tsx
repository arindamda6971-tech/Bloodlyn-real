import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LabEarliestVisit } from "@/components/labs/lab-display";

const slots = vi.hoisted(() => ({ asked: [] as unknown[] }));
vi.mock("@/hooks/useLabSlots", () => ({
  useLabSlots: (vendorId: unknown) => {
    slots.asked.push(vendorId);
    // Open every day, nothing full.
    const byDay = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, { is_open: true }]));
    return { data: { hasSchedule: true, byDay, availabilityByDate: {} }, isLoading: false };
  },
}));

describe("earliest visit line", () => {
  it("shows for an open lab", () => {
    render(<LabEarliestVisit vendorId="v1" isActive />);
    expect(screen.getByText(/Earliest visit:/)).toBeInTheDocument();
  });

  it("never shows for a closed lab: switched off, paused, or its bookings on hold", () => {
    slots.asked = [];
    const { container, rerender } = render(<LabEarliestVisit vendorId="v1" isActive={false} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<LabEarliestVisit vendorId="v1" isActive pausedUntil="2099-01-01T00:00:00Z" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<LabEarliestVisit vendorId="v1" isActive onHold />);
    expect(container).toBeEmptyDOMElement();
    // and no schedule is fetched for it
    expect(slots.asked).toEqual([null, null, null]);
  });
});
