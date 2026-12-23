-- The rules for missed home visits, strikes and late orders, set by hand in Admin → Lab
-- Performance → Settings (the owner, 23 Dec 2026). They were fixed in code: 3 missed visits
-- within 7 days pause a lab's new bookings for 48 hours. The row starts with those same
-- numbers, so nothing changes by applying this.
--
-- A change counts from the next missed visit: pauses already given run to their end, and a
-- lab isn't paused by the change itself.

-- ─── 1. The rules: one row ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.lab_rules (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Missed home visits: this many within this many days pause new bookings for these hours.
  pause_on boolean NOT NULL DEFAULT true,
  missed_visit_limit integer NOT NULL DEFAULT 3 CHECK (missed_visit_limit BETWEEN 1 AND 20),
  missed_visit_days integer NOT NULL DEFAULT 7 CHECK (missed_visit_days BETWEEN 1 AND 90),
  pause_hours integer NOT NULL DEFAULT 48 CHECK (pause_hours BETWEEN 1 AND 720),
  -- This many pauses within this many days: Admin reviews the lab.
  review_pauses integer NOT NULL DEFAULT 2 CHECK (review_pauses BETWEEN 1 AND 10),
  review_days integer NOT NULL DEFAULT 30 CHECK (review_days BETWEEN 1 AND 90),
  -- Strikes (kept in the Admin project): this many within this many days need a review.
  strike_limit integer NOT NULL DEFAULT 3 CHECK (strike_limit BETWEEN 2 AND 10),
  strike_days integer NOT NULL DEFAULT 7 CHECK (strike_days BETWEEN 1 AND 90),
  -- When Admin lists an order as late, in hours.
  accept_hours integer NOT NULL DEFAULT 2 CHECK (accept_hours BETWEEN 1 AND 72),
  collect_hours integer NOT NULL DEFAULT 1 CHECK (collect_hours BETWEEN 1 AND 72),
  asap_hours integer NOT NULL DEFAULT 3 CHECK (asap_hours BETWEEN 1 AND 72),
  report_grace_hours integer NOT NULL DEFAULT 2 CHECK (report_grace_hours BETWEEN 0 AND 72),
  default_report_hours integer NOT NULL DEFAULT 24 CHECK (default_report_hours BETWEEN 1 AND 720),
  updated_at timestamptz,
  updated_by text
);
INSERT INTO public.lab_rules (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.lab_rules ENABLE ROW LEVEL SECURITY; -- server only
REVOKE ALL ON public.lab_rules FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lab_rules TO service_role;

/** Saves the rules Admin sent; one left out stays as it is. A number out of range is refused by the table. */
CREATE OR REPLACE FUNCTION public.lab_rules_save(_rules jsonb, _by text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.lab_rules;
BEGIN
  IF _rules IS NULL OR jsonb_typeof(_rules) <> 'object' THEN
    RAISE EXCEPTION 'Send the rules to save' USING ERRCODE = '22023';
  END IF;
  UPDATE public.lab_rules l SET
    pause_on = coalesce((_rules ->> 'pause_on')::boolean, l.pause_on),
    missed_visit_limit = coalesce((_rules ->> 'missed_visit_limit')::integer, l.missed_visit_limit),
    missed_visit_days = coalesce((_rules ->> 'missed_visit_days')::integer, l.missed_visit_days),
    pause_hours = coalesce((_rules ->> 'pause_hours')::integer, l.pause_hours),
    review_pauses = coalesce((_rules ->> 'review_pauses')::integer, l.review_pauses),
    review_days = coalesce((_rules ->> 'review_days')::integer, l.review_days),
    strike_limit = coalesce((_rules ->> 'strike_limit')::integer, l.strike_limit),
    strike_days = coalesce((_rules ->> 'strike_days')::integer, l.strike_days),
    accept_hours = coalesce((_rules ->> 'accept_hours')::integer, l.accept_hours),
    collect_hours = coalesce((_rules ->> 'collect_hours')::integer, l.collect_hours),
    asap_hours = coalesce((_rules ->> 'asap_hours')::integer, l.asap_hours),
    report_grace_hours = coalesce((_rules ->> 'report_grace_hours')::integer, l.report_grace_hours),
    default_report_hours = coalesce((_rules ->> 'default_report_hours')::integer, l.default_report_hours),
    updated_at = now(),
    updated_by = left(_by, 200)
  WHERE l.id
  RETURNING * INTO r;
  RETURN to_jsonb(r) - 'id';
END $$;
REVOKE ALL ON FUNCTION public.lab_rules_save(jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lab_rules_save(jsonb, text) TO service_role;

-- ─── 2. The pause keeps the rule it was given under ────────────────────────────────────
-- So a dispute decided after a change is still judged by the rule of that day (NULL: the
-- first rule, 3 within 7 days).
ALTER TABLE public.lab_booking_pauses
  ADD COLUMN IF NOT EXISTS rule_visits integer,
  ADD COLUMN IF NOT EXISTS rule_days integer;

-- ─── 3. The same functions as in 20261215090000, reading the rules ─────────────────────
CREATE OR REPLACE FUNCTION public.lab_missed_visits_counting(_vendor uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::integer FROM public.no_show_deliveries d
  WHERE d.vendor_id = _vendor
    AND d.excluded_at IS NULL
    AND d.reported_at > greatest(
      now() - make_interval(days => coalesce((SELECT r.missed_visit_days FROM public.lab_rules r WHERE r.id), 7)),
      coalesce((SELECT max(p.starts_at) FROM public.lab_booking_pauses p
                WHERE p.vendor_id = _vendor AND p.lifted_at IS NULL), '-infinity'::timestamptz));
$$;
REVOKE ALL ON FUNCTION public.lab_missed_visits_counting(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pause_lab_after_missed_visits()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_rules public.lab_rules;
  v_count integer;
  v_until timestamptz;
BEGIN
  IF NEW.vendor_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO v_rules FROM public.lab_rules WHERE id;
  IF NOT coalesce(v_rules.pause_on, true) THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.lab_booking_pauses WHERE vendor_id = NEW.vendor_id AND ends_at > now()) THEN RETURN NEW; END IF;
  v_count := public.lab_missed_visits_counting(NEW.vendor_id);
  IF v_count >= coalesce(v_rules.missed_visit_limit, 3) THEN
    v_until := now() + make_interval(hours => coalesce(v_rules.pause_hours, 48));
    INSERT INTO public.lab_booking_pauses (vendor_id, missed_visits, starts_at, ends_at, rule_visits, rule_days)
    VALUES (NEW.vendor_id, v_count, now(), v_until, coalesce(v_rules.missed_visit_limit, 3), coalesce(v_rules.missed_visit_days, 7));
    UPDATE public.diagnostic_centers SET paused_until = v_until WHERE vendor_id = NEW.vendor_id OR id = NEW.vendor_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.pause_lab_after_missed_visits() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.lab_missed_visit_status(_vendor_ids uuid[] DEFAULT NULL)
RETURNS TABLE (vendor_id uuid, missed_visits integer, paused_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH labs AS (
    SELECT DISTINCT d.vendor_id FROM public.no_show_deliveries d
    WHERE d.vendor_id IS NOT NULL AND d.excluded_at IS NULL
      AND d.reported_at > now() - make_interval(days => coalesce((SELECT r.missed_visit_days FROM public.lab_rules r WHERE r.id), 7))
    UNION
    SELECT p.vendor_id FROM public.lab_booking_pauses p WHERE p.ends_at > now()
  )
  SELECT l.vendor_id,
         public.lab_missed_visits_counting(l.vendor_id),
         (SELECT max(p.ends_at) FROM public.lab_booking_pauses p WHERE p.vendor_id = l.vendor_id AND p.ends_at > now())
  FROM labs l
  WHERE _vendor_ids IS NULL OR l.vendor_id = ANY(_vendor_ids);
$$;
REVOKE ALL ON FUNCTION public.lab_missed_visit_status(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lab_missed_visit_status(uuid[]) TO anon, authenticated, service_role;

-- For the lab's own portal: its count, its pause and the rules it is held to, in one read.
-- Counts and rules only, as lab_missed_visit_status above, so any caller may read it.
CREATE OR REPLACE FUNCTION public.lab_missed_visit_standing(_vendor uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'missed_visits', public.lab_missed_visits_counting(_vendor),
    'pause', (SELECT jsonb_build_object(
        'starts_at', p.starts_at, 'ends_at', p.ends_at, 'missed_visits', p.missed_visits, 'days', coalesce(p.rule_days, 7))
      FROM public.lab_booking_pauses p
      WHERE p.vendor_id = _vendor AND p.ends_at > now() ORDER BY p.ends_at DESC LIMIT 1),
    'rules', (SELECT jsonb_build_object(
        'pause_on', r.pause_on, 'limit', r.missed_visit_limit, 'days', r.missed_visit_days, 'pause_hours', r.pause_hours,
        'review_pauses', r.review_pauses, 'review_days', r.review_days, 'report_grace_hours', r.report_grace_hours)
      FROM public.lab_rules r WHERE r.id));
$$;
REVOKE ALL ON FUNCTION public.lab_missed_visit_standing(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lab_missed_visit_standing(uuid) TO anon, authenticated, service_role;

-- BloodLyn's team, from the SQL editor. Upheld: the report stops counting, and a pause it
-- helped cause ends now unless enough other counted missed visits stood behind it.
CREATE OR REPLACE FUNCTION public.decide_missed_visit_dispute(_dispute_id uuid, _upheld boolean, _note text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_dispute public.missed_visit_disputes;
  v_note text := nullif(left(btrim(coalesce(_note, '')), 500), '');
  v_pause public.lab_booking_pauses;
  v_since timestamptz;
  v_left integer;
  v_lifted boolean := false;
BEGIN
  IF _upheld IS NULL THEN
    RAISE EXCEPTION 'Say true (upheld) or false (not upheld)' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_dispute FROM public.missed_visit_disputes WHERE id = _dispute_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispute not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_dispute.status <> 'open' THEN
    RETURN 'Already decided: ' || v_dispute.status;
  END IF;

  UPDATE public.missed_visit_disputes
  SET status = CASE WHEN _upheld THEN 'upheld' ELSE 'rejected' END, decided_at = now(), decision_note = v_note
  WHERE id = _dispute_id;

  IF _upheld THEN
    UPDATE public.no_show_deliveries SET excluded_at = now(), excluded_reason = 'Dispute upheld'
    WHERE order_id = v_dispute.order_id;

    FOR v_pause IN
      SELECT * FROM public.lab_booking_pauses
      WHERE vendor_id = v_dispute.vendor_id AND ends_at > now() AND lifted_at IS NULL
      ORDER BY starts_at FOR UPDATE
    LOOP
      SELECT max(p.starts_at) INTO v_since FROM public.lab_booking_pauses p
      WHERE p.vendor_id = v_pause.vendor_id AND p.starts_at < v_pause.starts_at AND p.lifted_at IS NULL;
      SELECT count(*) INTO v_left FROM public.no_show_deliveries d
      WHERE d.vendor_id = v_pause.vendor_id
        AND d.excluded_at IS NULL
        AND d.reported_at <= v_pause.starts_at
        AND d.reported_at > greatest(v_pause.starts_at - make_interval(days => coalesce(v_pause.rule_days, 7)), coalesce(v_since, '-infinity'::timestamptz));
      IF v_left < coalesce(v_pause.rule_visits, 3) THEN
        UPDATE public.lab_booking_pauses SET ends_at = now(), lifted_at = now(), lifted_reason = 'Dispute upheld'
        WHERE id = v_pause.id;
        v_lifted := true;
      END IF;
    END LOOP;

    IF v_lifted THEN
      UPDATE public.diagnostic_centers
      SET paused_until = (SELECT max(ends_at) FROM public.lab_booking_pauses WHERE vendor_id = v_dispute.vendor_id AND ends_at > now())
      WHERE vendor_id = v_dispute.vendor_id OR id = v_dispute.vendor_id;
    END IF;
  END IF;

  INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload)
  VALUES (v_dispute.order_id, v_dispute.vendor_id, 'dispute_decided', 'dispute_decided:' || v_dispute.id,
    jsonb_build_object('upheld', _upheld, 'note', v_note, 'pause_lifted', v_lifted))
  ON CONFLICT (dedupe_key) DO NOTHING;

  RETURN CASE
    WHEN NOT _upheld THEN 'Not upheld: the report still counts. The lab has been told.'
    WHEN v_lifted THEN 'Upheld: the report no longer counts and the lab''s booking pause has ended. The lab has been told.'
    ELSE 'Upheld: the report no longer counts. The lab has been told.'
  END;
END $$;
REVOKE ALL ON FUNCTION public.decide_missed_visit_dispute(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decide_missed_visit_dispute(uuid, boolean, text) TO service_role;
