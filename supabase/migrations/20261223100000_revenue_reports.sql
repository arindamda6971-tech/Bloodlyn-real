-- Admin's Revenue page from real records (the owner, 23 Dec 2026), read by `bridge-revenue`.
--
-- BloodLyn's income is what it really took: each deduction from a lab's wallet (commission +
-- the patient's platform fee), less those given back on a cancel, plus money that came some
-- other way and was written down by Admin (a sponsor banner, a joining fee). A booking alone
-- is never income. Everything is added up here, so the page gets a few numbers, not orders.
-- Days are India's.

-- Money that has no booking behind it. A wrong entry is marked removed, never deleted.
CREATE TABLE IF NOT EXISTS public.other_income (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('sponsor', 'joining_fee', 'other')),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  -- The lab it came from, if one.
  vendor_id uuid,
  note text NOT NULL,
  received_on date NOT NULL,
  request_key text UNIQUE,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_by text,
  removed_at timestamptz
);
ALTER TABLE public.other_income ENABLE ROW LEVEL SECURITY; -- server only
REVOKE ALL ON public.other_income FROM anon, authenticated;
GRANT SELECT ON public.other_income TO service_role;

CREATE INDEX IF NOT EXISTS lab_wallet_entries_when_idx ON public.lab_wallet_entries (created_at DESC);

/** A lab's name for its orders and wallet (the open centre first, when it has two). */
CREATE OR REPLACE FUNCTION public.revenue_lab_name(_vendor uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT dc.name FROM public.diagnostic_centers dc WHERE coalesce(dc.vendor_id, dc.id) = _vendor
  ORDER BY dc.is_active DESC NULLS LAST, dc.created_at DESC LIMIT 1;
$$;

/** BloodLyn's income between two days, both included. */
CREATE OR REPLACE FUNCTION public.revenue_income(_from date, _to date)
RETURNS TABLE (commission numeric, platform_fee numeric, other numeric, bookings bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH e AS (
    SELECT CASE WHEN kind = 'charge' THEN 1 ELSE -1 END AS sign, detail
    FROM public.lab_wallet_entries
    WHERE kind IN ('charge', 'refund')
      AND created_at >= _from::timestamp AT TIME ZONE 'Asia/Kolkata' AND created_at < (_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
  )
  SELECT
    coalesce((SELECT sum(sign * (detail->>'commission')::numeric) FROM e), 0),
    coalesce((SELECT sum(sign * (detail->>'platform_fee')::numeric) FROM e), 0),
    coalesce((SELECT sum(amount) FROM public.other_income WHERE removed_at IS NULL AND received_on BETWEEN _from AND _to), 0),
    coalesce((SELECT sum(sign) FROM e), 0)::bigint;
$$;

-- The Overview: income, what labs did, how patients paid, each day (each month over a long
-- time) and each lab. _from NULL: since the first booking. _to NULL: today.
CREATE OR REPLACE FUNCTION public.revenue_overview(_from date DEFAULT NULL, _to date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_to date := least(coalesce(_to, (now() AT TIME ZONE 'Asia/Kolkata')::date), (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_from date := _from;
  v_start timestamptz;
  v_end timestamptz;
  v_step text;
  v_result jsonb;
BEGIN
  IF v_from IS NULL THEN
    v_from := least(
      ((SELECT min(created_at) FROM public.orders) AT TIME ZONE 'Asia/Kolkata')::date,
      ((SELECT min(created_at) FROM public.lab_wallet_entries) AT TIME ZONE 'Asia/Kolkata')::date,
      (SELECT min(received_on) FROM public.other_income WHERE removed_at IS NULL));
  END IF;
  v_from := greatest(least(coalesce(v_from, v_to), v_to), v_to - 3660);
  v_start := v_from::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_end := (v_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_step := CASE WHEN v_to - v_from > 92 THEN 'month' ELSE 'day' END;

  WITH o AS (
    SELECT o.vendor_id, o.lab_name, lower(coalesce(o.status, '')) AS status, coalesce(o.total, 0) AS total,
      greatest(coalesce(o.lab_amount - coalesce(o.collection_fee, 0), o.subtotal - coalesce(o.discount, 0), 0), 0) AS tests,
      CASE WHEN lower(coalesce(o.payment_status, '')) = 'paid' AND lower(coalesce(o.payment_method, '')) IN ('cash', 'online') THEN lower(o.payment_method) END AS paid_by,
      o.created_at >= v_start AND o.created_at < v_end AS booked,
      lower(coalesce(o.status, '')) <> 'cancelled' AND o.sample_collected_at >= v_start AND o.sample_collected_at < v_end AS collected,
      date_trunc(v_step, o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS booked_on,
      date_trunc(v_step, o.sample_collected_at AT TIME ZONE 'Asia/Kolkata')::date AS collected_on
    FROM public.orders o
    WHERE ((o.created_at >= v_start AND o.created_at < v_end) OR (o.sample_collected_at >= v_start AND o.sample_collected_at < v_end))
      AND NOT public.is_doctor_order(o.test_name, o.order_number)
  ), e AS (
    SELECT vendor_id, kind, amount, CASE kind WHEN 'charge' THEN 1 WHEN 'refund' THEN -1 ELSE 0 END AS sign,
      coalesce((detail->>'commission')::numeric, 0) AS commission, coalesce((detail->>'platform_fee')::numeric, 0) AS platform_fee,
      date_trunc(v_step, created_at AT TIME ZONE 'Asia/Kolkata')::date AS on_day
    FROM public.lab_wallet_entries WHERE created_at >= v_start AND created_at < v_end
  ), x AS (
    SELECT amount, date_trunc(v_step, received_on::timestamp)::date AS on_day
    FROM public.other_income WHERE removed_at IS NULL AND received_on BETWEEN v_from AND v_to
  ), days AS (
    SELECT d::date AS day FROM generate_series(date_trunc(v_step, v_from::timestamp), v_to::timestamp, ('1 ' || v_step)::interval) d
  ), by_entry AS (
    SELECT on_day, sum(sign * commission) AS commission, sum(sign * platform_fee) AS platform_fee FROM e GROUP BY on_day
  ), lab_income AS (
    SELECT vendor_id, sum(sign * commission) AS commission, sum(sign * platform_fee) AS platform_fee FROM e WHERE sign <> 0 GROUP BY vendor_id
  ), lab_orders AS (
    SELECT vendor_id, max(lab_name) AS lab_name, count(*) FILTER (WHERE booked) AS booked, count(*) FILTER (WHERE collected) AS collected,
      coalesce(sum(tests) FILTER (WHERE collected), 0) AS tests
    FROM o WHERE vendor_id IS NOT NULL GROUP BY vendor_id
  )
  SELECT jsonb_build_object(
    'from', v_from, 'to', v_to, 'step', v_step,
    'income', (SELECT to_jsonb(i) FROM public.revenue_income(v_from, v_to) i),
    -- The same number of days just before, to compare with.
    'before', CASE WHEN _from IS NOT NULL THEN (SELECT to_jsonb(i) FROM public.revenue_income(v_from - (v_to - v_from) - 1, v_from - 1) i) END,
    'bookings', (SELECT jsonb_build_object(
      'booked', count(*) FILTER (WHERE booked), 'cancelled', count(*) FILTER (WHERE booked AND status = 'cancelled'),
      'collected', count(*) FILTER (WHERE collected), 'tests', coalesce(sum(tests) FILTER (WHERE collected), 0),
      'cash', jsonb_build_object('count', count(*) FILTER (WHERE collected AND paid_by = 'cash'), 'amount', coalesce(sum(total) FILTER (WHERE collected AND paid_by = 'cash'), 0)),
      'online', jsonb_build_object('count', count(*) FILTER (WHERE collected AND paid_by = 'online'), 'amount', coalesce(sum(total) FILTER (WHERE collected AND paid_by = 'online'), 0)),
      'unknown', jsonb_build_object('count', count(*) FILTER (WHERE collected AND paid_by IS NULL), 'amount', coalesce(sum(total) FILTER (WHERE collected AND paid_by IS NULL), 0))
    ) FROM o),
    'wallets', jsonb_build_object(
      'held', (SELECT coalesce(sum(balance), 0) FROM public.lab_wallets),
      'added', (SELECT coalesce(sum(amount), 0) FROM e WHERE kind = 'topup'),
      'corrected', (SELECT coalesce(sum(amount), 0) FROM e WHERE kind = 'adjust'),
      'returned', (SELECT coalesce(-sum(amount), 0) FROM e WHERE kind = 'payout'),
      'on_hold', (SELECT count(*) FROM public.diagnostic_centers WHERE bookings_on_hold AND is_active)),
    'settings', (SELECT jsonb_build_object('started_at', s.started_at, 'demo_money', s.demo_money) FROM public.lab_wallet_settings s WHERE s.id),
    'percent', (SELECT r.percent FROM public.lab_commission_rates r WHERE r.starts_at <= now() ORDER BY r.starts_at DESC, r.id DESC LIMIT 1),
    'days', (SELECT jsonb_agg(jsonb_build_object(
        'day', d.day, 'commission', coalesce(b.commission, 0), 'platform_fee', coalesce(b.platform_fee, 0),
        'other', coalesce((SELECT sum(x.amount) FROM x WHERE x.on_day = d.day), 0),
        'booked', (SELECT count(*) FROM o WHERE o.booked AND o.booked_on = d.day),
        'collected', (SELECT count(*) FROM o WHERE o.collected AND o.collected_on = d.day)) ORDER BY d.day)
      FROM days d LEFT JOIN by_entry b ON b.on_day = d.day),
    'labs', coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.commission + l.platform_fee DESC, l.tests DESC, l.booked DESC) FROM (
        SELECT coalesce(lo.vendor_id, li.vendor_id) AS vendor_id,
          coalesce(public.revenue_lab_name(coalesce(lo.vendor_id, li.vendor_id)), lo.lab_name, 'Lab no longer listed') AS name,
          coalesce(lo.booked, 0) AS booked, coalesce(lo.collected, 0) AS collected, coalesce(lo.tests, 0) AS tests,
          coalesce(li.commission, 0) AS commission, coalesce(li.platform_fee, 0) AS platform_fee
        FROM lab_orders lo FULL JOIN lab_income li ON li.vendor_id = lo.vendor_id
        ORDER BY coalesce(li.commission, 0) + coalesce(li.platform_fee, 0) DESC, coalesce(lo.tests, 0) DESC LIMIT 100
      ) l), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END $$;

-- The Ledger: every movement of money, newest first, a page at a time.
-- _kind: income (what BloodLyn earned: charge, refund, other), taken (charge, refund), or one
-- kind, or NULL for all.
-- "amount" is the movement; "income" is what it changed in BloodLyn's earnings.
CREATE OR REPLACE FUNCTION public.revenue_ledger(
  _from date DEFAULT NULL, _to date DEFAULT NULL, _kind text DEFAULT NULL, _vendor uuid DEFAULT NULL,
  _search text DEFAULT NULL, _limit integer DEFAULT 25, _offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH q AS (
    SELECT nullif(btrim(replace(replace(coalesce(_search, ''), '%', ''), '_', '')), '') AS text
  ), rows AS (
    SELECT 'w' || e.id AS id, e.kind, e.created_at AS at, e.amount, e.balance_after,
      CASE WHEN e.kind IN ('charge', 'refund') THEN -e.amount ELSE 0 END AS income,
      e.vendor_id, public.revenue_lab_name(e.vendor_id) AS lab_name, e.order_id, e.order_number, e.detail, e.note, e.created_by
    FROM public.lab_wallet_entries e
    WHERE (_from IS NULL OR e.created_at >= _from::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND (_to IS NULL OR e.created_at < (_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND (_vendor IS NULL OR e.vendor_id = _vendor)
      AND (_kind IS NULL OR e.kind = _kind OR (_kind IN ('income', 'taken') AND e.kind IN ('charge', 'refund')))
    UNION ALL
    SELECT 'o' || i.id, 'other', (i.received_on::timestamp + interval '12 hours') AT TIME ZONE 'Asia/Kolkata', i.amount, NULL,
      i.amount, i.vendor_id, public.revenue_lab_name(i.vendor_id), NULL, NULL, jsonb_build_object('type', i.kind), i.note, i.created_by
    FROM public.other_income i
    WHERE i.removed_at IS NULL AND (_from IS NULL OR i.received_on >= _from) AND (_to IS NULL OR i.received_on <= _to)
      AND (_vendor IS NULL OR i.vendor_id = _vendor) AND (_kind IS NULL OR _kind IN ('other', 'income'))
  ), found AS (
    SELECT r.* FROM rows r, q
    WHERE q.text IS NULL OR concat_ws(' ', r.lab_name, r.order_number, r.note, r.detail->>'test_name') ILIKE '%' || q.text || '%'
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM found),
    'income', (SELECT coalesce(sum(income), 0) FROM found),
    'commission', (SELECT coalesce(sum(CASE kind WHEN 'charge' THEN 1 WHEN 'refund' THEN -1 ELSE 0 END * coalesce((detail->>'commission')::numeric, 0)), 0) FROM found),
    'platform_fee', (SELECT coalesce(sum(CASE kind WHEN 'charge' THEN 1 WHEN 'refund' THEN -1 ELSE 0 END * coalesce((detail->>'platform_fee')::numeric, 0)), 0) FROM found),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.at DESC, p.id DESC) FROM (
      SELECT * FROM found ORDER BY at DESC, id DESC LIMIT least(greatest(coalesce(_limit, 25), 1), 1000) OFFSET greatest(coalesce(_offset, 0), 0)
    ) p), '[]'::jsonb)
  );
$$;

/** Admin writes down money that came without a booking. The same request is saved once. */
CREATE OR REPLACE FUNCTION public.other_income_add(_kind text, _amount numeric, _vendor uuid, _note text, _received_on date, _by text, _request_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _kind IS NULL OR _kind NOT IN ('sponsor', 'joining_fee', 'other') THEN
    RAISE EXCEPTION 'Choose what the money was for' USING ERRCODE = '22023', DETAIL = 'invalid_kind';
  END IF;
  IF _amount IS NULL OR _amount <= 0 OR _amount > 10000000 OR _amount <> round(_amount, 2) THEN
    RAISE EXCEPTION 'Enter an amount' USING ERRCODE = '22023', DETAIL = 'invalid_amount';
  END IF;
  IF coalesce(length(btrim(_note)), 0) < 3 THEN
    RAISE EXCEPTION 'Write who paid and how' USING ERRCODE = '22023', DETAIL = 'reason_required';
  END IF;
  IF _received_on IS NULL OR _received_on > (now() AT TIME ZONE 'Asia/Kolkata')::date OR _received_on < date '2024-01-01' THEN
    RAISE EXCEPTION 'Choose the day the money came' USING ERRCODE = '22023', DETAIL = 'invalid_date';
  END IF;
  IF _vendor IS NOT NULL AND NOT public.lab_wallet_known(_vendor) THEN
    RAISE EXCEPTION 'Lab not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.other_income (kind, amount, vendor_id, note, received_on, created_by, request_key)
  VALUES (_kind, _amount, _vendor, left(btrim(_note), 300), _received_on, _by, _request_key)
  ON CONFLICT (request_key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.other_income_remove(_id bigint, _by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.other_income SET removed_at = now(), removed_by = _by WHERE id = _id AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'This entry is already removed' USING ERRCODE = 'P0002'; END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['revenue_lab_name(uuid)', 'revenue_income(date, date)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'revenue_overview(date, date)', 'revenue_ledger(date, date, text, uuid, text, integer, integer)',
    'other_income_add(text, numeric, uuid, text, date, text, text)', 'other_income_remove(bigint, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
