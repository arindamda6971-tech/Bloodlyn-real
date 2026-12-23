import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { labReachesPoint, labServesPincode, labTooFar, labTooFarMessage } from "@/hooks/useUserPincode";
import { evaluateLabServiceability } from "@/lib/labServiceability";

describe("create-order service area", () => {
  const source = readFileSync("supabase/functions/create-order/index.ts", "utf8");

  it("uses the same PIN rule as the app", () => {
    expect(source).toMatch(/import \{ labServesPincode[^}]*\} from "\.\.\/_shared\/service-area\.ts"/);
    expect(source).toContain("labServesPincode(areaLab, addressPincode)");
  });

  it("refuses a lab visit outside the lab's area before any order is saved", () => {
    expect(source).toContain('code: "lab_not_serviceable"');
    expect(source.indexOf('code: "lab_not_serviceable"')).toBeLessThan(source.indexOf('.from("orders")'));
  });
});

describe("labServesPincode", () => {
  it("serves every PIN the lab added on the Partner portal", () => {
    const lab = { pincode: "700016", service_pincodes: ["700017", "700019"] };
    expect(labServesPincode(lab, "700017")).toBe(true);
    expect(labServesPincode(lab, "700019")).toBe(true);
  });

  it("always serves the lab's own PIN, even when it is missing from the list", () => {
    const lab = { pincode: "700016", service_pincodes: ["700017"] };
    expect(labServesPincode(lab, "700016")).toBe(true);
  });

  it("serves only its own PIN when no service PINs are set", () => {
    const lab = { pincode: "700016", service_pincodes: [] };
    expect(labServesPincode(lab, "700016")).toBe(true);
    expect(labServesPincode(lab, "700017")).toBe(false);
  });

  it("hides a lab with no PIN at all instead of showing it everywhere", () => {
    expect(labServesPincode({ pincode: "", service_pincodes: [] }, "700016")).toBe(false);
    expect(labServesPincode({ pincode: null, service_pincodes: null }, "700016")).toBe(false);
  });

  it("does not match the placeholder PIN of a lab whose address is missing", () => {
    expect(labServesPincode({ pincode: "000000", service_pincodes: [] }, "700016")).toBe(false);
  });

  it("matches whole PINs only", () => {
    expect(labServesPincode({ pincode: "", service_pincodes: ["7000161"] }, "700016")).toBe(false);
    expect(labServesPincode({ pincode: "700016, 700020", service_pincodes: [] }, "700020")).toBe(true);
  });

  it("lets every lab through until the user has a PIN", () => {
    expect(labServesPincode({ pincode: "700016" }, null)).toBe(true);
  });
});

describe("evaluateLabServiceability", () => {
  it("checks the collection address PIN, not just the header PIN", () => {
    const lab = { pincode: "700016", service_pincodes: ["700017"], is_active: true };
    expect(evaluateLabServiceability(lab, { pincode: "700017" })).toEqual({ serviceable: true, reason: null });
    expect(evaluateLabServiceability(lab, { pincode: "711101" })).toEqual({ serviceable: false, reason: "pincode" });
  });

  it("blocks a closed lab", () => {
    expect(evaluateLabServiceability({ pincode: "700016", is_active: false }, { pincode: "700016" }).reason).toBe("inactive");
  });
});

// A lab may also say how far its collectors go, like a restaurant's delivery distance.
describe("a lab's own distance limit", () => {
  const lab = { pincode: "700016", service_pincodes: [], is_active: true, latitude: 22.5535, longitude: 88.3529, max_distance_km: 5 };
  const near = { pincode: "700016", latitude: 22.5805, longitude: 88.3529 }; // about 3 km
  const far = { pincode: "700016", latitude: 22.6435, longitude: 88.3529 }; // about 10 km

  it("lets the PIN codes decide when there is no limit or a pin is missing", () => {
    expect(labReachesPoint({ ...lab, max_distance_km: null }, far)).toBe(true);
    expect(labReachesPoint(lab, { pincode: "700016" })).toBe(true);
    expect(labReachesPoint({ ...lab, latitude: null, longitude: null }, far)).toBe(true);
    expect(labReachesPoint(lab, null)).toBe(true);
  });

  it("hides the lab beyond its limit, measured from the address pin", () => {
    expect(labReachesPoint(lab, near)).toBe(true);
    expect(labReachesPoint(lab, far)).toBe(false);
    const tooFar = labTooFar(lab, far);
    expect(tooFar?.limitKm).toBe(5);
    expect(tooFar!.km).toBeGreaterThan(9.5);
    expect(labTooFarMessage(tooFar!)).toMatch(/only within 5 km, and this address is about 10 km away/);
  });

  it("is checked at checkout and by create-order before any order is saved", () => {
    expect(evaluateLabServiceability(lab, near)).toEqual({ serviceable: true, reason: null });
    expect(evaluateLabServiceability(lab, far).reason).toBe("distance");
    const source = readFileSync("supabase/functions/create-order/index.ts", "utf8");
    expect(source).toContain("labTooFar(areaLab, addressPoint)");
    expect(source.indexOf('code: "lab_too_far"')).toBeLessThan(source.indexOf('.from("orders")'));
  });
});
