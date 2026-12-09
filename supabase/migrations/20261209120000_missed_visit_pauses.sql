-- Missed visits: when a lab's collection partner doesn't come on time, the patient reports
-- it and the booking is cancelled (escalate_no_show). From now on:
--   * the patient can report only from the end of the slot until 24 hours after it;
--   * 3 missed visits within 7 days pause the lab's NEW bookings for 48 hours. The lab
--     stays Closed in the app while paused, but must still finish the orders it already
--     has. After a pause the count starts again; 7 clean days bring it back to 0.
-- An Admin suspension (diagnostic_centers.is_active) is separate and never touched here.

-- 1. The report window: the live function as it was, plus the 24-hour limit.
CREATE OR REPLACE FUNCTION public.escalate_no_show(_order_id uuid, _user_id uuid, _comment text) RETURNS public.orders LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_order public.orders; v_end integer; v_match text[]; v_hour integer; v_minute integer; v_now timestamp := timezone('Asia/Kolkata', now());
BEGIN
IF current_setting('role', true) <> 'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
IF _comment IS NULL OR length(btrim(_comment)) < 3 OR length(_comment) > 1000 THEN RAISE EXCEPTION 'Comment must contain 3 to 1000 characters' USING ERRCODE='22023'; END IF;
SELECT * INTO v_order FROM public.orders WHERE id=_order_id AND user_id=_user_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002'; END IF;
IF v_order.is_escalated THEN RETURN v_order; END IF;
IF lower(coalesce(v_order.status,'')) NOT IN ('assigned','partner_assigned','phlebotomist_assigned','processing','collection_pending') OR v_order.vendor_id IS NULL OR (nullif(btrim(v_order.delivery_partner_name),'') IS NULL AND nullif(btrim(v_order.delivery_partner_phone),'') IS NULL) THEN RAISE EXCEPTION 'This order cannot be reported as a missed collection' USING ERRCODE='22023'; END IF;
IF v_order.scheduled_date IS NOT NULL THEN
 v_match := regexp_match(lower(coalesce(v_order.scheduled_time_slot,'')), '-\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)');
 IF v_match IS NOT NULL THEN
 v_hour := v_match[1]::integer; v_minute := coalesce(v_match[2],'0')::integer;
 IF v_hour NOT BETWEEN 1 AND 12 OR v_minute NOT BETWEEN 0 AND 59 THEN RAISE EXCEPTION 'Invalid collection window' USING ERRCODE='22023'; END IF;
 v_end := (v_hour % 12 + CASE WHEN v_match[3]='pm' THEN 12 ELSE 0 END)*60 + v_minute;
 ELSE
 v_end := CASE WHEN lower(v_order.scheduled_time_slot) LIKE '%morning%' THEN 600 WHEN lower(v_order.scheduled_time_slot) LIKE '%afternoon%' THEN 840 WHEN lower(v_order.scheduled_time_slot) LIKE '%evening%' THEN 1080 ELSE NULL END;
 END IF;
 IF v_order.scheduled_date > v_now::date OR (v_order.scheduled_date = v_now::date AND (v_end IS NULL OR extract(hour FROM v_now)*60+extract(minute FROM v_now)<v_end)) THEN RAISE EXCEPTION 'You can report a missed collection only after your booked slot ends' USING ERRCODE='22023'; END IF;
 -- New: no later than 24 hours after the slot ends (end of the day when the slot is unknown).
 IF v_now > v_order.scheduled_date::timestamp + make_interval(mins => coalesce(v_end, 1440)) + interval '24 hours' THEN RAISE EXCEPTION 'A missed collection can be reported only within 24 hours after the booked slot' USING ERRCODE='22023'; END IF;
END IF;
UPDATE public.orders SET status='cancelled', is_escalated=true, escalation_comment=btrim(_comment), cancellation_reason=btrim(_comment), cancelled_at=now(), escalated_at=now(), updated_at=now() WHERE id=v_order.id RETURNING * INTO v_order;
INSERT INTO public.no_show_deliveries(order_id,vendor_id,comment,reported_at) VALUES(v_order.id,v_order.vendor_id,v_order.escalation_comment,v_order.escalated_at) ON CONFLICT(order_id) DO NOTHING;
RETURN v_order;
END $$;
REVOKE ALL ON FUNCTION public.escalate_no_show(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_no_show(uuid,uuid,text) TO service_role;

-- 2. Each 48-hour pause, kept for Admin (a 2nd pause within 30 days needs a review).
CREATE TABLE IF NOT EXISTS public.lab_booking_pauses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL,
  missed_visits integer NOT NULL,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lab_booking_pauses_vendor_idx ON public.lab_booking_pauses (vendor_id, starts_at DESC);
ALTER TABLE public.lab_booking_pauses ENABLE ROW LEVEL SECURITY; -- read through the functions below only

-- 3. While paused the lab shows as Closed in the app (copied here so screens need no extra read).
ALTER TABLE public.diagnostic_centers ADD COLUMN IF NOT EXISTS paused_until timestamptz;

-- Missed visits that count now: the last 7 days, and only since the lab's last pause began.
CREATE OR REPLACE FUNCTION public.lab_missed_visits_counting(_vendor uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::integer FROM public.no_show_deliveries d
  WHERE d.vendor_id = _vendor
    AND d.reported_at > greatest(now() - interval '7 days',
      coalesce((SELECT max(p.starts_at) FROM public.lab_booking_pauses p WHERE p.vendor_id = _vendor), '-infinity'::timestamptz));
$$;
REVOKE ALL ON FUNCTION public.lab_missed_visits_counting(uuid) FROM PUBLIC, anon, authenticated;

-- 4. The 3rd missed visit within 7 days pauses new bookings for 48 hours.
CREATE OR REPLACE FUNCTION public.pause_lab_after_missed_visits()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_count integer; v_until timestamptz := now() + interval '48 hours';
BEGIN
  IF NEW.vendor_id IS NULL THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.lab_booking_pauses WHERE vendor_id = NEW.vendor_id AND ends_at > now()) THEN RETURN NEW; END IF;
  v_count := public.lab_missed_visits_counting(NEW.vendor_id);
  IF v_count >= 3 THEN
    INSERT INTO public.lab_booking_pauses (vendor_id, missed_visits, starts_at, ends_at) VALUES (NEW.vendor_id, v_count, now(), v_until);
    UPDATE public.diagnostic_centers SET paused_until = v_until WHERE vendor_id = NEW.vendor_id OR id = NEW.vendor_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.pause_lab_after_missed_visits() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS pause_lab_after_missed_visits ON public.no_show_deliveries;
CREATE TRIGGER pause_lab_after_missed_visits AFTER INSERT ON public.no_show_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.pause_lab_after_missed_visits();

-- 5. A paused lab takes no new lab booking, whatever screen or app version sends it.
--    Doctor consultations (vendor_id = the doctor) are never paused.
CREATE OR REPLACE FUNCTION public.refuse_booking_while_paused()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.vendor_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.lab_booking_pauses WHERE vendor_id = NEW.vendor_id AND ends_at > now()
  ) THEN
    RAISE EXCEPTION 'This lab isn''t taking new bookings right now. Please choose another lab.' USING ERRCODE = '22023', DETAIL = 'lab_paused';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.refuse_booking_while_paused() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS refuse_booking_while_paused ON public.orders;
CREATE TRIGGER refuse_booking_while_paused BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.refuse_booking_while_paused();

-- 6. Each lab's missed visits this week and pause, for the app's lab order, the lab's
--    counter and Admin. Counts only, no patient details, so anyone may read it.
CREATE OR REPLACE FUNCTION public.lab_missed_visit_status(_vendor_ids uuid[] DEFAULT NULL)
RETURNS TABLE (vendor_id uuid, missed_visits integer, paused_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH labs AS (
    SELECT DISTINCT d.vendor_id FROM public.no_show_deliveries d
    WHERE d.vendor_id IS NOT NULL AND d.reported_at > now() - interval '7 days'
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
