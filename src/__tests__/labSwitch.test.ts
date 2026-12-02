import { describe, it, expect } from "vitest";
import { findSameTest, labOffers, offerFrom, type LabProduct, type MovableItem, type SwitchLab } from "@/lib/lab-switch";

// The cart's lab closed: the tests move to another lab as that lab's own tests, with its
// own ids and prices (create-order books and prices by id), or the lab isn't offered.

const product = (vendor: string, id: string, name: string, price: number, extra: Partial<LabProduct> = {}): LabProduct => ({
  id,
  vendor_id: vendor,
  name,
  price,
  ...extra,
});

const lab = (id: string, vendor: string, extra: Partial<SwitchLab> = {}): SwitchLab => ({ id, name: `Lab ${id}`, vendor_id: vendor, is_active: true, ...extra });

const cart: MovableItem[] = [
  { id: "apex-hb", name: "Haemoglobin", price: 210, labId: "apex", labName: "Apex Analytics Lab", vendorId: "v-apex", familyMemberId: "mum", kind: "test" },
  { id: "apex-cbc", name: "CBC (Complete Blood Count)", price: 300, labId: "apex", labName: "Apex Analytics Lab", vendorId: "v-apex" },
];

describe("finding the same test at another lab", () => {
  const products = [
    product("v1", "p-iron", "Iron Studies", 500),
    product("v1", "p-cbc", "Complete Blood Count", 250),
    product("v1", "p-hb", "haemoglobin ", 180),
  ];

  it("matches the same name, ignoring case and spaces", () => {
    expect(findSameTest("Haemoglobin", products)?.id).toBe("p-hb");
  });

  it("matches a simplified name, so 'CBC (Complete Blood Count)' finds 'Complete Blood Count'", () => {
    expect(findSameTest("CBC (Complete Blood Count)", products)?.id).toBe("p-cbc");
  });

  it("finds nothing for a test the lab doesn't do", () => {
    expect(findSameTest("Thyroid Profile", products)).toBeNull();
  });
});

describe("moving the cart to another lab", () => {
  it("moves every test as the new lab's own test, keeping who it's for", () => {
    const offer = offerFrom(cart, lab("b", "v-b"), [
      product("v-b", "b-hb", "Haemoglobin", 150, { sample_type: "Blood", fasting_required: false, availability_type: "GENERAL" }),
      product("v-b", "b-cbc", "Complete Blood Count", 280),
    ]);
    expect(offer?.total).toBe(430);
    expect(offer?.items[0]).toMatchObject({
      id: "b-hb",
      name: "Haemoglobin",
      price: 150,
      labId: "b",
      labName: "Lab b",
      vendorId: "v-b",
      familyMemberId: "mum",
      kind: "test",
      sampleType: "Blood",
      availabilityType: "GENERAL",
    });
    expect(offer?.items[1]).toMatchObject({ id: "b-cbc", price: 280, labId: "b" });
  });

  it("isn't offered when the lab lacks one of the tests", () => {
    expect(offerFrom(cart, lab("c", "v-c"), [product("v-c", "c-hb", "Haemoglobin", 150)])).toBeNull();
  });

  it("lists only open labs other than the cart's own, cheapest first", () => {
    const labs = [
      lab("apex", "v-apex"),
      lab("pricey", "v-pricey", { rating: 5 }),
      lab("cheap", "v-cheap", { rating: 3 }),
      lab("closed", "v-closed", { is_active: false }),
      lab("partial", "v-partial"),
    ];
    const all = (vendor: string, hb: number, cbc: number) => [
      product(vendor, `${vendor}-hb`, "Haemoglobin", hb),
      product(vendor, `${vendor}-cbc`, "Complete Blood Count", cbc),
    ];
    const products = [
      ...all("v-apex", 210, 300),
      ...all("v-pricey", 400, 400),
      ...all("v-cheap", 100, 100),
      ...all("v-closed", 50, 50),
      product("v-partial", "partial-hb", "Haemoglobin", 10),
    ];
    expect(labOffers(cart, labs, products, "apex").map((o) => o.lab.id)).toEqual(["cheap", "pricey"]);
  });
});
