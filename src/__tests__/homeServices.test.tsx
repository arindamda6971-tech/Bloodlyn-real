import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { homeBpPrice, homeEcgPrice, lowestHomePrice } from "@/lib/home-services";
import OurServices from "@/components/home/OurServices";

// Home and the booking screens used to show made-up prices (99 to 599) for BP and ECG.

describe("a lab's own price for BP and ECG", () => {
  it("is the saved price when the lab offers it", () => {
    expect(homeBpPrice({ offers_home_bp: true, home_bp_price: 120 })).toBe(120);
    expect(homeEcgPrice({ offers_home_ecg: true, ecg_price: "450" })).toBe(450);
    expect(homeEcgPrice({ offers_home_ecg: false, ecg_available: true, ecg_price: 450 })).toBe(450);
  });

  it("is nothing when the lab doesn't offer it, or saved no price or ₹0", () => {
    expect(homeBpPrice({ offers_home_bp: false, home_bp_price: 120 })).toBeNull();
    expect(homeBpPrice({ offers_home_bp: true, home_bp_price: null })).toBeNull();
    expect(homeBpPrice({ offers_home_bp: true, home_bp_price: 0 })).toBeNull();
    expect(homeEcgPrice({ offers_home_ecg: true, ecg_price: null })).toBeNull();
    expect(homeEcgPrice(null)).toBeNull();
  });
});

describe("the lowest price near the patient", () => {
  const lab = (price: number | null, over = {}) => ({ offers_home_bp: true, home_bp_price: price, is_active: true, ...over });

  it("leaves out labs that don't take bookings, and labs without a price", () => {
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const labs = [lab(80, { is_active: false }), lab(90, { bookings_on_hold: true }), lab(95, { paused_until: later }), lab(0), lab(150), lab(120)];
    expect(lowestHomePrice(labs, homeBpPrice)).toBe(120);
  });

  it("tells 'no lab does it' from 'the labs haven't loaded'", () => {
    expect(lowestHomePrice([lab(null)], homeBpPrice)).toBeNull();
    expect(lowestHomePrice([], homeBpPrice)).toBeNull();
    expect(lowestHomePrice(undefined, homeBpPrice)).toBeUndefined();
  });
});

describe("Home's service tiles", () => {
  const show = (props: { ecgFrom?: number | null; bpFrom?: number | null }) =>
    render(<MemoryRouter><OurServices {...props} /></MemoryRouter>);
  const tile = (name: RegExp) => screen.queryByRole("button", { name });
  const spansBoth = (name: RegExp) => tile(name)!.className.includes("col-span-2");

  it("shows the real lowest prices, none for a doctor, and no physiotherapy", () => {
    show({ ecgFrom: 450, bpFrom: 1200 });
    expect(tile(/ECG Test/)).toHaveTextContent("From ₹450");
    expect(tile(/BP Check/)).toHaveTextContent("From ₹1,200");
    expect(tile(/Consult Doctor/)).not.toHaveTextContent("₹");
    expect(tile(/Physiotherapy/)).toBeNull();
    // Three small tiles: the last one fills its row.
    expect(spansBoth(/BP Check/)).toBe(true);
    expect(spansBoth(/ECG Test/)).toBe(false);
  });

  it("hides a service no lab does, without leaving a hole", () => {
    show({ ecgFrom: null, bpFrom: 120 });
    expect(tile(/ECG Test/)).toBeNull();
    expect(spansBoth(/BP Check/)).toBe(false);
    expect(spansBoth(/Consult Doctor/)).toBe(false);
  });

  it("keeps the tiles, without a price, until the labs have loaded", () => {
    show({});
    expect(tile(/ECG Test/)).not.toHaveTextContent("₹");
    expect(tile(/BP Check/)).not.toHaveTextContent("₹");
  });

  it("fills the row when only the doctor is left", () => {
    show({ ecgFrom: null, bpFrom: null });
    expect(spansBoth(/Consult Doctor/)).toBe(true);
  });
});
