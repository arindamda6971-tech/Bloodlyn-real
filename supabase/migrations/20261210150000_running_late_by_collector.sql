-- "Running late" moves from the lab portal to the collection partner's own app (the user,
-- 2026-12-10): the collector on the road says "arriving in 15 or 30 minutes", once per
-- booking, from 30 minutes before the booked slot ends. His link proves the booking is his
-- (collection-call checks it), so no lab id is needed. Missed-visit reports still wait
-- until that time (escalate_no_show, unchanged).
DROP FUNCTION IF EXISTS public.mark_collection_late(uuid, text, integer);

CREATE OR REPLACE FUNCTION public.mark_collection_late(_order_id uuid, _minutes integer) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_order public.orders; v_end timestamp;
BEGIN
IF current_setting('role', true) <> 'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
IF _minutes NOT IN (15, 30) THEN RAISE EXCEPTION 'Choose 15 or 30 minutes' USING ERRCODE='22023'; END IF;
SELECT * INTO v_order FROM public.orders WHERE id=_order_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found' USING ERRCODE='P0002'; END IF;
IF v_order.is_escalated OR lower(coalesce(v_order.status,'')) NOT IN ('accepted','assigned','partner_assigned','phlebotomist_assigned','out_for_collection','processing','collection_pending') THEN
 RAISE EXCEPTION 'This booking is no longer waiting for collection' USING ERRCODE='22023'; END IF;
IF v_order.late_until IS NOT NULL THEN
 RAISE EXCEPTION 'You already told the patient: arriving by %', to_char(timezone('Asia/Kolkata', v_order.late_until), 'FMHH12:MI AM') USING ERRCODE='22023'; END IF;
v_end := public.order_slot_end(v_order.scheduled_date, v_order.scheduled_time_slot);
IF v_end IS NOT NULL AND timezone('Asia/Kolkata', now()) < v_end - interval '30 minutes' THEN
 RAISE EXCEPTION 'You can say you are running late from 30 minutes before the booked slot ends' USING ERRCODE='22023'; END IF;
UPDATE public.orders SET late_until = now() + make_interval(mins => _minutes) WHERE id=v_order.id RETURNING * INTO v_order;
RETURN v_order.late_until;
END $$;
REVOKE ALL ON FUNCTION public.mark_collection_late(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_collection_late(uuid,integer) TO service_role;

-- The patient's message names the collector now, not the lab.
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
 RAISE EXCEPTION 'Your collector says he is on the way, arriving by %. You can report it after that.', to_char(timezone('Asia/Kolkata', v_order.late_until), 'FMHH12:MI AM') USING ERRCODE='22023';
END IF;
UPDATE public.orders SET status='cancelled', is_escalated=true, escalation_comment=btrim(_comment), cancellation_reason=btrim(_comment), cancelled_at=now(), escalated_at=now(), updated_at=now() WHERE id=v_order.id RETURNING * INTO v_order;
INSERT INTO public.no_show_deliveries(order_id,vendor_id,comment,reported_at) VALUES(v_order.id,v_order.vendor_id,v_order.escalation_comment,v_order.escalated_at) ON CONFLICT(order_id) DO NOTHING;
RETURN v_order;
END $$;
REVOKE ALL ON FUNCTION public.escalate_no_show(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_no_show(uuid,uuid,text) TO service_role;

-- "On the way": when the collector taps Start in his app, the patient is told once
-- ("Your collector is on the way, please be ready"). Only the server sets it.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS on_the_way_at timestamptz;

CREATE OR REPLACE FUNCTION public.protect_late_until() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
IF current_setting('role', true) <> 'service_role' THEN
 IF TG_OP = 'INSERT' THEN NEW.late_until := NULL; NEW.on_the_way_at := NULL;
 ELSE NEW.late_until := OLD.late_until; NEW.on_the_way_at := OLD.on_the_way_at; END IF;
END IF;
RETURN NEW;
END $$;

-- Once per booking, while it's waiting for collection; later taps change nothing.
CREATE OR REPLACE FUNCTION public.mark_collector_on_the_way(_order_id uuid) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_at timestamptz;
BEGIN
IF current_setting('role', true) <> 'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
UPDATE public.orders SET on_the_way_at = now()
 WHERE id=_order_id AND on_the_way_at IS NULL AND NOT coalesce(is_escalated,false)
   AND lower(coalesce(status,'')) IN ('accepted','assigned','partner_assigned','phlebotomist_assigned','out_for_collection','processing','collection_pending')
 RETURNING on_the_way_at INTO v_at;
IF v_at IS NULL THEN SELECT on_the_way_at INTO v_at FROM public.orders WHERE id=_order_id; END IF;
RETURN v_at;
END $$;
REVOKE ALL ON FUNCTION public.mark_collector_on_the_way(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_collector_on_the_way(uuid) TO service_role;
