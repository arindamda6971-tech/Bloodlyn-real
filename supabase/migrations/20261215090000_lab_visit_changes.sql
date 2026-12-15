-- A lab changing a visit it accepted, and disputing a missed-visit report (decided 2026-12-14).
--
-- "Can't do this visit": until the sample is collected, a lab that accepted a booking can
--   * suggest another time: the patient accepts it (under the same capacity lock as their own
--     move) or cancels the booking; or
--   * cancel the visit.
-- Fairness: a lab cancelling 2 hours or more before the visit window only shows in stats.
-- Later, it counts as a missed visit toward the 3-in-7-days pause, because the patient was
-- left waiting just the same. A time suggested 2 hours or more before the visit lets the lab
-- cancel without it counting once the patient hasn't answered by 60 minutes before the visit;
-- a time suggested later counts if it ends in a cancellation.
--
-- Disputes: a lab can dispute a patient's missed-visit report within 48 hours, with what the
-- system already knows attached. The report keeps counting while BloodLyn's team reviews it:
--   SELECT * FROM public.missed_visit_disputes_to_review;
--   SELECT public.decide_missed_visit_dispute('<dispute_id>', true, 'Call log shows ...');
-- Upheld, the report stops counting and a pause it helped cause ends at once. The lab is told
-- either way (lab_alert_outbox, delivered by booking-watchdog).

-- ─── 1. When a visit starts, and when a change is too late ─────────────────────────────
CREATE OR REPLACE FUNCTION public.collection_window_start(_date date, _slot text)
RETURNS timestamptz LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  v_key text := public.collection_slot_key(_slot);
  v_match text[];
  v_hour integer;
  v_minute integer;
BEGIN
  IF _date IS NULL THEN RETURN NULL; END IF;
  IF v_key IS NOT NULL THEN
    RETURN (_date + substr(v_key, 1, 5)::time) AT TIME ZONE 'Asia/Kolkata';
  END IF;
  -- Older slot labels such as "06:00 PM - 08:00 PM": the first time in it.
  v_match := regexp_match(lower(coalesce(_slot, '')), '(\d{1,2})(?::(\d{2}))?\s*(am|pm)');
  IF v_match IS NULL THEN RETURN NULL; END IF;
  v_hour := v_match[1]::integer;
  v_minute := coalesce(v_match[2], '0')::integer;
  IF v_hour NOT BETWEEN 1 AND 12 OR v_minute NOT BETWEEN 0 AND 59 THEN RETURN NULL; END IF;
  RETURN (_date + make_time(v_hour % 12 + CASE WHEN v_match[3] = 'pm' THEN 12 ELSE 0 END, v_minute, 0))
    AT TIME ZONE 'Asia/Kolkata';
END $$;

-- Less than 2 hours before the visit window. A visit without a readable time counts from
-- its day; one booked "as soon as possible" (no day) is always close.
CREATE OR REPLACE FUNCTION public.lab_change_is_late(_date date, _slot text, _at timestamptz DEFAULT now())
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN _date IS NULL THEN true
    WHEN public.collection_window_start(_date, _slot) IS NOT NULL
      THEN _at > public.collection_window_start(_date, _slot) - interval '2 hours'
    ELSE _date <= (_at AT TIME ZONE 'Asia/Kolkata')::date
  END
$$;

-- Accepted by the lab and not yet collected.
CREATE OR REPLACE FUNCTION public.lab_can_change_visit(_status text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT lower(coalesce(_status, '')) IN (
    'accepted', 'assigned', 'partner_assigned', 'phlebotomist_assigned', 'out_for_collection', 'collection_pending'
  )
$$;

-- ─── 2. What counts toward the pause ───────────────────────────────────────────────────
-- A late lab cancellation is recorded as a missed visit (kind late_lab_cancel). It's the
-- lab's own act, so there's nothing to deliver to the Partner portal (delivered_at is set).
-- A report whose dispute was upheld stops counting (excluded_at).
ALTER TABLE public.no_show_deliveries
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'patient_report',
  ADD COLUMN IF NOT EXISTS excluded_at timestamptz,
  ADD COLUMN IF NOT EXISTS excluded_reason text;
DO $$ BEGIN
  ALTER TABLE public.no_show_deliveries
    ADD CONSTRAINT no_show_deliveries_kind_check CHECK (kind IN ('patient_report', 'late_lab_cancel'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- A pause ended early because a report behind it was wrong is no pause at all.
ALTER TABLE public.lab_booking_pauses
  ADD COLUMN IF NOT EXISTS lifted_at timestamptz,
  ADD COLUMN IF NOT EXISTS lifted_reason text;

CREATE OR REPLACE FUNCTION public.lab_missed_visits_counting(_vendor uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::integer FROM public.no_show_deliveries d
  WHERE d.vendor_id = _vendor
    AND d.excluded_at IS NULL
    AND d.reported_at > greatest(now() - interval '7 days',
      coalesce((SELECT max(p.starts_at) FROM public.lab_booking_pauses p
                WHERE p.vendor_id = _vendor AND p.lifted_at IS NULL), '-infinity'::timestamptz));
$$;
REVOKE ALL ON FUNCTION public.lab_missed_visits_counting(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.lab_missed_visit_status(_vendor_ids uuid[] DEFAULT NULL)
RETURNS TABLE (vendor_id uuid, missed_visits integer, paused_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH labs AS (
    SELECT DISTINCT d.vendor_id FROM public.no_show_deliveries d
    WHERE d.vendor_id IS NOT NULL AND d.excluded_at IS NULL AND d.reported_at > now() - interval '7 days'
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

-- ─── 3. A time the lab suggests instead ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.lab_visit_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL,           -- coalesce(visit_group_id, id): everyone on the visit moves
  vendor_id uuid NOT NULL,
  user_id uuid NOT NULL,            -- the patient, who answers
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 200),
  from_date date,
  from_slot text,
  to_date date NOT NULL,
  to_slot text NOT NULL,
  counts_if_cancelled boolean NOT NULL, -- asked less than 2 hours before the visit
  answer_by timestamptz NOT NULL,       -- 60 minutes before the visit
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'accepted', 'declined', 'withdrawn', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS lab_visit_requests_one_waiting ON public.lab_visit_requests (visit_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS lab_visit_requests_order_idx ON public.lab_visit_requests (order_id, created_at DESC);
ALTER TABLE public.lab_visit_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Patients see the lab's requests about their bookings" ON public.lab_visit_requests;
CREATE POLICY "Patients see the lab's requests about their bookings" ON public.lab_visit_requests
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
REVOKE ALL ON public.lab_visit_requests FROM anon, authenticated;
GRANT SELECT ON public.lab_visit_requests TO authenticated;
GRANT ALL ON public.lab_visit_requests TO service_role;

-- ─── 4. Disputes of a missed-visit report ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.missed_visit_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('not_home', 'refused', 'wrong_address', 'unreachable', 'other')),
  note text CHECK (note IS NULL OR length(note) <= 1000),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decision_note text
);
ALTER TABLE public.missed_visit_disputes ENABLE ROW LEVEL SECURITY; -- server and BloodLyn's team only
REVOKE ALL ON public.missed_visit_disputes FROM anon, authenticated;
GRANT ALL ON public.missed_visit_disputes TO service_role;

-- ─── 5. New alerts: the patient's inbox and the lab's outbox ───────────────────────────
ALTER TABLE public.patient_notifications DROP CONSTRAINT IF EXISTS patient_notifications_kind_check;
ALTER TABLE public.patient_notifications ADD CONSTRAINT patient_notifications_kind_check
  CHECK (kind IN ('status', 'no_collector_yet', 'lab_request'));

ALTER TABLE public.lab_alert_outbox DROP CONSTRAINT IF EXISTS lab_alert_outbox_kind_check;
ALTER TABLE public.lab_alert_outbox ADD CONSTRAINT lab_alert_outbox_kind_check CHECK (kind IN (
  'remind_accept', 'remind_accept_urgent', 'remind_assign', 'remind_assign_urgent',
  'released', 'patient_cancelled', 'patient_moved', 'missed_visit',
  'move_accepted', 'move_declined', 'dispute_decided'
));

-- ─── 6. The lab cancels a visit it accepted ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.lab_cancel_visit(_order_id uuid, _vendor_id uuid, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order public.orders;
  v_reason text := left(btrim(coalesce(_reason, '')), 200);
  v_visit uuid;
  v_counts boolean;
  v_count integer;
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'Server only' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Say why the visit can''t happen' USING ERRCODE = '22023', DETAIL = 'reason_required';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = _order_id AND vendor_id = _vendor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found' USING ERRCODE = 'P0002';
  END IF;
  IF lower(coalesce(v_order.status, '')) = 'cancelled' THEN
    RAISE EXCEPTION 'This booking is already cancelled' USING ERRCODE = '22023', DETAIL = 'order_cancelled';
  END IF;
  IF NOT public.lab_can_change_visit(v_order.status) OR coalesce(v_order.is_escalated, false) THEN
    RAISE EXCEPTION 'Only a booking you accepted can be cancelled here, until the sample is collected'
      USING ERRCODE = '22023', DETAIL = 'not_changeable';
  END IF;

  v_visit := coalesce(v_order.visit_group_id, v_order.id);
  PERFORM 1 FROM public.orders
  WHERE coalesce(visit_group_id, id) = v_visit AND vendor_id = _vendor_id
  ORDER BY id FOR UPDATE;

  -- Late counts, unless the lab suggested another time in good time and the patient
  -- didn't answer by 60 minutes before the visit.
  v_counts := public.lab_change_is_late(v_order.scheduled_date, v_order.scheduled_time_slot)
    AND NOT EXISTS (
      SELECT 1 FROM public.lab_visit_requests r
      WHERE r.visit_id = v_visit AND r.status = 'waiting' AND NOT r.counts_if_cancelled AND r.answer_by <= now()
    );

  UPDATE public.lab_visit_requests SET status = 'closed', answered_at = now()
  WHERE visit_id = v_visit AND status = 'waiting';

  UPDATE public.orders
  SET status = 'cancelled',
      cancellation_reason = 'Cancelled by lab: ' || v_reason,
      cancelled_at = now()
  WHERE coalesce(visit_group_id, id) = v_visit
    AND vendor_id = _vendor_id
    AND public.lab_can_change_visit(status)
    AND NOT coalesce(is_escalated, false);
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_counts THEN
    INSERT INTO public.no_show_deliveries (order_id, vendor_id, comment, reported_at, kind, delivered_at)
    VALUES (v_order.id, _vendor_id, 'The lab cancelled less than 2 hours before the visit: ' || v_reason,
            now(), 'late_lab_cancel', now())
    ON CONFLICT (order_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object('cancelled', v_count, 'counts_as_missed_visit', v_counts);
END $$;
REVOKE ALL ON FUNCTION public.lab_cancel_visit(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lab_cancel_visit(uuid, uuid, text) TO service_role;

-- ─── 7. The lab suggests another time ──────────────────────────────────────────────────
-- _slot_capacity is the lab's own number of visits for that slot (Partner lab_time_slots);
-- the patient's acceptance checks it again under the slot lock.
CREATE OR REPLACE FUNCTION public.lab_propose_visit_time(
  _order_id uuid, _vendor_id uuid, _reason text, _date date, _slot text, _slot_capacity integer
) RETURNS public.lab_visit_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order public.orders;
  v_reason text := left(btrim(coalesce(_reason, '')), 200);
  v_key text := public.collection_slot_key(_slot);
  v_visit uuid;
  v_from timestamptz;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_request public.lab_visit_requests;
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'Server only' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Say why the visit can''t happen' USING ERRCODE = '22023', DETAIL = 'reason_required';
  END IF;
  IF _date IS NULL OR v_key IS NULL THEN
    RAISE EXCEPTION 'Pick a day and one of the collection times' USING ERRCODE = '22023', DETAIL = 'invalid_time';
  END IF;
  IF _date > v_today + 7 THEN
    RAISE EXCEPTION 'Pick a day in the next 7 days' USING ERRCODE = '22023', DETAIL = 'invalid_time';
  END IF;
  IF public.collection_window_start(_date, _slot) <= now() + interval '30 minutes' THEN
    RAISE EXCEPTION 'Pick a time that starts at least 30 minutes from now' USING ERRCODE = '22023', DETAIL = 'invalid_time';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = _order_id AND vendor_id = _vendor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found' USING ERRCODE = 'P0002';
  END IF;
  IF lower(coalesce(v_order.status, '')) = 'cancelled' THEN
    RAISE EXCEPTION 'This booking is already cancelled' USING ERRCODE = '22023', DETAIL = 'order_cancelled';
  END IF;
  IF NOT public.lab_can_change_visit(v_order.status) OR coalesce(v_order.is_escalated, false) THEN
    RAISE EXCEPTION 'Only a booking you accepted can be moved, until the sample is collected'
      USING ERRCODE = '22023', DETAIL = 'not_changeable';
  END IF;
  IF v_order.user_id IS NULL THEN
    RAISE EXCEPTION 'This booking has no patient account to ask. Call the patient instead.'
      USING ERRCODE = '22023', DETAIL = 'no_patient';
  END IF;
  IF _date = v_order.scheduled_date AND v_key = public.collection_slot_key(v_order.scheduled_time_slot) THEN
    RAISE EXCEPTION 'That is the booking''s current time' USING ERRCODE = '22023', DETAIL = 'same_time';
  END IF;

  v_visit := coalesce(v_order.visit_group_id, v_order.id);
  IF EXISTS (SELECT 1 FROM public.lab_visit_requests WHERE visit_id = v_visit AND status = 'waiting') THEN
    RAISE EXCEPTION 'You already suggested a time for this visit. Withdraw it to suggest another.'
      USING ERRCODE = '22023', DETAIL = 'already_waiting';
  END IF;
  IF _slot_capacity IS NULL OR _slot_capacity <= 0 THEN
    RAISE EXCEPTION 'Your lab doesn''t collect at that time' USING ERRCODE = '22023', DETAIL = 'lab_closed';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_vendor_id::text || '|' || _date::text || '|' || v_key, 0));
  IF public.booked_visits_in_slot(_vendor_id, _date, v_key, v_visit) >= _slot_capacity THEN
    RAISE EXCEPTION 'That time is fully booked. Pick another.' USING ERRCODE = 'P0001', DETAIL = 'slot_capacity_reached';
  END IF;

  v_from := public.collection_window_start(v_order.scheduled_date, v_order.scheduled_time_slot);
  INSERT INTO public.lab_visit_requests (
    order_id, visit_id, vendor_id, user_id, reason, from_date, from_slot, to_date, to_slot,
    counts_if_cancelled, answer_by
  ) VALUES (
    v_order.id, v_visit, _vendor_id, v_order.user_id, v_reason, v_order.scheduled_date, v_order.scheduled_time_slot,
    _date, _slot,
    public.lab_change_is_late(v_order.scheduled_date, v_order.scheduled_time_slot),
    greatest(now(), coalesce(v_from, (v_order.scheduled_date::timestamp AT TIME ZONE 'Asia/Kolkata'), now()) - interval '60 minutes')
  ) RETURNING * INTO v_request;

  -- The patient hears of it; their booking screen shows Accept and Cancel.
  INSERT INTO public.patient_notifications (user_id, order_id, kind, status, data, dedupe_key)
  VALUES (v_order.user_id, v_order.id, 'lab_request', 'waiting', jsonb_build_object(
    'request_id', v_request.id, 'lab_name', v_order.lab_name, 'order_number', v_order.order_number,
    'reason', v_reason, 'from_date', v_order.scheduled_date, 'from_slot', v_order.scheduled_time_slot,
    'to_date', _date, 'to_slot', _slot
  ), 'lab_request:' || v_request.id)
  ON CONFLICT (user_id, dedupe_key) DO NOTHING;

  RETURN v_request;
END $$;
REVOKE ALL ON FUNCTION public.lab_propose_visit_time(uuid, uuid, text, date, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lab_propose_visit_time(uuid, uuid, text, date, text, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.lab_withdraw_visit_request(_request_id uuid, _vendor_id uuid)
RETURNS public.lab_visit_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_request public.lab_visit_requests;
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'Server only' USING ERRCODE = '42501';
  END IF;
  UPDATE public.lab_visit_requests SET status = 'withdrawn', answered_at = now()
  WHERE id = _request_id AND vendor_id = _vendor_id AND status = 'waiting'
  RETURNING * INTO v_request;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The patient has already answered, or the request was closed' USING ERRCODE = '22023', DETAIL = 'request_closed';
  END IF;
  -- The patient is told the visit stays as booked.
  INSERT INTO public.patient_notifications (user_id, order_id, kind, status, data, dedupe_key)
  SELECT v_request.user_id, o.id, 'lab_request', 'withdrawn', jsonb_build_object(
      'request_id', v_request.id, 'lab_name', o.lab_name, 'order_number', o.order_number,
      'from_date', o.scheduled_date, 'from_slot', o.scheduled_time_slot),
    'lab_request_withdrawn:' || v_request.id
  FROM public.orders o WHERE o.id = v_request.order_id
  ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  RETURN v_request;
END $$;
REVOKE ALL ON FUNCTION public.lab_withdraw_visit_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lab_withdraw_visit_request(uuid, uuid) TO service_role;

-- ─── 8. The patient answers ────────────────────────────────────────────────────────────
-- Accepting moves the whole visit to the new time under the slot lock and takes it back to
-- "accepted": the lab assigns a collector for the new time, which makes a new collection
-- code (the old code and the old collector's call link stop working). It doesn't use the
-- patient's own one move. Cancelling cancels the visit as the patient's cancel.
CREATE OR REPLACE FUNCTION public.answer_lab_visit_request(
  _request_id uuid, _user_id uuid, _accept boolean, _slot_capacity integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_request public.lab_visit_requests;
  v_key text;
  v_ids uuid[];
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'Server only' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request FROM public.lab_visit_requests WHERE id = _request_id AND user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_request.status <> 'waiting' THEN
    RAISE EXCEPTION 'The lab has changed this booking since. Please refresh.' USING ERRCODE = '22023', DETAIL = 'request_closed';
  END IF;

  SELECT array_agg(id ORDER BY id) INTO v_ids FROM (
    SELECT id FROM public.orders
    WHERE coalesce(visit_group_id, id) = v_request.visit_id
      AND user_id = _user_id AND vendor_id = v_request.vendor_id
      AND lower(coalesce(status, '')) <> 'cancelled'
    ORDER BY id FOR UPDATE
  ) visit;
  IF v_ids IS NULL THEN
    RAISE EXCEPTION 'This booking is already cancelled' USING ERRCODE = '22023', DETAIL = 'order_cancelled';
  END IF;

  IF _accept THEN
    v_key := public.collection_slot_key(v_request.to_slot);
    IF public.collection_window_start(v_request.to_date, v_request.to_slot) <= now() THEN
      RAISE EXCEPTION 'That time has passed. You can cancel the booking instead.' USING ERRCODE = '22023', DETAIL = 'too_late';
    END IF;
    IF v_key IS NULL OR _slot_capacity IS NULL OR _slot_capacity <= 0 THEN
      RAISE EXCEPTION 'The lab no longer collects at that time' USING ERRCODE = 'P0001', DETAIL = 'slot_capacity_reached';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_request.vendor_id::text || '|' || v_request.to_date::text || '|' || v_key, 0));
    IF public.booked_visits_in_slot(v_request.vendor_id, v_request.to_date, v_key, v_request.visit_id) >= _slot_capacity THEN
      RAISE EXCEPTION 'Collection slot is fully booked' USING ERRCODE = 'P0001', DETAIL = 'slot_capacity_reached';
    END IF;

    UPDATE public.lab_visit_requests SET status = 'accepted', answered_at = now() WHERE id = _request_id;
    UPDATE public.orders
    SET scheduled_date = v_request.to_date,
        scheduled_time_slot = v_request.to_slot,
        delivery_partner_name = NULL,
        delivery_partner_phone = NULL,
        phlebotomist_id = NULL,
        on_the_way_at = NULL,
        late_until = NULL,
        status = CASE WHEN public.lab_can_change_visit(status) THEN 'accepted' ELSE status END
    WHERE id = ANY(v_ids);
    DELETE FROM public.collection_codes WHERE order_id = ANY(v_ids);
    UPDATE public.collection_links SET revoked_at = now() WHERE order_id = ANY(v_ids) AND revoked_at IS NULL;

    INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload)
    VALUES (v_request.order_id, v_request.vendor_id, 'move_accepted', 'move_accepted:' || v_request.id,
      jsonb_build_object('scheduled_date', v_request.to_date, 'scheduled_time_slot', v_request.to_slot,
                         'from_date', v_request.from_date, 'from_slot', v_request.from_slot,
                         'order_ids', to_jsonb(v_ids)))
    ON CONFLICT (dedupe_key) DO NOTHING;

    RETURN jsonb_build_object('accepted', true, 'scheduled_date', v_request.to_date, 'scheduled_time_slot', v_request.to_slot);
  END IF;

  UPDATE public.lab_visit_requests SET status = 'declined', answered_at = now() WHERE id = _request_id;
  UPDATE public.orders
  SET status = 'cancelled',
      cancellation_reason = 'Cancelled by patient: didn''t accept the lab''s new time',
      cancelled_at = now()
  WHERE id = ANY(v_ids);
  IF v_request.counts_if_cancelled THEN
    INSERT INTO public.no_show_deliveries (order_id, vendor_id, comment, reported_at, kind, delivered_at)
    VALUES (v_request.order_id, v_request.vendor_id,
            'The lab asked to move the visit less than 2 hours before it, and the patient cancelled: ' || v_request.reason,
            now(), 'late_lab_cancel', now())
    ON CONFLICT (order_id) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('cancelled', true);
END $$;
REVOKE ALL ON FUNCTION public.answer_lab_visit_request(uuid, uuid, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.answer_lab_visit_request(uuid, uuid, boolean, integer) TO service_role;

-- ─── 9. Disputing a missed-visit report ────────────────────────────────────────────────
-- _partner_evidence comes from the Partner portal (when the collector tapped Start and Done);
-- what this database knows is added on top and can't be overwritten.
CREATE OR REPLACE FUNCTION public.dispute_missed_visit(
  _order_id uuid, _vendor_id uuid, _reason text, _note text, _partner_evidence jsonb DEFAULT '{}'::jsonb
) RETURNS public.missed_visit_disputes LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_report public.no_show_deliveries;
  v_order public.orders;
  v_dispute public.missed_visit_disputes;
  v_note text := nullif(left(btrim(coalesce(_note, '')), 1000), '');
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'Server only' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_report FROM public.no_show_deliveries
  WHERE order_id = _order_id AND vendor_id = _vendor_id AND kind = 'patient_report'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'There''s no missed-visit report on this booking to dispute' USING ERRCODE = 'P0002', DETAIL = 'not_reported';
  END IF;

  SELECT * INTO v_dispute FROM public.missed_visit_disputes WHERE order_id = _order_id;
  IF FOUND THEN
    RETURN v_dispute; -- sent before (a repeated request)
  END IF;
  IF now() > v_report.reported_at + interval '48 hours' THEN
    RAISE EXCEPTION 'A missed-visit report can be disputed only within 48 hours' USING ERRCODE = '22023', DETAIL = 'too_late';
  END IF;
  IF _reason IS NULL OR _reason NOT IN ('not_home', 'refused', 'wrong_address', 'unreachable', 'other') THEN
    RAISE EXCEPTION 'Pick what happened' USING ERRCODE = '22023', DETAIL = 'invalid_reason';
  END IF;
  IF _reason = 'other' AND coalesce(length(v_note), 0) < 3 THEN
    RAISE EXCEPTION 'Say what happened' USING ERRCODE = '22023', DETAIL = 'note_required';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = _order_id;
  INSERT INTO public.missed_visit_disputes (order_id, vendor_id, reason, note, evidence)
  VALUES (_order_id, _vendor_id, _reason, v_note,
    coalesce(_partner_evidence, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'patient_said', v_order.escalation_comment,
      'reported_at', v_report.reported_at,
      'visit_date', v_order.scheduled_date,
      'visit_time', v_order.scheduled_time_slot,
      'collector', v_order.delivery_partner_name,
      'collector_set_out_at', v_order.on_the_way_at,
      'running_late_until', v_order.late_until,
      'calls', (
        SELECT jsonb_agg(jsonb_build_object(
          'at', c.created_at, 'caller', c.caller_role, 'direction', c.direction, 'result', c.status,
          'answered_at', c.answered_at, 'ended_at', c.ended_at) ORDER BY c.created_at)
        FROM public.collection_calls c WHERE c.order_id = _order_id
      )
    )))
  RETURNING * INTO v_dispute;
  RETURN v_dispute;
END $$;
REVOKE ALL ON FUNCTION public.dispute_missed_visit(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispute_missed_visit(uuid, uuid, text, text, jsonb) TO service_role;

-- BloodLyn's team, from the SQL editor. Upheld: the report stops counting, and a pause it
-- helped cause ends now unless 3 other counted missed visits stood behind it.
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
        AND d.reported_at > greatest(v_pause.starts_at - interval '7 days', coalesce(v_since, '-infinity'::timestamptz));
      IF v_left < 3 THEN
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

-- What the team reviews (not reachable from the apps).
CREATE OR REPLACE VIEW public.missed_visit_disputes_to_review AS
  SELECT d.id AS dispute_id, d.created_at AS disputed_at, o.order_number, o.lab_name,
         o.scheduled_date AS visit_date, o.scheduled_time_slot AS visit_time,
         d.reason, d.note, o.escalation_comment AS patient_said, d.evidence
  FROM public.missed_visit_disputes d
  JOIN public.orders o ON o.id = d.order_id
  WHERE d.status = 'open'
  ORDER BY d.created_at;
REVOKE ALL ON public.missed_visit_disputes_to_review FROM PUBLIC, anon, authenticated;

-- ─── 10. Order events: a declined new time, and requests overtaken by other changes ────
-- As in 20261214090000_booking_watchdog.sql, plus: the lab hears "declined your new time"
-- instead of a plain patient cancel, and a waiting request closes when the booking is
-- cancelled or moved some other way.
CREATE OR REPLACE FUNCTION public.record_order_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_status text := lower(coalesce(NEW.status, ''));
  v_old_status text := lower(coalesce(OLD.status, ''));
  v_reason text := btrim(coalesce(NEW.cancellation_reason, ''));
  v_doctor boolean := public.is_doctor_order(NEW.test_name, NEW.order_number);
  v_by_patient boolean := v_reason ~* '^cancelled by patient';
  v_cancel_kind text;
  v_payload jsonb;
BEGIN
  -- An alert must never block a change to a booking: if writing one fails (an order of a
  -- deleted account, say), the change goes through and the failure is only logged.
  BEGIN
  v_payload := jsonb_build_object(
    'order_number', NEW.order_number, 'test_name', NEW.test_name, 'lab_name', NEW.lab_name,
    'collector', NEW.delivery_partner_name, 'scheduled_date', NEW.scheduled_date,
    'scheduled_time_slot', NEW.scheduled_time_slot, 'is_escalated', NEW.is_escalated,
    'cancellation_reason', NEW.cancellation_reason);

  -- The patient's inbox: statuses the app has words for. The patient's own cancel and a
  -- missed-visit report are confirmed on screen already, so they get no alert.
  IF v_status IS DISTINCT FROM v_old_status AND NEW.user_id IS NOT NULL
     AND NOT (v_status = 'cancelled' AND (v_by_patient OR coalesce(NEW.is_escalated, false)))
     AND (
       (NOT v_doctor AND v_status IN ('confirmed', 'accepted', 'partner_assigned', 'collection_pending',
         'sample_collected', 'collected', 'processing', 'report_ready', 'completed', 'cancelled'))
       OR (v_doctor AND v_status IN ('completed', 'cancelled'))
     ) THEN
    -- A collector assigned again for a moved visit is news again: that alert is once per visit time.
    INSERT INTO public.patient_notifications (user_id, order_id, kind, status, data, dedupe_key)
    VALUES (NEW.user_id, NEW.id, 'status', v_status, v_payload,
      NEW.id::text || ':' || v_status || CASE WHEN v_status = 'partner_assigned' AND OLD.partner_assigned_at IS NOT NULL
        THEN ':' || coalesce(NEW.scheduled_date::text, '') || ':' || coalesce(NEW.scheduled_time_slot, '') ELSE '' END)
    ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  END IF;

  -- The lab's alerts. Doctor bookings reach doctors their own way.
  IF NEW.vendor_id IS NOT NULL AND NOT v_doctor THEN
    IF coalesce(NEW.is_escalated, false) AND NOT coalesce(OLD.is_escalated, false) THEN
      INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload)
      VALUES (NEW.id, NEW.vendor_id, 'missed_visit', 'missed_visit:' || NEW.id, v_payload)
      ON CONFLICT (dedupe_key) DO NOTHING;
    ELSIF v_status = 'cancelled' AND v_old_status <> 'cancelled' THEN
      IF v_by_patient THEN
        v_cancel_kind := CASE WHEN v_reason ~* 'lab''s new time' THEN 'move_declined' ELSE 'patient_cancelled' END;
        INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload)
        VALUES (NEW.id, NEW.vendor_id, v_cancel_kind, v_cancel_kind || ':' || NEW.id, v_payload)
        ON CONFLICT (dedupe_key) DO NOTHING;
      ELSIF v_reason = public.release_reason() THEN
        INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload)
        VALUES (NEW.id, NEW.vendor_id, 'released', 'released:' || NEW.id, v_payload)
        ON CONFLICT (dedupe_key) DO NOTHING;
      END IF;
    ELSIF v_status <> 'cancelled'
      AND coalesce(NEW.reschedule_count, 0) > coalesce(OLD.reschedule_count, 0)
      AND (NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date
        OR NEW.scheduled_time_slot IS DISTINCT FROM OLD.scheduled_time_slot) THEN
      INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload)
      VALUES (NEW.id, NEW.vendor_id, 'patient_moved',
        'patient_moved:' || NEW.id || ':' || coalesce(NEW.scheduled_date::text, '') || ':' || coalesce(NEW.scheduled_time_slot, ''),
        v_payload)
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
  END IF;

  -- A time the lab suggested no longer applies once the booking is cancelled or moved.
  IF (v_status = 'cancelled' AND v_old_status <> 'cancelled')
     OR NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date
     OR NEW.scheduled_time_slot IS DISTINCT FROM OLD.scheduled_time_slot THEN
    UPDATE public.lab_visit_requests SET status = 'closed', answered_at = now()
    WHERE visit_id = coalesce(NEW.visit_group_id, NEW.id) AND status = 'waiting';
  END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'record_order_events skipped for order %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.record_order_events() FROM PUBLIC, anon, authenticated;
