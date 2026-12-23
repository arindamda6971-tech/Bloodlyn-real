import { supabase } from "@/integrations/supabase/client";

/**
 * Missed visits (a sample collector who didn't come on time) push a lab down the lists,
 * and 3 within 7 days pause its new bookings for 48 hours (the database sets
 * diagnostic_centers.paused_until and refuses bookings meanwhile). An Admin suspension
 * (is_active = false) is separate, and so is a lab whose BloodLyn wallet is under its
 * minimum (bookings_on_hold, set by the database until the lab adds money). Patients only
 * ever see "Closed", never why.
 */

export interface LabReliability {
  missedVisits: number;
  pausedUntil: string | null;
}

type LabLike = { is_active?: boolean | null; paused_until?: string | null; bookings_on_hold?: boolean | null };

/** Paused for missed visits right now. */
export const isLabPaused = (lab: LabLike | null | undefined, now = Date.now()): boolean =>
  !!lab?.paused_until && Date.parse(lab.paused_until) > now;

/** Closed: switched off in Admin, paused for missed visits, or its wallet is under the minimum. */
export const isLabClosed = (lab: LabLike | null | undefined, now = Date.now()): boolean =>
  lab?.is_active === false || lab?.bookings_on_hold === true || isLabPaused(lab, now);

const CACHE_MS = 5 * 60 * 1000;
let cache: { at: number; data: Map<string, LabReliability> } | null = null;
let pending: Promise<Map<string, LabReliability>> | null = null;

/** Each lab's missed visits this week (only labs that have some), by vendor id; read at most every 5 minutes. */
export async function fetchLabReliability(): Promise<Map<string, LabReliability>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  if (pending) return pending;
  pending = (async () => {
    try {
      const { data, error } = await (supabase.rpc as unknown as (fn: string) => Promise<{ data: unknown; error: unknown }>)("lab_missed_visit_status");
      if (error || !Array.isArray(data)) return cache?.data ?? new Map();
      const map = new Map<string, LabReliability>();
      for (const row of data as Array<{ vendor_id: string; missed_visits: number | null; paused_until: string | null }>) {
        if (row.vendor_id) map.set(row.vendor_id, { missedVisits: Number(row.missed_visits) || 0, pausedUntil: row.paused_until });
      }
      cache = { at: Date.now(), data: map };
      return map;
    } catch {
      return cache?.data ?? new Map();
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/**
 * The same labs, reliable ones first: no missed visits, then fewer, then paused labs
 * last. Labs that tie keep the order they came in (rating, favourites, ...).
 */
export function rankByReliability<T extends LabLike & { vendor_id?: string | null }>(labs: T[], reliabilityIn: Map<string, LabReliability> | null | undefined, now = Date.now()): T[] {
  // A Map saved to the phone comes back as a plain {} (no .get): treat that as "no data"
  // instead of crashing Home.
  const reliability = reliabilityIn instanceof Map ? reliabilityIn : new Map<string, LabReliability>();
  const score = (lab: T) => {
    if (isLabClosed(lab, now)) return 1_000;
    return lab.vendor_id ? reliability.get(lab.vendor_id)?.missedVisits ?? 0 : 0;
  };
  return labs
    .map((lab, index) => ({ lab, index, s: score(lab) }))
    .sort((a, b) => a.s - b.s || a.index - b.index)
    .map((x) => x.lab);
}
