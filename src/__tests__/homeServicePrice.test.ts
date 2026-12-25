import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { homeServiceAnswer, homeServiceLabId, type HomeServiceLab } from "../../supabase/functions/_shared/home-service-price";

const LAB = "3f2b8c1a-5d4e-4f6a-9b7c-0d1e2f3a4b5c";
const OTHER = "11111111-2222-4333-8444-555555555555";

const lab = (over: Partial<HomeServiceLab> = {}): HomeServiceLab => ({
  id: LAB,
  offers_home_bp: true,
  home_bp_price: 150,
  offers_home_ecg: true,
  ecg_available: true,
  ecg_price: 123,
  ...over,
});

describe("the lab in a BP or ECG item", () => {
  it("is its whole id, for a visit on its own and for an add-on", () => {
    expect(homeServiceLabId(`ecg-${LAB}`)).toBe(LAB);
    expect(homeServiceLabId(`ecg-${LAB}-addon`)).toBe(LAB);
    expect(homeServiceLabId(`bp-${LAB}`)).toBe(LAB);
  });

  it("is nothing for other items or a broken id", () => {
    expect(homeServiceLabId(`dc-${LAB}-1`)).toBeNull();
    expect(homeServiceLabId(LAB)).toBeNull();
    expect(homeServiceLabId("ecg-3f2b8c1a")).toBeNull();
    expect(homeServiceLabId(`ecg-${LAB}0`)).toBeNull();
  });
});

describe("the price of a BP or ECG booking", () => {
  it("is the lab's own, whatever the app sent", () => {
    expect(homeServiceAnswer(`ecg-${LAB}`, [lab()])).toEqual({ price: 123 });
    expect(homeServiceAnswer(`ecg-${LAB}-addon`, [lab({ ecg_price: "199.50" })])).toEqual({ price: 199.5 });
    expect(homeServiceAnswer(`bp-${LAB}`, [lab({ id: OTHER, home_bp_price: 999 }), lab()])).toEqual({ price: 150 });
  });

  it("is refused only when the lab says it doesn't offer it", () => {
    expect(homeServiceAnswer(`ecg-${LAB}`, [lab({ offers_home_ecg: false, ecg_available: false })])).toEqual({
      refused: "This lab doesn't offer home ECG any more.",
    });
    expect(homeServiceAnswer(`bp-${LAB}`, [lab({ offers_home_bp: false })])).toEqual({
      refused: "This lab doesn't offer home BP check any more.",
    });
    // The app offers ECG when either flag is on.
    expect(homeServiceAnswer(`ecg-${LAB}`, [lab({ offers_home_ecg: false })])).toEqual({ price: 123 });
    expect(homeServiceAnswer(`ecg-${LAB}`, [lab({ ecg_available: false })])).toEqual({ price: 123 });
  });

  it("stays bookable at an older lab whose flags were never filled in", () => {
    expect(homeServiceAnswer(`ecg-${LAB}`, [lab({ offers_home_ecg: false, ecg_available: null })])).toEqual({ price: 123 });
    expect(homeServiceAnswer(`ecg-${LAB}`, [lab({ offers_home_ecg: null, ecg_available: null, ecg_price: null })])).toBeNull();
    expect(homeServiceAnswer(`bp-${LAB}`, [lab({ offers_home_bp: null })])).toBeNull();
  });

  it("is left to the app's price when the lab wasn't read or has no price", () => {
    expect(homeServiceAnswer(`ecg-${LAB}`, null)).toBeNull();
    expect(homeServiceAnswer(`ecg-${LAB}`, [])).toBeNull();
    expect(homeServiceAnswer(`bp-${LAB}`, null)).toBeNull();
    // Never a ₹0 ECG.
    expect(homeServiceAnswer(`ecg-${LAB}`, [lab({ ecg_price: null })])).toBeNull();
    expect(homeServiceAnswer(`ecg-${LAB}`, [lab({ ecg_price: 0 })])).toBeNull();
    expect(homeServiceAnswer(`bp-${LAB}`, [lab({ home_bp_price: null })])).toBeNull();
    // A BP price saved as 0 has always been booked as free.
    expect(homeServiceAnswer(`bp-${LAB}`, [lab({ home_bp_price: 0 })])).toEqual({ price: 0 });
  });

  it("has nothing to do with lab tests", () => {
    expect(homeServiceAnswer(LAB, [lab()])).toBeNull();
    expect(homeServiceAnswer(`dc-${LAB}-1`, [lab()])).toBeNull();
  });
});

describe("create-order", () => {
  const source = readFileSync("supabase/functions/create-order/index.ts", "utf8");

  it("refuses a service the lab stopped before any order is saved", () => {
    expect(source).toContain("homeServiceAnswer(item.id, homeServiceLabs)");
    expect(source.indexOf("answer.refused")).toBeLessThan(source.indexOf('.from("orders")'));
  });

  it("no longer writes a second copy of the booking", () => {
    expect(source).not.toContain('.from("blood_lyn_orders")');
    expect(source).not.toContain('.from("appointments")');
  });
});
