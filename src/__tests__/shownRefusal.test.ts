import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { EXPECTED_BOOKING_CODES, SHOWN_BOOKING_CODES, shownRefusalText } from "@/lib/reportBookingError";

// Checkout shows these refusals in the server's own words, instead of "Unable to place your order".
describe("refusals checkout shows as they are", () => {
  it("shows a full slot, a time too soon, a paused lab and a test no longer offered", () => {
    expect(shownRefusalText({ code: "slot_too_soon", error: "Please pick a collection time at least 30 minutes from now." }))
      .toBe("Please pick a collection time at least 30 minutes from now.");
    expect(shownRefusalText({ code: "lab_paused", error: "This lab isn't taking new bookings right now. Please choose another lab." }))
      .toMatch(/choose another lab/);
    expect(shownRefusalText({ code: "slot_capacity_reached", error: "This collection slot has just filled up." })).toMatch(/filled up/);
    expect(shownRefusalText({ code: "item_unavailable", error: '"CBC" is no longer offered by this lab.' })).toMatch(/no longer offered/);
  });

  it("keeps the general message for anything else", () => {
    expect(shownRefusalText({ code: "something_else", error: "Internal details" })).toBeNull();
    expect(shownRefusalText({ error: "Failed to create order" })).toBeNull();
    expect(shownRefusalText({ code: "lab_paused" })).toBeNull();
    expect(shownRefusalText(null)).toBeNull();
  });

  it("doesn't report them as failures", () => {
    for (const code of SHOWN_BOOKING_CODES) expect(EXPECTED_BOOKING_CODES.has(code)).toBe(true);
  });
});
