import { describe, it, expect } from "vitest";
import { appointmentBill } from "@/lib/appointment-bill";

// The bill on a doctor booking's details page.
describe("appointment bill", () => {
  it("splits the total into the consultation fee and the platform fee", () => {
    expect(appointmentBill({ total: 420, platform_fee: 20 })).toEqual({ consultationFee: 400, platformFee: 20, total: 420 });
  });

  it("shows an older booking, made before the platform fee, as the fee alone", () => {
    expect(appointmentBill({ total: 400, platform_fee: null })).toEqual({ consultationFee: 400, platformFee: 0, total: 400 });
    expect(appointmentBill({ total: "400", platform_fee: "0" })).toEqual({ consultationFee: 400, platformFee: 0, total: 400 });
  });

  it("never lets a bad value make a negative fee", () => {
    expect(appointmentBill({ total: 10, platform_fee: 50 })).toEqual({ consultationFee: 0, platformFee: 10, total: 10 });
    expect(appointmentBill({ total: null, platform_fee: -5 })).toEqual({ consultationFee: 0, platformFee: 0, total: 0 });
  });
});
