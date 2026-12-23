-- A lab's own distance limit (Partner Lab profile, "Maximum distance"; the owner, 23 Dec
-- 2026), sent by the Partner profile sync. On top of its PIN codes, a lab is hidden from a
-- patient, and create-order refuses the booking (lab_too_far), when the address pin is
-- farther than this in a straight line from the lab's map pin. NULL = no limit: only the
-- PIN codes decide, as before, and so they do when either pin is missing. The rule is in
-- supabase/functions/_shared/service-area.ts (labTooFar).
ALTER TABLE public.diagnostic_centers ADD COLUMN IF NOT EXISTS max_distance_km smallint;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'diagnostic_centers_max_distance_km_range') THEN
    ALTER TABLE public.diagnostic_centers ADD CONSTRAINT diagnostic_centers_max_distance_km_range
      CHECK (max_distance_km IS NULL OR max_distance_km BETWEEN 1 AND 30);
  END IF;
END $$;
