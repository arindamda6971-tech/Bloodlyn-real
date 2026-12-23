import { useContext, useMemo } from "react";
import AddressContext from "@/contexts/AddressContext";
import { patientPoint, type Point } from "@/lib/lab-nearby";

/**
 * Where the patient is, for "2.4 km away": the GPS pin of their default (else another)
 * saved address at the PIN being browsed. null until an address has a pin. Reads the
 * context directly so a screen outside AddressProvider (tests, previews) just gets null.
 */
export function usePatientPoint(pincode: string | null | undefined): Point | null {
  const ctx = useContext(AddressContext);
  const addresses = ctx?.addresses;
  const defaultId = ctx?.defaultAddressId ?? null;
  return useMemo(() => (addresses ? patientPoint(addresses, defaultId, pincode) : null), [addresses, defaultId, pincode]);
}
