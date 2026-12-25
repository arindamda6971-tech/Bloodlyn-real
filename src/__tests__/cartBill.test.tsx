import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { cartBill, labPriceFor, orderFeeLines } from "@/lib/cart-bill";
import BillLines, { BillTotal } from "@/components/booking/BillLines";
import { bookingCharges } from "../../supabase/functions/_shared/order-charges";
import { calculateDeliveryFee } from "@/lib/delivery-fee";

const LAB = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const rules = [
  { min_mrp: 0, max_mrp: 499, fee: 50 },
  { min_mrp: 500, max_mrp: null, fee: 20 },
];
const base = { subtotal: 200, labId: LAB, feeRules: rules as unknown, platformFee: 30 as number | null };

describe("what the cart comes to", () => {
  it("adds the lab's home visit fee and the platform fee", () => {
    expect(cartBill(base)).toMatchObject({ items: 200, homeVisit: { state: "known", fee: 50 }, platformFee: 30, total: 280 });
  });

  it("knows that a lab without rules has no fee", () => {
    expect(cartBill({ ...base, feeRules: null })).toMatchObject({ homeVisit: { state: "known", fee: 0 }, total: 230 });
  });

  it("never takes a fee it doesn't know for a free one", () => {
    expect(cartBill({ ...base, feeRules: undefined, feesLoading: true })).toMatchObject({ homeVisit: { state: "loading" }, total: null });
    expect(cartBill({ ...base, feeRules: undefined })).toMatchObject({ homeVisit: { state: "unknown" }, total: null });
    expect(cartBill({ ...base, labId: null })).toMatchObject({ homeVisit: { state: "no-lab" }, total: null });
    expect(cartBill({ ...base, platformFee: null, platformFeeLoading: true })).toMatchObject({ platformFeeLoading: true, total: null });
  });

  it("has no home visit fee for a consultation", () => {
    expect(cartBill({ ...base, labId: "physio-service", feeRules: undefined })).toMatchObject({ homeVisit: { state: "none" }, total: 230 });
    expect(cartBill({ ...base, labId: null, consultation: true, feeRules: undefined })).toMatchObject({ homeVisit: { state: "none" }, total: 230 });
  });

  it("comes to what the server charges, with and without an offer", () => {
    for (const [subtotal, discount, freeVisit] of [[200, 0, false], [650, 0, false], [600, 150, false], [499, 0, true], [100, 300, false]] as const) {
      const server = bookingCharges({
        isDoctorOnly: false,
        subtotal,
        discount,
        collectionFee: freeVisit ? 0 : calculateDeliveryFee(rules, subtotal),
        platformFee: 30,
      });
      const bill = cartBill({ ...base, subtotal, discount, freeVisit });
      expect(bill.total).toBe(server.total);
      expect(bill.visitFee).toBe(server.collectionFee);
    }
  });
});

describe("the bill on the page", () => {
  const show = (over: Partial<Parameters<typeof cartBill>[0]>) => {
    const bill = cartBill({ ...base, ...over });
    render(<><BillLines bill={bill} /><p data-testid="bar"><BillTotal bill={bill} /></p></>);
  };

  it("shows the four lines, and the bar shows the same total", () => {
    show({});
    for (const [label, value] of [["Tests", "₹200"], ["Home visit", "₹50"], ["Platform fee", "₹30"], ["Total", "₹280"]]) {
      expect(screen.getByText(label).nextSibling).toHaveTextContent(value);
    }
    expect(screen.getByTestId("bar")).toHaveTextContent("₹280");
  });

  it("says '+ fees' while a fee isn't known, never Free or ₹0", () => {
    show({ feeRules: undefined, platformFee: null });
    expect(screen.getByTestId("bar")).toHaveTextContent("₹200 + fees");
    expect(screen.queryByText("Free")).toBeNull();
    expect(screen.queryByText("₹0")).toBeNull();
  });

  it("waits for a lab before it speaks of a home visit fee", () => {
    show({ labId: null });
    expect(screen.getByText("Home visit fee:").nextSibling).toHaveTextContent("shown after you choose a lab");
  });
});

describe("a lab's own price on step 2", () => {
  // The lab's saved list holds plain names; its tests with prices come after them.
  const tests = ["CBC with ESR", "CBC", { test_name: "cbc with esr", price: 400 }, { test_name: "cbc", price: 250 }, { test_name: "thyroid profile", price: 0 }];

  it("takes the test of the same name, not the first one that looks like it", () => {
    expect(labPriceFor(tests, "CBC")).toBe(250);
    expect(labPriceFor(tests, "CBC with ESR and smear")).toBe(400);
  });

  it("is ₹0 when the lab has no price for it", () => {
    expect(labPriceFor(tests, "Thyroid Profile")).toBe(0);
    expect(labPriceFor(["CBC"], "CBC")).toBe(0);
    expect(labPriceFor(null, "CBC")).toBe(0);
  });
});

describe("the charges on the order page", () => {
  const order = { total: 280, subtotal: 200, discount: 0, collection_fee: 50, platform_fee: 30 };

  it("names each charge, and leaves out one that is ₹0", () => {
    expect(orderFeeLines(order, false)).toEqual([{ label: "Home collection", amount: 50 }, { label: "Platform fee", amount: 30 }]);
    expect(orderFeeLines({ ...order, total: 230, collection_fee: 0 }, false)).toEqual([{ label: "Platform fee", amount: 30 }]);
    expect(orderFeeLines({ ...order, total: 260, discount: 20 }, false)).toHaveLength(2);
    expect(orderFeeLines({ ...order, total: 200, collection_fee: 0, platform_fee: 0 }, false)).toEqual([]);
  });

  it("keeps one line for an older order without the two amounts", () => {
    expect(orderFeeLines({ ...order, collection_fee: null, platform_fee: null }, false)).toEqual([{ label: "Home collection & other charges", amount: 80 }]);
  });

  it("never speaks of home collection on a doctor booking", () => {
    expect(orderFeeLines({ total: 430, subtotal: 400, collection_fee: null, platform_fee: null }, true)).toEqual([{ label: "Platform fee", amount: 30 }]);
  });
});
