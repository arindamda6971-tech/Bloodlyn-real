import { collectionAddressProblem } from "@/lib/addressCheck";
import { isCompleteCollectionAddress } from "@/lib/service-pincode";

/** A saved address as the home BP and ECG screens show it. */
export interface VisitAddress {
  id: string;
  type: string;
  fullAddress: string;
  pincode: string;
  /** What a collector would still need to find it ("Add a landmark…"), or null when it's fine. */
  problem: string | null;
}

interface AddressRow {
  id: string;
  type?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
}

/** The patient's saved addresses, without the ones Saved Addresses hides too. */
export const toVisitAddresses = (rows: AddressRow[]): VisitAddress[] =>
  rows.filter(isCompleteCollectionAddress).map((a) => ({
    id: a.id,
    type: a.type || "Home",
    fullAddress: [a.address_line1, a.address_line2, a.city, a.state, a.pincode].filter(Boolean).join(", "),
    pincode: String(a.pincode).trim(),
    problem: collectionAddressProblem(a),
  }));

/**
 * The address to visit without asking: a findable one at the patient's own PIN, or the first
 * findable one when no PIN is set. Null = ask, so nobody is sent to the wrong place.
 */
export const addressToVisit = (addresses: VisitAddress[], pincode: string | null): VisitAddress | null =>
  addresses.find((a) => !a.problem && (!pincode || a.pincode === pincode)) ?? null;
