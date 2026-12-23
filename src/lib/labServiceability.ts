import { labServesPincode, labTooFar } from "@/hooks/useUserPincode";
import { isLabClosed } from "@/lib/lab-reliability";

type CoordinateLike = {
  latitude?: number | null;
  longitude?: number | null;
};

type AddressLike = CoordinateLike & {
  pincode?: string | null;
};

type LabLike = CoordinateLike & {
  pincode?: string | null;
  service_pincodes?: unknown;
  max_distance_km?: number | string | null;
  is_active?: boolean | null;
  paused_until?: string | null;
  bookings_on_hold?: boolean | null;
};

const toRadians = (value: number) => (value * Math.PI) / 180;

export const calculateDistanceKm = (
  from: Pick<CoordinateLike, "latitude" | "longitude">,
  to: Pick<CoordinateLike, "latitude" | "longitude">
) => {
  const earthRadiusKm = 6371;
  const latDelta = toRadians((to.latitude ?? 0) - (from.latitude ?? 0));
  const lonDelta = toRadians((to.longitude ?? 0) - (from.longitude ?? 0));
  const fromLat = toRadians(from.latitude ?? 0);
  const toLat = toRadians(to.latitude ?? 0);

  const a =
    Math.sin(latDelta / 2) ** 2 +
    Math.cos(fromLat) * Math.cos(toLat) * Math.sin(lonDelta / 2) ** 2;

  return 2 * earthRadiusKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export const evaluateLabServiceability = (
  lab: LabLike | null | undefined,
  address: AddressLike | null | undefined,
): { serviceable: boolean; reason: "missing-lab" | "inactive" | "pincode" | "distance" | null; tooFar?: { km: number; limitKm: number } } => {
  if (!lab) return { serviceable: false, reason: "missing-lab" };
  if (isLabClosed(lab)) return { serviceable: false, reason: "inactive" };

  const addressPincode = address?.pincode?.trim() || null;
  if (addressPincode && !labServesPincode(lab, addressPincode)) {
    return { serviceable: false, reason: "pincode" };
  }

  // The lab's own distance limit, from the address pin (the same rule create-order uses).
  const tooFar = labTooFar(lab, address);
  if (tooFar) return { serviceable: false, reason: "distance", tooFar };

  return { serviceable: true, reason: null };
};
