import { simplifyTestName } from "@/utils/simplify-test-name";
import { isLabClosed } from "@/lib/lab-reliability";
import { normalizeAvailabilityType, type TestAvailabilityType } from "@/lib/test-availability";

/**
 * Moving the cart's tests to another lab (the cart's lab closed, or the patient prefers
 * another). Each lab sells its own tests under its own ids and prices, and create-order
 * prices and books by those ids, so a test moves as that lab's own test, never as the
 * old one relabelled.
 */

/** A cart item as it moves (CartContext's item without its quantity). */
export interface MovableItem {
  id: string;
  name: string;
  price: number;
  labId?: string;
  labName?: string;
  vendorId?: string;
  familyMemberId?: string;
  category?: string;
  kind?: "test" | "package";
  availabilityType?: TestAvailabilityType;
  availableDays?: string[];
  sampleType?: string;
  preparationRequired?: boolean;
  preparationInstruction?: string;
  fastingRequired?: boolean;
  fastingInstruction?: string;
  reportType?: string;
}

/** A diagnostic centre as the picker shows it. */
export interface SwitchLab {
  id: string;
  name: string;
  vendor_id: string | null;
  is_active?: boolean | null;
  paused_until?: string | null;
  bookings_on_hold?: boolean | null;
  city?: string | null;
  address?: string | null;
  rating?: number | null;
  reviews_count?: number | null;
  logo_url?: string | null;
  home_collection_available?: boolean | null;
}

/** A lab's test (Partner `products` row). */
export interface LabProduct {
  id: string;
  vendor_id: string;
  name?: string | null;
  product_name?: string | null;
  price: number | string | null;
  category?: string | null;
  availability_type?: string | null;
  available_days?: string[] | null;
  sample_type?: string | null;
  preparation_required?: boolean | null;
  preparation_instruction?: string | null;
  fasting_required?: boolean | null;
  fasting_instruction?: string | null;
  report_type?: string | null;
}

export interface LabOffer {
  lab: SwitchLab;
  /** The cart's tests as this lab's own tests, in cart order. */
  items: MovableItem[];
  total: number;
}

const norm = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const productName = (p: LabProduct) => (p.name || p.product_name || "").trim();

/**
 * This lab's test that is the same as `name`: the same name first (also once simplified,
 * "CBC (Complete Blood Count)" = "Complete Blood Count"), then one name inside the other.
 */
export function findSameTest(name: string, products: LabProduct[]): LabProduct | null {
  const target = norm(name);
  const simple = norm(simplifyTestName(name));
  const named = products.filter((p) => productName(p));
  return (
    named.find((p) => norm(productName(p)) === target) ??
    named.find((p) => simple && norm(simplifyTestName(productName(p))) === simple) ??
    named.find((p) => {
      const n = norm(productName(p));
      return n.length >= 3 && target.length >= 3 && (n.includes(target) || target.includes(n));
    }) ??
    null
  );
}

/** What moving the cart to this lab gives: every test there, or nothing when one is missing. */
export function offerFrom(cart: MovableItem[], lab: SwitchLab, products: LabProduct[]): LabOffer | null {
  if (cart.length === 0) return null;
  const items: MovableItem[] = [];
  for (const item of cart) {
    const p = findSameTest(item.name, products);
    if (!p) return null;
    const category = p.category || item.category;
    items.push({
      id: p.id,
      name: productName(p),
      price: Number(p.price) || 0,
      labId: lab.id,
      labName: lab.name,
      vendorId: lab.vendor_id || undefined,
      familyMemberId: item.familyMemberId,
      category: category || undefined,
      kind: item.kind ?? (category === "Health Packages" ? "package" : "test"),
      availabilityType: normalizeAvailabilityType(p.availability_type),
      availableDays: p.available_days || undefined,
      sampleType: p.sample_type || undefined,
      preparationRequired: p.preparation_required || false,
      preparationInstruction: p.preparation_instruction || undefined,
      fastingRequired: p.fasting_required || false,
      fastingInstruction: p.fasting_instruction || undefined,
      reportType: p.report_type || undefined,
    });
  }
  return { lab, items, total: items.reduce((sum, i) => sum + i.price, 0) };
}

/**
 * The labs the cart can move to: open, not the cart's own lab, with every test in the
 * cart. Cheapest first; the better rated first at the same price.
 */
export function labOffers(cart: MovableItem[], labs: SwitchLab[], products: LabProduct[], excludeLabId?: string | null): LabOffer[] {
  const byVendor = new Map<string, LabProduct[]>();
  for (const p of products) {
    if (!byVendor.has(p.vendor_id)) byVendor.set(p.vendor_id, []);
    byVendor.get(p.vendor_id)!.push(p);
  }
  return labs
    .filter((lab) => !isLabClosed(lab) && lab.id !== excludeLabId && !!lab.vendor_id)
    .map((lab) => offerFrom(cart, lab, byVendor.get(lab.vendor_id!) ?? []))
    .filter((offer): offer is LabOffer => offer !== null)
    .sort((a, b) => a.total - b.total || (b.lab.rating ?? 0) - (a.lab.rating ?? 0));
}
