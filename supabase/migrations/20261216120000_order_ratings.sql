-- A patient rates a finished booking: the lab, and the sample collector (service partner
-- for BP/ECG) who came. One tap each, 1 to 5 stars, once, never changed; for 1 or 2 stars
-- the patient may say what went wrong (the note).
--
-- The lab's profile stars ("★ 4.5 (2)") are the average of its patients' real ratings,
-- worked out here each time one arrives; the lab portal hears of each rating through the
-- lab alert outbox (kind 'rated'), which the booking watchdog delivers with retries, so
-- the lab's bell, the lab phone app and the collector's own stars all follow.

-- ─── 1. The ratings on the order ──────────────────────────────────────────────────────
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS lab_rating smallint,
  ADD COLUMN IF NOT EXISTS lab_rating_note text,
  ADD COLUMN IF NOT EXISTS lab_rated_at timestamptz,
  ADD COLUMN IF NOT EXISTS collector_rating smallint,
  ADD COLUMN IF NOT EXISTS collector_rating_note text,
  ADD COLUMN IF NOT EXISTS collector_rated_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_lab_rating_range') THEN
    ALTER TABLE public.orders ADD CONSTRAINT orders_lab_rating_range CHECK (lab_rating IS NULL OR lab_rating BETWEEN 1 AND 5);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_collector_rating_range') THEN
    ALTER TABLE public.orders ADD CONSTRAINT orders_collector_rating_range CHECK (collector_rating IS NULL OR collector_rating BETWEEN 1 AND 5);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_rating_notes_length') THEN
    ALTER TABLE public.orders ADD CONSTRAINT orders_rating_notes_length CHECK (
      (lab_rating_note IS NULL OR char_length(lab_rating_note) <= 300)
      AND (collector_rating_note IS NULL OR char_length(collector_rating_note) <= 300));
  END IF;
END $$;

-- ─── 2. Who may rate what ─────────────────────────────────────────────────────────────
-- The app writes the rating straight onto the patient's own order (the orders update
-- policy keeps it to their own). This says when: only a finished lab-test or BP/ECG
-- booking, the collector only when one was assigned, each once. The time is the
-- database's, never the phone's.
CREATE OR REPLACE FUNCTION public.guard_order_ratings()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_app boolean := current_user IN ('authenticated', 'anon');
  v_finished boolean := lower(coalesce(OLD.status, '')) IN ('report_ready', 'report_delivered', 'completed', 'checked');
  v_doctor boolean := public.is_doctor_order(OLD.test_name, OLD.order_number);
BEGIN
  IF NEW.lab_rating IS DISTINCT FROM OLD.lab_rating
     OR NEW.lab_rating_note IS DISTINCT FROM OLD.lab_rating_note
     OR NEW.lab_rated_at IS DISTINCT FROM OLD.lab_rated_at THEN
    IF v_app AND (OLD.lab_rating IS NOT NULL OR NEW.lab_rating IS NULL OR NOT v_finished OR v_doctor) THEN
      RAISE EXCEPTION 'This booking can''t be rated' USING ERRCODE = '42501', DETAIL = 'rating_not_allowed';
    END IF;
    NEW.lab_rating_note := nullif(left(btrim(coalesce(NEW.lab_rating_note, '')), 300), '');
    NEW.lab_rated_at := CASE WHEN NEW.lab_rating IS NULL THEN NULL ELSE coalesce(OLD.lab_rated_at, now()) END;
  END IF;

  IF NEW.collector_rating IS DISTINCT FROM OLD.collector_rating
     OR NEW.collector_rating_note IS DISTINCT FROM OLD.collector_rating_note
     OR NEW.collector_rated_at IS DISTINCT FROM OLD.collector_rated_at THEN
    IF v_app AND (OLD.collector_rating IS NOT NULL OR NEW.collector_rating IS NULL OR NOT v_finished OR v_doctor
                  OR btrim(coalesce(OLD.delivery_partner_name, '')) = '') THEN
      RAISE EXCEPTION 'This booking can''t be rated' USING ERRCODE = '42501', DETAIL = 'rating_not_allowed';
    END IF;
    NEW.collector_rating_note := nullif(left(btrim(coalesce(NEW.collector_rating_note, '')), 300), '');
    NEW.collector_rated_at := CASE WHEN NEW.collector_rating IS NULL THEN NULL ELSE coalesce(OLD.collector_rated_at, now()) END;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS guard_order_ratings ON public.orders;
CREATE TRIGGER guard_order_ratings
  BEFORE UPDATE OF lab_rating, lab_rating_note, lab_rated_at, collector_rating, collector_rating_note, collector_rated_at
  ON public.orders FOR EACH ROW EXECUTE FUNCTION public.guard_order_ratings();

-- ─── 3. The lab's profile stars: real ratings only ───────────────────────────────────
-- diagnostic_centers.rating / reviews_count were typed in (one lab showed 4.75 from 950
-- reviews nobody wrote). From now on they are the average and count of real ratings;
-- a lab with none shows "New" in the app (rating 0, count 0).
CREATE OR REPLACE FUNCTION public.refresh_lab_rating(_vendor uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.diagnostic_centers dc
  SET rating = coalesce(r.average, 0), reviews_count = r.ratings
  FROM (
    SELECT round(avg(o.lab_rating)::numeric, 1) AS average, count(*)::integer AS ratings
    FROM public.orders o
    WHERE o.vendor_id = _vendor AND o.lab_rating IS NOT NULL
  ) r
  WHERE coalesce(dc.vendor_id, dc.id) = _vendor;
$$;
REVOKE ALL ON FUNCTION public.refresh_lab_rating(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_lab_rating(uuid) TO service_role;

-- Every lab's stars from real ratings. None exist yet, so every lab starts at "New";
-- safe to run again later, as it never drops a real rating.
WITH real AS (
  SELECT dc.id,
         coalesce(round(avg(o.lab_rating)::numeric, 1), 0) AS average,
         count(o.lab_rating)::integer AS ratings
  FROM public.diagnostic_centers dc
  LEFT JOIN public.orders o ON o.vendor_id = coalesce(dc.vendor_id, dc.id) AND o.lab_rating IS NOT NULL
  GROUP BY dc.id
)
UPDATE public.diagnostic_centers dc
SET rating = real.average, reviews_count = real.ratings
FROM real
WHERE real.id = dc.id
  AND (dc.rating IS DISTINCT FROM real.average OR dc.reviews_count IS DISTINCT FROM real.ratings);

-- ─── 4. The lab portal hears of each rating ──────────────────────────────────────────
ALTER TABLE public.lab_alert_outbox DROP CONSTRAINT IF EXISTS lab_alert_outbox_kind_check;
ALTER TABLE public.lab_alert_outbox ADD CONSTRAINT lab_alert_outbox_kind_check CHECK (kind IN (
  'remind_accept', 'remind_accept_urgent', 'remind_assign', 'remind_assign_urgent',
  'released', 'patient_cancelled', 'patient_moved', 'missed_visit',
  'move_accepted', 'move_declined', 'dispute_decided', 'rated'
));

CREATE OR REPLACE FUNCTION public.record_order_rating()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_lab boolean := NEW.lab_rating IS NOT NULL AND OLD.lab_rating IS NULL;
  v_collector boolean := NEW.collector_rating IS NOT NULL AND OLD.collector_rating IS NULL;
  v_which text;
BEGIN
  IF NOT (v_lab OR v_collector) OR NEW.vendor_id IS NULL THEN
    RETURN NULL;
  END IF;
  v_which := CASE WHEN v_lab AND v_collector THEN 'both' WHEN v_lab THEN 'lab' ELSE 'collector' END;
  -- A rating must never fail because a side effect did: it is saved either way.
  BEGIN
    IF v_lab THEN
      PERFORM public.refresh_lab_rating(NEW.vendor_id);
    END IF;
    INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload)
    VALUES (NEW.id, NEW.vendor_id, 'rated', 'rated:' || v_which || ':' || NEW.id, jsonb_build_object(
      'which', v_which,
      'lab_rating', NEW.lab_rating, 'lab_rating_note', NEW.lab_rating_note,
      'collector_rating', NEW.collector_rating, 'collector_rating_note', NEW.collector_rating_note,
      'collector', NEW.delivery_partner_name, 'order_number', NEW.order_number, 'test_name', NEW.test_name,
      'scheduled_date', NEW.scheduled_date, 'scheduled_time_slot', NEW.scheduled_time_slot))
    ON CONFLICT (dedupe_key) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'record_order_rating skipped for order %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.record_order_rating() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS record_order_rating ON public.orders;
CREATE TRIGGER record_order_rating
  AFTER UPDATE OF lab_rating, collector_rating ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.record_order_rating();
