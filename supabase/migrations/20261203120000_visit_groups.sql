-- One home visit for several family members. Each person has an order of their own
-- (tests, report, cancel); the orders of one visit share visit_group_id.
--   * A visit takes ONE place in the lab's collection slot, however many people it has.
--   * The collection and platform fees sit on one order of the visit; if that person
--     cancels, the fees move to someone still on the visit.
--   * The visit is rescheduled as a whole: one person can't move alone.
-- An order without visit_group_id is a visit of its own, exactly as before.

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS visit_group_id uuid;

CREATE INDEX IF NOT EXISTS idx_orders_visit_group
  ON public.orders (visit_group_id)
  WHERE visit_group_id IS NOT NULL;

-- The six two-hour collection windows (same boundaries as _shared/slot-capacity.ts).
CREATE OR REPLACE FUNCTION public.collection_slot_key(_slot text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN lower(COALESCE(_slot, '')) ~ '6\s*(am|:00\s*am)\s*-\s*8\s*(am|:00\s*am)' THEN '06:00-08:00'
    WHEN lower(COALESCE(_slot, '')) ~ '8\s*(am|:00\s*am)\s*-\s*10\s*(am|:00\s*am)' THEN '08:00-10:00'
    WHEN lower(COALESCE(_slot, '')) ~ '10\s*(am|:00\s*am)\s*-\s*12\s*(pm|:00\s*pm)' THEN '10:00-12:00'
    WHEN lower(COALESCE(_slot, '')) ~ '12\s*(pm|:00\s*pm)\s*-\s*2\s*(pm|:00\s*pm)' THEN '12:00-14:00'
    WHEN lower(COALESCE(_slot, '')) ~ '2\s*(pm|:00\s*pm)\s*-\s*4\s*(pm|:00\s*pm)' THEN '14:00-16:00'
    WHEN lower(COALESCE(_slot, '')) ~ '4\s*(pm|:00\s*pm)\s*-\s*6\s*(pm|:00\s*pm)' THEN '16:00-18:00'
    ELSE NULL
  END
$$;

-- Visits (not orders) booked in a lab's slot. _skip_visit leaves out the visit being moved.
CREATE OR REPLACE FUNCTION public.booked_visits_in_slot(
  _vendor_id uuid,
  _date date,
  _slot_key text,
  _skip_visit uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT count(DISTINCT COALESCE(o.visit_group_id, o.id))::integer
  FROM public.orders o
  WHERE o.vendor_id = _vendor_id
    AND o.scheduled_date = _date
    AND lower(COALESCE(o.status, '')) <> 'cancelled'
    AND public.collection_slot_key(o.scheduled_time_slot) = _slot_key
    AND (_skip_visit IS NULL OR COALESCE(o.visit_group_id, o.id) <> _skip_visit)
$$;

REVOKE ALL ON FUNCTION public.booked_visits_in_slot(uuid, date, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.booked_visits_in_slot(uuid, date, text, uuid) TO service_role;

-- Single-person booking: unchanged except that the slot now counts visits.
CREATE OR REPLACE FUNCTION public.create_order_with_slot_capacity(
  _order jsonb,
  _slot_capacity integer
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_vendor_id uuid;
  v_scheduled_date date;
  v_raw_slot text;
  v_normalized_slot text;
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'create_order_with_slot_capacity is server-only' USING ERRCODE = '42501';
  END IF;

  v_vendor_id := NULLIF(_order->>'vendor_id', '')::uuid;
  v_scheduled_date := NULLIF(_order->>'scheduled_date', '')::date;
  v_raw_slot := COALESCE(_order->>'scheduled_time_slot', '');
  v_normalized_slot := public.collection_slot_key(v_raw_slot);

  IF v_vendor_id IS NOT NULL AND v_scheduled_date IS NOT NULL AND v_raw_slot <> '' THEN
    IF v_normalized_slot IS NULL THEN
      RAISE EXCEPTION 'Unsupported collection slot' USING ERRCODE = '22023';
    END IF;
    IF _slot_capacity IS NULL OR _slot_capacity < 0 THEN
      RAISE EXCEPTION 'Slot capacity is unavailable' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(v_vendor_id::text || '|' || v_scheduled_date::text || '|' || v_normalized_slot, 0));

    IF public.booked_visits_in_slot(v_vendor_id, v_scheduled_date, v_normalized_slot) >= _slot_capacity THEN
      RAISE EXCEPTION 'Collection slot is fully booked' USING ERRCODE = 'P0001', DETAIL = 'slot_capacity_reached';
    END IF;
  END IF;

  INSERT INTO public.orders (
    user_id, address_id, scheduled_date, scheduled_time_slot, subtotal, discount,
    total, payment_method, status, payment_status, coupon_code,
    special_instructions, vendor_id, lab_name, test_name, client_idempotency_key
  ) VALUES (
    (_order->>'user_id')::uuid,
    NULLIF(_order->>'address_id', '')::uuid,
    v_scheduled_date,
    NULLIF(_order->>'scheduled_time_slot', ''),
    COALESCE((_order->>'subtotal')::numeric, 0),
    COALESCE((_order->>'discount')::numeric, 0),
    COALESCE((_order->>'total')::numeric, 0),
    NULLIF(_order->>'payment_method', ''),
    COALESCE(NULLIF(_order->>'status', ''), 'confirmed'),
    COALESCE(NULLIF(_order->>'payment_status', ''), 'completed'),
    NULLIF(_order->>'coupon_code', ''),
    NULLIF(_order->>'special_instructions', ''),
    v_vendor_id,
    NULLIF(_order->>'lab_name', ''),
    NULLIF(_order->>'test_name', ''),
    NULLIF(_order->>'client_idempotency_key', '')
  )
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_with_slot_capacity(jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_with_slot_capacity(jsonb, integer) TO service_role;

-- A visit for several people: every order is created, or none is. All orders share
-- the lab, day, slot and address; the visit takes one place in the slot.
CREATE OR REPLACE FUNCTION public.create_visit_orders_with_slot_capacity(
  _orders jsonb,
  _slot_capacity integer
)
RETURNS SETOF public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_first jsonb;
  v_entry jsonb;
  v_order public.orders;
  v_vendor_id uuid;
  v_scheduled_date date;
  v_raw_slot text;
  v_normalized_slot text;
  v_group uuid := gen_random_uuid();
  v_count integer;
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'create_visit_orders_with_slot_capacity is server-only' USING ERRCODE = '42501';
  END IF;

  v_count := jsonb_array_length(COALESCE(_orders, '[]'::jsonb));
  IF v_count < 2 OR v_count > 4 THEN
    RAISE EXCEPTION 'A visit has 2 to 4 people' USING ERRCODE = '22023', DETAIL = 'visit_size';
  END IF;

  v_first := _orders->0;
  v_vendor_id := NULLIF(v_first->>'vendor_id', '')::uuid;
  v_scheduled_date := NULLIF(v_first->>'scheduled_date', '')::date;
  v_raw_slot := COALESCE(v_first->>'scheduled_time_slot', '');
  v_normalized_slot := public.collection_slot_key(v_raw_slot);

  IF v_vendor_id IS NULL OR v_scheduled_date IS NULL OR v_normalized_slot IS NULL THEN
    RAISE EXCEPTION 'Unsupported collection slot' USING ERRCODE = '22023';
  END IF;
  IF _slot_capacity IS NULL OR _slot_capacity < 0 THEN
    RAISE EXCEPTION 'Slot capacity is unavailable' USING ERRCODE = '22023';
  END IF;

  FOR v_entry IN SELECT * FROM jsonb_array_elements(_orders) LOOP
    IF NULLIF(v_entry->>'vendor_id', '')::uuid IS DISTINCT FROM v_vendor_id
      OR NULLIF(v_entry->>'scheduled_date', '')::date IS DISTINCT FROM v_scheduled_date
      OR COALESCE(v_entry->>'scheduled_time_slot', '') <> v_raw_slot
      OR (v_entry->>'user_id') IS DISTINCT FROM (v_first->>'user_id')
      OR COALESCE(v_entry->>'address_id', '') <> COALESCE(v_first->>'address_id', '') THEN
      RAISE EXCEPTION 'Every order of a visit has the same lab, time and address' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_vendor_id::text || '|' || v_scheduled_date::text || '|' || v_normalized_slot, 0));

  IF public.booked_visits_in_slot(v_vendor_id, v_scheduled_date, v_normalized_slot) >= _slot_capacity THEN
    RAISE EXCEPTION 'Collection slot is fully booked' USING ERRCODE = 'P0001', DETAIL = 'slot_capacity_reached';
  END IF;

  FOR v_entry IN SELECT * FROM jsonb_array_elements(_orders) LOOP
    INSERT INTO public.orders (
      user_id, address_id, scheduled_date, scheduled_time_slot, subtotal, discount,
      total, payment_method, status, payment_status, coupon_code,
      special_instructions, vendor_id, lab_name, test_name, client_idempotency_key,
      family_member_id, visit_group_id, collection_fee, platform_fee, lab_amount
    ) VALUES (
      (v_entry->>'user_id')::uuid,
      NULLIF(v_entry->>'address_id', '')::uuid,
      v_scheduled_date,
      NULLIF(v_entry->>'scheduled_time_slot', ''),
      COALESCE((v_entry->>'subtotal')::numeric, 0),
      COALESCE((v_entry->>'discount')::numeric, 0),
      COALESCE((v_entry->>'total')::numeric, 0),
      NULLIF(v_entry->>'payment_method', ''),
      COALESCE(NULLIF(v_entry->>'status', ''), 'confirmed'),
      COALESCE(NULLIF(v_entry->>'payment_status', ''), 'completed'),
      NULL,
      NULLIF(v_entry->>'special_instructions', ''),
      v_vendor_id,
      NULLIF(v_entry->>'lab_name', ''),
      NULLIF(v_entry->>'test_name', ''),
      NULLIF(v_entry->>'client_idempotency_key', ''),
      NULLIF(v_entry->>'family_member_id', '')::uuid,
      v_group,
      COALESCE((v_entry->>'collection_fee')::numeric, 0),
      COALESCE((v_entry->>'platform_fee')::numeric, 0),
      COALESCE((v_entry->>'lab_amount')::numeric, 0)
    )
    RETURNING * INTO v_order;
    RETURN NEXT v_order;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.create_visit_orders_with_slot_capacity(jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_visit_orders_with_slot_capacity(jsonb, integer) TO service_role;

-- Cancelling one person cancels only their order. If that order carried the visit's
-- fees, they move to the earliest order still on the visit, so the fees are still
-- charged once while anyone is being collected, and not at all once nobody is.
CREATE OR REPLACE FUNCTION public.cancel_order_by_customer(
  _order_id uuid,
  _user_id uuid,
  _reason text
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_reason text := left(btrim(COALESCE(_reason, '')), 200);
  v_collection numeric;
  v_platform numeric;
  v_heir uuid;
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'cancel_order_by_customer is server-only' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = _order_id AND user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE = 'P0002';
  END IF;
  IF lower(COALESCE(v_order.status, '')) = 'cancelled' THEN
    RETURN v_order;
  END IF;
  IF NOT public.customer_can_change_order(v_order) THEN
    RAISE EXCEPTION 'A collection partner is already assigned. Please contact support to change this booking.'
      USING ERRCODE = '22023', DETAIL = 'partner_assigned';
  END IF;

  UPDATE public.orders
  SET status = 'cancelled',
      cancellation_reason = 'Cancelled by patient' || CASE WHEN v_reason <> '' THEN ': ' || v_reason ELSE '' END,
      cancelled_at = now()
  WHERE id = _order_id
  RETURNING * INTO v_order;

  v_collection := COALESCE(v_order.collection_fee, 0);
  v_platform := COALESCE(v_order.platform_fee, 0);
  IF v_order.visit_group_id IS NOT NULL AND (v_collection > 0 OR v_platform > 0) THEN
    SELECT id INTO v_heir
    FROM public.orders
    WHERE visit_group_id = v_order.visit_group_id
      AND id <> v_order.id
      AND lower(COALESCE(status, '')) <> 'cancelled'
    ORDER BY created_at, id
    LIMIT 1
    FOR UPDATE;

    IF v_heir IS NOT NULL THEN
      UPDATE public.orders
      SET collection_fee = COALESCE(collection_fee, 0) + v_collection,
          platform_fee = COALESCE(platform_fee, 0) + v_platform,
          total = COALESCE(total, 0) + v_collection + v_platform,
          lab_amount = COALESCE(lab_amount, 0) + v_collection
      WHERE id = v_heir;

      UPDATE public.orders
      SET collection_fee = 0,
          platform_fee = 0,
          total = GREATEST(0, COALESCE(total, 0) - v_collection - v_platform),
          lab_amount = GREATEST(0, COALESCE(lab_amount, 0) - v_collection)
      WHERE id = v_order.id
      RETURNING * INTO v_order;
    END IF;
  END IF;

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_order_by_customer(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_by_customer(uuid, uuid, text) TO service_role;

-- A visit moves as a whole: every person still on it moves together, once, and the
-- visit takes one place in the new slot. A single-person order behaves as before.
CREATE OR REPLACE FUNCTION public.reschedule_order_with_slot_capacity(
  _order_id uuid,
  _user_id uuid,
  _scheduled_date date,
  _scheduled_time_slot text,
  _slot_capacity integer
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_member public.orders;
  v_visit uuid;
  v_normalized_slot text;
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'reschedule_order_with_slot_capacity is server-only' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = _order_id AND user_id = _user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE = 'P0002';
  END IF;
  IF lower(COALESCE(v_order.status, '')) = 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled orders cannot be rescheduled' USING ERRCODE = '22023';
  END IF;

  v_visit := COALESCE(v_order.visit_group_id, v_order.id);

  -- Every person still on the visit must be movable (locked in a fixed order).
  FOR v_member IN
    SELECT * FROM public.orders
    WHERE COALESCE(visit_group_id, id) = v_visit
      AND user_id = _user_id
      AND lower(COALESCE(status, '')) <> 'cancelled'
    ORDER BY id
    FOR UPDATE
  LOOP
    IF NOT public.customer_can_change_order(v_member) THEN
      RAISE EXCEPTION 'A collection partner is already assigned. Please contact support to change this booking.'
        USING ERRCODE = '22023', DETAIL = 'partner_assigned';
    END IF;
    IF COALESCE(v_member.reschedule_count, 0) >= 1 THEN
      RAISE EXCEPTION 'This booking has already been rescheduled once. You can still cancel it.'
        USING ERRCODE = '22023', DETAIL = 'already_rescheduled';
    END IF;
  END LOOP;

  v_normalized_slot := public.collection_slot_key(_scheduled_time_slot);
  IF v_order.vendor_id IS NULL OR v_normalized_slot IS NULL OR _slot_capacity IS NULL OR _slot_capacity < 0 THEN
    RAISE EXCEPTION 'Slot capacity is unavailable' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_order.vendor_id::text || '|' || _scheduled_date::text || '|' || v_normalized_slot, 0));

  IF public.booked_visits_in_slot(v_order.vendor_id, _scheduled_date, v_normalized_slot, v_visit) >= _slot_capacity THEN
    RAISE EXCEPTION 'Collection slot is fully booked' USING ERRCODE = 'P0001', DETAIL = 'slot_capacity_reached';
  END IF;

  UPDATE public.orders
  SET scheduled_date = _scheduled_date,
      scheduled_time_slot = _scheduled_time_slot,
      reschedule_count = reschedule_count + 1,
      rescheduled_at = now()
  WHERE COALESCE(visit_group_id, id) = v_visit
    AND user_id = _user_id
    AND lower(COALESCE(status, '')) <> 'cancelled';

  SELECT * INTO v_order FROM public.orders WHERE id = _order_id;
  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.reschedule_order_with_slot_capacity(uuid, uuid, date, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reschedule_order_with_slot_capacity(uuid, uuid, date, text, integer) TO service_role;

-- Same guard as 20261112100000, plus: the app can't move an order between visits.
CREATE OR REPLACE FUNCTION public.guard_order_booking_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- A cancelled order stays cancelled, so a lab working from an old screen
  -- can't revive a booking the patient cancelled.
  IF lower(COALESCE(OLD.status, '')) = 'cancelled' AND lower(COALESCE(NEW.status, '')) <> 'cancelled' THEN
    RAISE EXCEPTION 'This order was cancelled and cannot be changed' USING ERRCODE = '22023', DETAIL = 'order_cancelled';
  END IF;

  IF current_user IN ('authenticated', 'anon') AND (
       NEW.status IS DISTINCT FROM OLD.status
    OR NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date
    OR NEW.scheduled_time_slot IS DISTINCT FROM OLD.scheduled_time_slot
    OR NEW.address_id IS DISTINCT FROM OLD.address_id
    OR NEW.family_member_id IS DISTINCT FROM OLD.family_member_id
    OR NEW.visit_group_id IS DISTINCT FROM OLD.visit_group_id
    OR NEW.lab_name IS DISTINCT FROM OLD.lab_name
    OR NEW.test_name IS DISTINCT FROM OLD.test_name
    OR NEW.cancellation_reason IS DISTINCT FROM OLD.cancellation_reason
    OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
    OR NEW.reschedule_count IS DISTINCT FROM OLD.reschedule_count
    OR NEW.rescheduled_at IS DISTINCT FROM OLD.rescheduled_at
    OR NEW.meet_link IS DISTINCT FROM OLD.meet_link
    OR NEW.call_status_at IS DISTINCT FROM OLD.call_status_at
  ) THEN
    RAISE EXCEPTION 'Booking changes go through the app''s cancel and reschedule options' USING ERRCODE = '42501';
  END IF;

  IF current_user IN ('authenticated', 'anon') AND (
       NEW.consult_rating IS DISTINCT FROM OLD.consult_rating
    OR NEW.consult_review IS DISTINCT FROM OLD.consult_review
    OR NEW.consult_rated_at IS DISTINCT FROM OLD.consult_rated_at
  ) AND NOT (
       lower(COALESCE(OLD.status, '')) IN ('completed', 'report_ready', 'report_delivered')
    AND COALESCE(OLD.test_name, '') ~* '^(Video Call|Audio Call|Physical Appointment|Clinic Visit) with '
  ) THEN
    RAISE EXCEPTION 'Only a finished doctor consultation can be rated' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
