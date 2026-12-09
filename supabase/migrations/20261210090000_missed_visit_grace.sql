-- Missed visits, as the user decided on 2026-12-09:
--   * no last moment: the 24-hour limit is gone, a patient can report any time later;
--   * a 30-minute grace: reporting opens 30 minutes after the booked slot ends (the
--     collector may be a little late), or 3 hours after an "as soon as possible" booking;
--   * a lab that accepted the booking but never assigned a collection partner can be
--     reported too (before, a partner had to be assigned).
-- The app applies the same rule (src/lib/lab-slots.ts missedVisitReportOpensAt).
CREATE OR REPLACE FUNCTION public.escalate_no_show(_order_id uuid, _user_id uuid, _comment text) RETURNS public.orders LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_order public.orders; v_end integer; v_match text[]; v_hour integer; v_minute integer; v_now timestamp := timezone('Asia/Kolkata', now());
BEGIN
IF current_setting('role', true) <> 'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
IF _comment IS NULL OR length(btrim(_comment)) < 3 OR length(_comment) > 1000 THEN RAISE EXCEPTION 'Comment must contain 3 to 1000 characters' USING ERRCODE='22023'; END IF;
SELECT * INTO v_order FROM public.orders WHERE id=_order_id AND user_id=_user_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002'; END IF;
IF v_order.is_escalated THEN RETURN v_order; END IF;
-- The lab accepted it (with or without a collection partner) and the sample isn't collected.
IF lower(coalesce(v_order.status,'')) NOT IN ('accepted','assigned','partner_assigned','phlebotomist_assigned','out_for_collection','processing','collection_pending') OR v_order.vendor_id IS NULL THEN RAISE EXCEPTION 'This order cannot be reported as a missed collection' USING ERRCODE='22023'; END IF;
IF v_order.scheduled_date IS NOT NULL THEN
 v_match := regexp_match(lower(coalesce(v_order.scheduled_time_slot,'')), '-\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)');
 IF v_match IS NOT NULL THEN
 v_hour := v_match[1]::integer; v_minute := coalesce(v_match[2],'0')::integer;
 IF v_hour NOT BETWEEN 1 AND 12 OR v_minute NOT BETWEEN 0 AND 59 THEN RAISE EXCEPTION 'Invalid collection window' USING ERRCODE='22023'; END IF;
 v_end := (v_hour % 12 + CASE WHEN v_match[3]='pm' THEN 12 ELSE 0 END)*60 + v_minute;
 ELSE
 v_end := CASE WHEN lower(v_order.scheduled_time_slot) LIKE '%morning%' THEN 600 WHEN lower(v_order.scheduled_time_slot) LIKE '%afternoon%' THEN 840 WHEN lower(v_order.scheduled_time_slot) LIKE '%evening%' THEN 1080 ELSE NULL END;
 END IF;
 -- Opens 30 minutes after the slot ends (the end of the day when the slot is unknown).
 IF v_now < v_order.scheduled_date::timestamp + make_interval(mins => coalesce(v_end, 1440) + 30) THEN RAISE EXCEPTION 'You can report a missed collection from 30 minutes after your booked slot ends' USING ERRCODE='22023'; END IF;
ELSIF v_now < timezone('Asia/Kolkata', v_order.created_at) + interval '3 hours' THEN
 RAISE EXCEPTION 'You can report a missed collection from 3 hours after booking' USING ERRCODE='22023';
END IF;
UPDATE public.orders SET status='cancelled', is_escalated=true, escalation_comment=btrim(_comment), cancellation_reason=btrim(_comment), cancelled_at=now(), escalated_at=now(), updated_at=now() WHERE id=v_order.id RETURNING * INTO v_order;
INSERT INTO public.no_show_deliveries(order_id,vendor_id,comment,reported_at) VALUES(v_order.id,v_order.vendor_id,v_order.escalation_comment,v_order.escalated_at) ON CONFLICT(order_id) DO NOTHING;
RETURN v_order;
END $$;
REVOKE ALL ON FUNCTION public.escalate_no_show(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_no_show(uuid,uuid,text) TO service_role;
