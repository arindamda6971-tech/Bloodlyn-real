import { describe, it, expect } from "vitest";
import { bookingCharges, homeVisitIncluded } from "../../supabase/functions/_shared/order-charges";

// What a booking costs the patient, and what the doctor or lab is told it earns.
describe("booking charges", () => {
  it("charges a doctor consultation the platform fee, and tells the doctor only his fee", () => {
    expect(bookingCharges({ isDoctorOnly: true, subtotal: 400, discount: 0, collectionFee: 50, platformFee: 20 })).toEqual({
      net: 400,
      collectionFee: 0, // never on a consultation
      platformFee: 20,
      total: 420,
      doctorFee: 400,
    });
  });

  it("charges lab tests the collection fee and the same platform fee", () => {
    expect(bookingCharges({ isDoctorOnly: false, subtotal: 500, discount: 100, collectionFee: 40, platformFee: 20 })).toMatchObject({
      net: 400,
      collectionFee: 40,
      total: 460,
    });
  });

  it("includes the home visit in a BP or ECG booking, but not when it rides along with a lab test", () => {
    const lab = "3f2b8c1a-5d4e-4f6a-9b7c-0d1e2f3a4b5c";
    expect(homeVisitIncluded([`bp-${lab}`])).toBe(true);
    expect(homeVisitIncluded([`ecg-${lab}`])).toBe(true);
    expect(homeVisitIncluded([`bp-${lab}`, `ecg-${lab}-addon`])).toBe(true);
    expect(homeVisitIncluded([lab, `ecg-${lab}-addon`])).toBe(false);
    expect(homeVisitIncluded([`dc-${lab}-1`, `bp-${lab}`])).toBe(false);
    expect(homeVisitIncluded([`doc-video-${lab}`])).toBe(false);
    expect(homeVisitIncluded([])).toBe(false);
  });

  it("never goes below zero, and a missing fee is no fee", () => {
    expect(bookingCharges({ isDoctorOnly: false, subtotal: 100, discount: 300, collectionFee: Number.NaN, platformFee: -5 })).toEqual({
      net: 0,
      collectionFee: 0,
      platformFee: 0,
      total: 0,
      doctorFee: 0,
    });
  });
});
