-- "Running late": after the booked slot, a lab whose collector is late can tell the patient
-- once per booking "arriving by <time>" (30 or 60 minutes from now). Until then the patient
-- can't report a missed visit. Only the server sets it (collection-call, for the lab).

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS late_until timestamptz;

-- App users can't set or change it.
CREATE OR REPLACE FUNCTION public.protect_late_until() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
IF current_setting('role', true) <> 'service_role' THEN
 IF TG_OP = 'INSERT' THEN NEW.late_until := NULL; ELSE NEW.late_until := OLD.late_until; END IF;
END IF;
RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.protect_late_until() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS protect_late_until ON public.orders;
CREATE TRIGGER protect_late_until BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.protect_late_until();

-- When the booked slot ends (India time), or null for an "as soon as possible" booking.
CREATE OR REPLACE FUNCTION public.order_slot_end(_date date, _slot text) RETURNS timestamp LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v_match text[]; v_end integer;
BEGIN
IF _date IS NULL THEN RETURN NULL; END IF;
v_match := regexp_match(lower(coalesce(_slot,'')), '-\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)');
IF v_match IS NOT NULL AND v_match[1]::integer BETWEEN 1 AND 12 AND coalesce(v_match[2],'0')::integer BETWEEN 0 AND 59 THEN
 v_end := (v_match[1]::integer % 12 + CASE WHEN v_match[3]='pm' THEN 12 ELSE 0 END)*60 + coalesce(v_match[2],'0')::integer;
ELSE
 v_end := CASE WHEN lower(_slot) LIKE '%morning%' THEN 600 WHEN lower(_slot) LIKE '%afternoon%' THEN 840 WHEN lower(_slot) LIKE '%evening%' THEN 1080 ELSE 1440 END;
END IF;
RETURN _date::timestamp + make_interval(mins => v_end);
END $$;

-- The lab says "running late". Once per booking, after the slot, before collection.
CREATE OR REPLACE FUNCTION public.mark_collection_late(_order_id uuid, _vendor_id text, _minutes integer) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_order public.orders; v_end timestamp;
BEGIN
IF current_setting('role', true) <> 'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
IF _minutes NOT IN (30, 60) THEN RAISE EXCEPTION 'Choose 30 minutes or 1 hour' USING ERRCODE='22023'; END IF;
SELECT * INTO v_order FROM public.orders WHERE id=_order_id FOR UPDATE;
IF NOT FOUND OR coalesce(v_order.vendor_id::text,'') <> coalesce(_vendor_id,'') THEN RAISE EXCEPTION 'Booking not found' USING ERRCODE='P0002'; END IF;
IF v_order.is_escalated OR lower(coalesce(v_order.status,'')) NOT IN ('accepted','assigned','partner_assigned','phlebotomist_assigned','out_for_collection','processing','collection_pending') THEN
 RAISE EXCEPTION 'This booking is no longer waiting for collection' USING ERRCODE='22023'; END IF;
IF v_order.late_until IS NOT NULL THEN RAISE EXCEPTION 'You already told the patient you are running late on this booking' USING ERRCODE='22023'; END IF;
v_end := public.order_slot_end(v_order.scheduled_date, v_order.scheduled_time_slot);
IF v_end IS NOT NULL AND timezone('Asia/Kolkata', now()) < v_end THEN RAISE EXCEPTION 'You can say you are running late once the booked slot has ended' USING ERRCODE='22023'; END IF;
UPDATE public.orders SET late_until = now() + make_interval(mins => _minutes) WHERE id=v_order.id RETURNING * INTO v_order;
RETURN v_order.late_until;
END $$;
REVOKE ALL ON FUNCTION public.mark_collection_late(uuid,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_collection_late(uuid,text,integer) TO service_role;

-- The report check: as before (20261210090000), plus no report while the lab's
-- "arriving by" time hasn't passed.
CREATE OR REPLACE FUNCTION public.escalate_no_show(_order_id uuid, _user_id uuid, _comment text) RETURNS public.orders LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_order public.orders; v_end timestamp; v_now timestamp := timezone('Asia/Kolkata', now());
BEGIN
IF current_setting('role', true) <> 'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
IF _comment IS NULL OR length(btrim(_comment)) < 3 OR length(_comment) > 1000 THEN RAISE EXCEPTION 'Comment must contain 3 to 1000 characters' USING ERRCODE='22023'; END IF;
SELECT * INTO v_order FROM public.orders WHERE id=_order_id AND user_id=_user_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002'; END IF;
IF v_order.is_escalated THEN RETURN v_order; END IF;
IF lower(coalesce(v_order.status,'')) NOT IN ('accepted','assigned','partner_assigned','phlebotomist_assigned','out_for_collection','processing','collection_pending') OR v_order.vendor_id IS NULL THEN RAISE EXCEPTION 'This order cannot be reported as a missed collection' USING ERRCODE='22023'; END IF;
v_end := public.order_slot_end(v_order.scheduled_date, v_order.scheduled_time_slot);
IF v_end IS NOT NULL THEN
 IF v_now < v_end + interval '30 minutes' THEN RAISE EXCEPTION 'You can report a missed collection from 30 minutes after your booked slot ends' USING ERRCODE='22023'; END IF;
ELSIF v_now < timezone('Asia/Kolkata', v_order.created_at) + interval '3 hours' THEN
 RAISE EXCEPTION 'You can report a missed collection from 3 hours after booking' USING ERRCODE='22023';
END IF;
IF v_order.late_until IS NOT NULL AND now() < v_order.late_until THEN
 RAISE EXCEPTION 'The lab says your collector is on the way, arriving by %. You can report it after that.', to_char(timezone('Asia/Kolkata', v_order.late_until), 'FMHH12:MI AM') USING ERRCODE='22023';
END IF;
UPDATE public.orders SET status='cancelled', is_escalated=true, escalation_comment=btrim(_comment), cancellation_reason=btrim(_comment), cancelled_at=now(), escalated_at=now(), updated_at=now() WHERE id=v_order.id RETURNING * INTO v_order;
INSERT INTO public.no_show_deliveries(order_id,vendor_id,comment,reported_at) VALUES(v_order.id,v_order.vendor_id,v_order.escalation_comment,v_order.escalated_at) ON CONFLICT(order_id) DO NOTHING;
RETURN v_order;
END $$;
REVOKE ALL ON FUNCTION public.escalate_no_show(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_no_show(uuid,uuid,text) TO service_role;
