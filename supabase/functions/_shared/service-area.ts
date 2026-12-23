// Shared by the app (via src/hooks/useUserPincode.ts) and create-order, so the
// screens and the server always agree on which labs collect where.

/**
 * Returns true if a lab collects samples in the given user pincode.
 * A lab serves its own pincode plus every pincode in its service_pincodes list
 * (set on the Partner portal), the same rule LocationCheckScreen and
 * LocationChip use to say a PIN is serviceable. A lab with neither is hidden.
 * If userPincode is null (no address yet), all labs pass through (no regression).
 */
export const labServesPincode = (
  lab: { pincode?: string | null; service_pincodes?: unknown } | null | undefined,
  userPincode: string | null,
): boolean => {
  if (!userPincode) return true;
  if (!lab) return false;
  const list = Array.isArray(lab.service_pincodes)
    ? (lab.service_pincodes as unknown[]).map((p) => String(p).trim())
    : [];
  if (list.includes(userPincode)) return true;
  // The lab's own pincode field. Supports comma/space/semicolon-separated
  // values (some vendors store multiple pincodes in a single text column).
  const raw = (lab.pincode || "").trim();
  if (!raw) return false;
  const pins = raw.split(/[,;\s]+/).map((p) => p.trim()).filter(Boolean);
  return pins.includes(userPincode);
};

/** The farthest distance limit a lab can pick (Partner Lab profile), in km. */
export const MAX_LAB_DISTANCE_KM = 30;

type MapPoint = { latitude: number; longitude: number };

/** A real map pin from a row with latitude/longitude, or null (missing, 0,0 or out of range). */
const mapPointOf = (row: unknown): MapPoint | null => {
  const r = row as { latitude?: unknown; longitude?: unknown } | null | undefined;
  if (!r || r.latitude == null || r.longitude == null || r.latitude === "" || r.longitude === "") return null;
  const latitude = Number(r.latitude);
  const longitude = Number(r.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if ((latitude === 0 && longitude === 0) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
};

/** Straight-line kilometres between two map pins. */
export const straightLineKm = (a: MapPoint, b: MapPoint): number => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

/** The lab's own distance limit in km (Partner Lab profile), or null when it set none. */
export const labDistanceLimitKm = (lab: unknown): number | null => {
  const raw = (lab as { max_distance_km?: unknown } | null | undefined)?.max_distance_km;
  if (raw == null || raw === "") return null;
  const km = Number(raw);
  return Number.isFinite(km) && km >= 1 && km <= MAX_LAB_DISTANCE_KM ? km : null;
};

/**
 * Like a restaurant's delivery distance: on top of its PIN codes a lab may say how far its
 * collectors go. Measured in a straight line from the lab's map pin to the address pin (for
 * a booking, the pin saved with that booking's address, which the lab sees on the order).
 * With no limit, or no pin on either side, only the PIN codes decide. Returns how far the
 * address is when it is beyond the limit, else null.
 */
export const labTooFar = (lab: unknown, address: unknown): { km: number; limitKm: number } | null => {
  const limitKm = labDistanceLimitKm(lab);
  if (limitKm == null) return null;
  const from = mapPointOf(address);
  const to = mapPointOf(lab);
  if (!from || !to) return null;
  const km = straightLineKm(from, to);
  return km > limitKm ? { km, limitKm } : null;
};

/** True unless the address is beyond the lab's own distance limit. */
export const labReachesPoint = (lab: unknown, address: unknown): boolean => labTooFar(lab, address) === null;

/** The same words on the checkout screen and from create-order. */
export const labTooFarMessage = (tooFar: { km: number; limitKm: number }): string =>
  `This lab collects only within ${tooFar.limitKm} km, and this address is about ${Math.round(tooFar.km * 10) / 10} km away. Please choose another lab.`;
