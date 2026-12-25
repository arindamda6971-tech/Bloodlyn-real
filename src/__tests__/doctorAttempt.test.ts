import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DELIVERY_MS, doctorIdOf, undelivered } from "../../supabase/functions/_shared/doctor-attempt";
import { doctorCartId } from "@/lib/doctor-directory";

const DOCTOR = "3fdc95ff-7f47-4823-a115-c6abcf905041";
const NOW = Date.parse("2026-12-25T10:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const booking = (over = {}) => ({ status: "confirmed", created_at: ago(5 * 60_000), consult_token: null, meet_link: null, call_status: null, ...over });

describe("a doctor booking on the server", () => {
  it("belongs to the doctor in the cart line the app sends", () => {
    expect(doctorIdOf(doctorCartId("video", DOCTOR))).toBe(DOCTOR);
    expect(doctorIdOf(doctorCartId("audio", DOCTOR))).toBe(DOCTOR);
    expect(doctorIdOf(`doc-${DOCTOR}`)).toBe(DOCTOR);
    expect(doctorIdOf("doc-video-someone")).toBeNull();
    expect(doctorIdOf("dc-1")).toBeNull();
  });

  it("knows one that never reached the doctor from one still on its way", () => {
    expect(undelivered(booking(), NOW)).toBe("lost");
    expect(undelivered(booking({ created_at: ago(DELIVERY_MS - 1) }), NOW)).toBe("sending");
    // The doctor has these: a token, a call, or a booking already closed.
    expect(undelivered(booking({ consult_token: 1 }), NOW)).toBeNull();
    expect(undelivered(booking({ meet_link: "https://meet.google.com/abc-defg-hij" }), NOW)).toBeNull();
    expect(undelivered(booking({ call_status: "ended" }), NOW)).toBeNull();
    expect(undelivered(booking({ status: "cancelled" }), NOW)).toBeNull();
    expect(undelivered(null, NOW)).toBeNull();
  });
});

describe("create-order", () => {
  const source = readFileSync(resolve(__dirname, "../../supabase/functions/create-order/index.ts"), "utf8").replace(/\r\n/g, "\n");

  it("takes the doctor from the booking, not from the vendorId sent with it", () => {
    expect(source).toContain("let orderVendorId = isDoctorOnly ? doctorIdOf(cartItems[0].id) : vendorId || null;");
  });

  it("books nothing when the doctor's fee couldn't be checked", () => {
    const refusal = source.indexOf("if (!doctorChecked) {");
    expect(refusal).toBeGreaterThan(source.indexOf("doctorChecked = true;"));
    expect(source.indexOf("doctorChecked = true;")).toBeGreaterThan(source.indexOf('code: "fee_changed"'));
    expect(refusal).toBeLessThan(source.indexOf("const orderInsert = {"));
  });

  it("closes a lost booking before the doctor's daily limit is counted", () => {
    expect(source.indexOf("const state = undelivered(order);")).toBeGreaterThan(0);
    expect(source.indexOf("const state = undelivered(order);")).toBeLessThan(source.indexOf('code: "doctor_fully_booked"'));
  });
});

it("a patient can't write the doctor's prescription or reopen an ended call", () => {
  const sql = readFileSync(resolve(__dirname, "../../supabase/migrations/20261225090000_guard_consult_result.sql"), "utf8");
  expect(sql).toContain("NEW.prescription := OLD.prescription;");
  expect(sql).toContain("NEW.call_status := OLD.call_status;");
  expect(sql).toMatch(/BEFORE INSERT OR UPDATE ON public\.orders/);
});
