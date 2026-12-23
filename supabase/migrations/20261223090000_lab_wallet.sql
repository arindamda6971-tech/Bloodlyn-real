-- Lab wallet (the owner, 17 and 23 Dec 2026).
--
-- The patient pays the lab at home, in cash or on the lab's own UPI QR; BloodLyn never
-- touches that money. The lab keeps an advance balance with BloodLyn instead, and at each
-- collection BloodLyn takes from it:
--     commission: a percent of the tests total (after the lab's own offer, without the
--                 collection fee), at the rate in force on the day of booking
--   + the patient's platform fee on that order (the lab collected it for BloodLyn).
-- Below the minimum balance the lab gets no NEW bookings; it still finishes those it has.
--
-- The wallet lives here, beside the bookings, so the deduction is saved in the same step as
-- the collection and can't be lost between two projects. Everything is server only: the lab
-- reads it through Partner `lab-wallet`, Admin through `bridge-revenue`.
--
-- Nothing starts by applying this: `lab_wallet_settings.started_at` is empty until Admin
-- turns the rules on. Only orders booked after that are charged. Adding money is a demo
-- (`demo_money`): no payment gateway yet, so real money must not be counted from it.

-- ─── 1. Settings, the rate and its history ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.lab_wallet_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- When Admin turned the rules on; NULL = off (nobody is charged or stopped).
  started_at timestamptz,
  minimum_balance numeric(12, 2) NOT NULL DEFAULT 2000,
  warning_balance numeric(12, 2) NOT NULL DEFAULT 3000,
  suggested_amount numeric(12, 2) NOT NULL DEFAULT 5000,
  -- true: "Add money" adds it without any payment. Set to false when a gateway is live.
  demo_money boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
INSERT INTO public.lab_wallet_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- Every rate with the time it began, so an order keeps the rate of the day it was booked.
CREATE TABLE IF NOT EXISTS public.lab_commission_rates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  percent numeric(5, 2) NOT NULL CHECK (percent >= 0 AND percent <= 100),
  starts_at timestamptz NOT NULL DEFAULT now(),
  set_by text
);
INSERT INTO public.lab_commission_rates (percent, starts_at, set_by)
SELECT 5, '-infinity', 'launch rate'
WHERE NOT EXISTS (SELECT 1 FROM public.lab_commission_rates);

-- ─── 2. Balances and every change to them ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.lab_wallets (
  -- The lab as orders name it: diagnostic_centers.vendor_id, else the centre's own id.
  vendor_id uuid PRIMARY KEY,
  balance numeric(12, 2) NOT NULL DEFAULT 0,
  -- A small photo of the lab's own UPI QR (a data: image, no file storage), which the lab's
  -- sample collectors show patients who pay online.
  payment_qr text,
  -- When the balance first reached the minimum: until then the lab's dashboard is locked by
  -- "add money first" (the owner's rule, 2026-12-23).
  first_ready_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lab_wallet_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vendor_id uuid NOT NULL REFERENCES public.lab_wallets(vendor_id),
  -- topup: the lab added money; charge: taken at a collection; refund: a charge given back
  -- (cancelled after collection); adjust: Admin, by hand, with a reason; payout: the lab
  -- left BloodLyn and its whole balance, the minimum included, went back to it.
  kind text NOT NULL CHECK (kind IN ('topup', 'charge', 'refund', 'adjust', 'payout')),
  -- Added is positive, taken is negative.
  amount numeric(12, 2) NOT NULL,
  balance_after numeric(12, 2) NOT NULL,
  -- No foreign key: the lab's history stays even if the order is deleted with an account.
  order_id uuid,
  order_number text,
  -- charge: { tests, percent, commission, platform_fee, test_name }; topup: { demo }
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  note text,
  created_by text,
  request_key text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One charge and one refund per order, ever (a repeat sample is free of commission too).
CREATE UNIQUE INDEX IF NOT EXISTS lab_wallet_entries_order_once ON public.lab_wallet_entries (order_id, kind) WHERE order_id IS NOT NULL;
-- A double tap on "Add money" adds it once.
CREATE UNIQUE INDEX IF NOT EXISTS lab_wallet_entries_request_once ON public.lab_wallet_entries (request_key) WHERE request_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS lab_wallet_entries_lab_idx ON public.lab_wallet_entries (vendor_id, id DESC);

ALTER TABLE public.lab_wallet_settings ENABLE ROW LEVEL SECURITY; -- server only, all four
ALTER TABLE public.lab_commission_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_wallet_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lab_wallet_settings, public.lab_commission_rates, public.lab_wallets, public.lab_wallet_entries FROM anon, authenticated;
GRANT SELECT ON public.lab_wallet_settings, public.lab_commission_rates, public.lab_wallets, public.lab_wallet_entries TO service_role;

-- ─── 3. "Closed" in the app while the balance is under the minimum ─────────────────────
-- Copied onto the lab so screens need no extra read. The name says nothing about money,
-- because patients' apps can read it.
ALTER TABLE public.diagnostic_centers ADD COLUMN IF NOT EXISTS bookings_on_hold boolean NOT NULL DEFAULT false;

/** Whether this lab takes no new bookings now: the rules are on and it is under the minimum. */
CREATE OR REPLACE FUNCTION public.lab_wallet_on_hold(_vendor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((
    SELECT s.started_at IS NOT NULL
       AND coalesce((SELECT w.balance FROM public.lab_wallets w WHERE w.vendor_id = _vendor), 0) < s.minimum_balance
    FROM public.lab_wallet_settings s WHERE s.id
  ), false);
$$;

/** Whether BloodLyn lists this lab (orders name a lab by vendor_id, else the centre's own id). */
CREATE OR REPLACE FUNCTION public.lab_wallet_known(_vendor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.diagnostic_centers dc WHERE coalesce(dc.vendor_id, dc.id) = _vendor);
$$;

/** Puts the flag right for one lab, or for every lab (NULL). */
CREATE OR REPLACE FUNCTION public.lab_wallet_refresh_holds(_vendor uuid DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.diagnostic_centers dc
  SET bookings_on_hold = public.lab_wallet_on_hold(coalesce(dc.vendor_id, dc.id))
  WHERE (_vendor IS NULL OR coalesce(dc.vendor_id, dc.id) = _vendor)
    AND dc.bookings_on_hold IS DISTINCT FROM public.lab_wallet_on_hold(coalesce(dc.vendor_id, dc.id));
$$;

-- A lab that joins later starts under the same rule.
CREATE OR REPLACE FUNCTION public.lab_wallet_new_lab()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.bookings_on_hold := public.lab_wallet_on_hold(coalesce(NEW.vendor_id, NEW.id));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS lab_wallet_new_lab ON public.diagnostic_centers;
CREATE TRIGGER lab_wallet_new_lab BEFORE INSERT OR UPDATE OF vendor_id ON public.diagnostic_centers
  FOR EACH ROW EXECUTE FUNCTION public.lab_wallet_new_lab();

-- The rule itself, whatever screen or app version sends the booking. The same words and
-- code as a lab paused for missed visits, so app versions already on phones show it well.
-- Doctor consultations are not part of the wallet.
CREATE OR REPLACE FUNCTION public.refuse_booking_low_balance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.vendor_id IS NOT NULL
     AND NOT public.is_doctor_order(NEW.test_name, NEW.order_number)
     AND public.lab_wallet_on_hold(NEW.vendor_id)
     AND public.lab_wallet_known(NEW.vendor_id) THEN
    RAISE EXCEPTION 'This lab isn''t taking new bookings right now. Please choose another lab.' USING ERRCODE = '22023', DETAIL = 'lab_paused';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS refuse_booking_low_balance ON public.orders;
CREATE TRIGGER refuse_booking_low_balance BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.refuse_booking_low_balance();

-- ─── 4. One change to a balance ────────────────────────────────────────────────────────
-- The lab's row is locked first, so two changes at once line up. The same order and kind,
-- or the same request, is applied once: a repeat returns the entry already there.
CREATE OR REPLACE FUNCTION public.lab_wallet_post(
  _vendor uuid, _kind text, _amount numeric, _order_id uuid, _order_number text,
  _detail jsonb, _note text, _by text, _request_key text
)
RETURNS public.lab_wallet_entries LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_balance numeric(12, 2);
  v_entry public.lab_wallet_entries;
BEGIN
  INSERT INTO public.lab_wallets (vendor_id) VALUES (_vendor) ON CONFLICT (vendor_id) DO NOTHING;
  SELECT balance INTO v_balance FROM public.lab_wallets WHERE vendor_id = _vendor FOR UPDATE;

  SELECT * INTO v_entry FROM public.lab_wallet_entries e
  WHERE (_order_id IS NOT NULL AND e.order_id = _order_id AND e.kind = _kind)
     OR (_request_key IS NOT NULL AND e.request_key = _request_key)
  LIMIT 1;
  IF FOUND THEN RETURN v_entry; END IF;

  v_balance := v_balance + round(_amount, 2);
  INSERT INTO public.lab_wallet_entries (vendor_id, kind, amount, balance_after, order_id, order_number, detail, note, created_by, request_key)
  VALUES (_vendor, _kind, round(_amount, 2), v_balance, _order_id, _order_number, coalesce(_detail, '{}'::jsonb), _note, _by, _request_key)
  RETURNING * INTO v_entry;
  UPDATE public.lab_wallets
  SET balance = v_balance, updated_at = now(),
      first_ready_at = coalesce(first_ready_at, CASE WHEN v_balance >= (SELECT minimum_balance FROM public.lab_wallet_settings WHERE id) THEN now() END)
  WHERE vendor_id = _vendor;
  PERFORM public.lab_wallet_refresh_holds(_vendor);
  RETURN v_entry;
END $$;

-- ─── 5. Taken at collection, given back on a cancel after it ───────────────────────────
/** A BP or ECG visit with no blood test in it (same rule as _shared/payment-status.ts). */
CREATE OR REPLACE FUNCTION public.is_vitals_order(_test_name text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(coalesce(_test_name, '')) <> '' AND NOT EXISTS (
    SELECT 1 FROM regexp_split_to_table(_test_name, '\|') AS item
    WHERE btrim(item) <> '' AND btrim(item) !~* '(home\s*bp|bp\s*check|blood\s*pressure|ecg|electrocardiogram)'
  );
$$;

-- Charges one order if it is due: booked after the rules began, and collected (a code or the
-- patient's Yes stamps sample_collected_at; a BP / ECG visit the patient confirmed is
-- "completed", which stamps it too) or paid at home, which only follows the visit.
CREATE OR REPLACE FUNCTION public.lab_wallet_charge_order(_order public.orders)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_settings public.lab_wallet_settings;
  v_percent numeric(5, 2);
  v_tests numeric(12, 2);
  v_commission numeric(12, 2);
  v_fee numeric(12, 2);
  v_entry public.lab_wallet_entries;
  v_before numeric(12, 2);
  v_kind text;
BEGIN
  SELECT * INTO v_settings FROM public.lab_wallet_settings WHERE id;
  IF v_settings.started_at IS NULL OR _order.created_at < v_settings.started_at THEN RETURN; END IF;
  IF _order.vendor_id IS NULL OR lower(coalesce(_order.status, '')) = 'cancelled'
     OR public.is_doctor_order(_order.test_name, _order.order_number) THEN RETURN; END IF;
  -- An old order of a lab that is no longer listed has no wallet.
  IF NOT public.lab_wallet_known(_order.vendor_id) THEN RETURN; END IF;
  IF _order.sample_collected_at IS NULL
     AND NOT (lower(coalesce(_order.payment_status, '')) = 'paid' AND lower(coalesce(_order.payment_method, '')) IN ('cash', 'online')) THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.lab_wallet_entries WHERE order_id = _order.id AND kind = 'charge') THEN RETURN; END IF;

  SELECT percent INTO v_percent FROM public.lab_commission_rates
  WHERE starts_at <= _order.created_at ORDER BY starts_at DESC, id DESC LIMIT 1;
  v_percent := coalesce(v_percent, 0);
  -- lab_amount = tests - the lab's own offer + its collection fee.
  v_tests := greatest(coalesce(_order.lab_amount - coalesce(_order.collection_fee, 0), _order.subtotal - coalesce(_order.discount, 0), 0), 0);
  v_commission := round(v_tests * v_percent / 100, 2);
  v_fee := greatest(coalesce(_order.platform_fee, 0), 0);

  v_entry := public.lab_wallet_post(
    _order.vendor_id, 'charge', -(v_commission + v_fee), _order.id, _order.order_number,
    jsonb_build_object('tests', v_tests, 'percent', v_percent, 'commission', v_commission, 'platform_fee', v_fee, 'test_name', _order.test_name),
    NULL, 'collection', NULL);

  -- The lab hears once as the balance passes each line (bell and phone, booking-watchdog).
  v_before := v_entry.balance_after - v_entry.amount;
  v_kind := CASE
    WHEN v_before >= v_settings.minimum_balance AND v_entry.balance_after < v_settings.minimum_balance THEN 'wallet_paused'
    WHEN v_before >= v_settings.warning_balance AND v_entry.balance_after < v_settings.warning_balance THEN 'wallet_low'
  END;
  IF v_kind IS NOT NULL THEN
    INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload)
    VALUES (_order.id, _order.vendor_id, v_kind, v_kind || ':' || _order.id,
      jsonb_build_object('balance', v_entry.balance_after, 'minimum', v_settings.minimum_balance))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
END $$;

/** Cancelled after its charge: the lab gets the whole deduction back, once. */
CREATE OR REPLACE FUNCTION public.lab_wallet_refund_order(_order public.orders)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_charge public.lab_wallet_entries;
BEGIN
  SELECT * INTO v_charge FROM public.lab_wallet_entries WHERE order_id = _order.id AND kind = 'charge';
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.lab_wallet_post(v_charge.vendor_id, 'refund', -v_charge.amount, _order.id, v_charge.order_number,
    v_charge.detail, 'Booking cancelled after collection', 'cancelled', NULL);
END $$;

ALTER TABLE public.lab_alert_outbox DROP CONSTRAINT IF EXISTS lab_alert_outbox_kind_check;
ALTER TABLE public.lab_alert_outbox ADD CONSTRAINT lab_alert_outbox_kind_check CHECK (kind IN (
  'remind_accept', 'remind_accept_urgent', 'remind_assign', 'remind_assign_urgent',
  'released', 'patient_cancelled', 'patient_moved', 'missed_visit',
  'move_accepted', 'move_declined', 'dispute_decided', 'rated',
  'wallet_low', 'wallet_paused'
));

-- A problem with the wallet must never stop a collector from marking a sample collected:
-- it is only logged, and lab_wallet_catch_up charges the order when the wallet is next opened.
CREATE OR REPLACE FUNCTION public.lab_wallet_follow_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    IF lower(coalesce(NEW.status, '')) = 'cancelled' THEN
      PERFORM public.lab_wallet_refund_order(NEW);
    ELSE
      PERFORM public.lab_wallet_charge_order(NEW);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lab wallet skipped for order %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS lab_wallet_follow_order ON public.orders;
CREATE TRIGGER lab_wallet_follow_order AFTER UPDATE ON public.orders
  FOR EACH ROW
  WHEN (NEW.vendor_id IS NOT NULL AND (
    OLD.status IS DISTINCT FROM NEW.status
    OR OLD.payment_status IS DISTINCT FROM NEW.payment_status
    OR OLD.sample_collected_at IS DISTINCT FROM NEW.sample_collected_at))
  EXECUTE FUNCTION public.lab_wallet_follow_order();

/** Orders of the last 90 days the trigger missed (it only logs its own failures). */
CREATE OR REPLACE FUNCTION public.lab_wallet_catch_up(_vendor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order public.orders;
  v_started timestamptz;
BEGIN
  SELECT started_at INTO v_started FROM public.lab_wallet_settings WHERE id;
  IF v_started IS NULL THEN RETURN; END IF;
  FOR v_order IN
    SELECT o.* FROM public.orders o
    WHERE o.vendor_id = _vendor AND o.created_at >= greatest(v_started, now() - interval '90 days')
      AND lower(coalesce(o.status, '')) <> 'cancelled'
      AND (o.sample_collected_at IS NOT NULL OR (o.payment_status = 'paid' AND o.payment_method IN ('cash', 'online')))
      AND NOT EXISTS (SELECT 1 FROM public.lab_wallet_entries e WHERE e.order_id = o.id AND e.kind = 'charge')
    ORDER BY o.created_at LIMIT 50
  LOOP
    PERFORM public.lab_wallet_charge_order(v_order);
  END LOOP;
  FOR v_order IN
    SELECT o.* FROM public.lab_wallet_entries e JOIN public.orders o ON o.id = e.order_id
    WHERE e.vendor_id = _vendor AND e.kind = 'charge' AND e.created_at >= now() - interval '90 days'
      AND lower(coalesce(o.status, '')) = 'cancelled'
      AND NOT EXISTS (SELECT 1 FROM public.lab_wallet_entries r WHERE r.order_id = o.id AND r.kind = 'refund')
    LIMIT 50
  LOOP
    PERFORM public.lab_wallet_refund_order(v_order);
  END LOOP;
END $$;

-- ─── 6. What the lab sees and does ─────────────────────────────────────────────────────
-- _limit 0: only the numbers (the dashboard's notice and pop-up). _before: older entries.
CREATE OR REPLACE FUNCTION public.lab_wallet_summary(_vendor uuid, _limit integer DEFAULT 0, _before bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.lab_wallet_settings;
  v_limit integer := least(greatest(coalesce(_limit, 0), 0), 100);
  v_balance numeric(12, 2);
  v_has_qr boolean;
  v_ready timestamptz;
  v_each numeric;
  v_entries jsonb;
  v_more boolean := false;
BEGIN
  IF v_limit > 0 AND _before IS NULL THEN PERFORM public.lab_wallet_catch_up(_vendor); END IF;
  SELECT * INTO s FROM public.lab_wallet_settings WHERE id;
  SELECT balance, payment_qr IS NOT NULL, first_ready_at INTO v_balance, v_has_qr, v_ready FROM public.lab_wallets WHERE vendor_id = _vendor;
  v_balance := coalesce(v_balance, 0);
  -- What a booking costs this lab, from its last 20.
  SELECT avg(-c.amount) INTO v_each FROM (
    SELECT amount FROM public.lab_wallet_entries WHERE vendor_id = _vendor AND kind = 'charge' AND amount < 0 ORDER BY id DESC LIMIT 20
  ) c;
  IF v_limit > 0 THEN
    SELECT coalesce(jsonb_agg(to_jsonb(p) - 'n' ORDER BY p.id DESC) FILTER (WHERE p.n <= v_limit), '[]'::jsonb), coalesce(max(p.n), 0) > v_limit
    INTO v_entries, v_more
    FROM (
      SELECT e.id, e.kind, e.amount, e.balance_after, e.order_id, e.order_number, e.detail, e.note, e.created_at,
             row_number() OVER (ORDER BY e.id DESC) AS n
      FROM public.lab_wallet_entries e
      WHERE e.vendor_id = _vendor AND (_before IS NULL OR e.id < _before)
      ORDER BY e.id DESC LIMIT v_limit + 1
    ) p;
  END IF;
  RETURN jsonb_build_object(
    'known', public.lab_wallet_known(_vendor),
    'on', s.started_at IS NOT NULL,
    'on_hold', public.lab_wallet_on_hold(_vendor),
    -- Never had the minimum yet: the lab's very first top-up.
    'first_time', v_ready IS NULL,
    'balance', v_balance,
    'usable', greatest(v_balance - s.minimum_balance, 0),
    'minimum', s.minimum_balance,
    'warning', s.warning_balance,
    'suggested', s.suggested_amount,
    'demo', s.demo_money,
    'percent', (SELECT r.percent FROM public.lab_commission_rates r WHERE r.starts_at <= now() ORDER BY r.starts_at DESC, r.id DESC LIMIT 1),
    -- A change of rate already planned, so the lab hears of it before it starts.
    'next_percent', (SELECT r.percent FROM public.lab_commission_rates r WHERE r.starts_at > now() ORDER BY r.starts_at LIMIT 1),
    'next_from', (SELECT r.starts_at FROM public.lab_commission_rates r WHERE r.starts_at > now() ORDER BY r.starts_at LIMIT 1),
    'bookings_left', CASE WHEN v_each > 0 THEN floor(greatest(v_balance - s.minimum_balance, 0) / v_each) END,
    'has_qr', coalesce(v_has_qr, false),
    'entries', coalesce(v_entries, '[]'::jsonb),
    'more', v_more
  );
END $$;

-- "Add money", demo only: no payment is taken. Refused once demo_money is off.
CREATE OR REPLACE FUNCTION public.lab_wallet_add_money(_vendor uuid, _amount numeric, _request_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.lab_wallet_known(_vendor) THEN
    RAISE EXCEPTION 'Your wallet opens when your lab is live on BloodLyn' USING ERRCODE = 'P0002', DETAIL = 'not_live';
  END IF;
  IF NOT (SELECT demo_money FROM public.lab_wallet_settings WHERE id) THEN
    RAISE EXCEPTION 'Adding money this way is switched off' USING ERRCODE = '22023', DETAIL = 'demo_off';
  END IF;
  IF _amount IS NULL OR _amount <> trunc(_amount) OR _amount < 100 OR _amount > 1000000 THEN
    RAISE EXCEPTION 'Enter a whole amount of ₹100 or more' USING ERRCODE = '22023', DETAIL = 'invalid_amount';
  END IF;
  IF coalesce(length(_request_key), 0) NOT BETWEEN 8 AND 80 THEN
    RAISE EXCEPTION 'Please try again' USING ERRCODE = '22023', DETAIL = 'invalid_request';
  END IF;
  PERFORM public.lab_wallet_post(_vendor, 'topup', _amount, NULL, NULL, jsonb_build_object('demo', true), NULL, 'lab', _vendor || ':' || _request_key);
END $$;

/** The lab's own UPI QR photo, for its Collection page. */
CREATE OR REPLACE FUNCTION public.lab_wallet_qr(_vendor uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT payment_qr FROM public.lab_wallets WHERE vendor_id = _vendor;
$$;

/** The lab saves its QR photo; NULL takes it away. */
CREATE OR REPLACE FUNCTION public.lab_wallet_set_qr(_vendor uuid, _image text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.lab_wallet_known(_vendor) THEN
    RAISE EXCEPTION 'Your wallet opens when your lab is live on BloodLyn' USING ERRCODE = 'P0002', DETAIL = 'not_live';
  END IF;
  IF _image IS NOT NULL AND (length(_image) > 300000 OR _image !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$') THEN
    RAISE EXCEPTION 'Please choose a clear photo of your QR code' USING ERRCODE = '22023', DETAIL = 'invalid_image';
  END IF;
  INSERT INTO public.lab_wallets (vendor_id, payment_qr) VALUES (_vendor, _image)
  ON CONFLICT (vendor_id) DO UPDATE SET payment_qr = excluded.payment_qr, updated_at = now();
END $$;

-- ─── 7. How the patient paid at home: cash, or online on the lab's QR ──────────────────
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_recorded_by text CHECK (payment_recorded_by IN ('collector', 'lab')),
  ADD COLUMN IF NOT EXISTS payment_recorded_at timestamptz;

-- Only the server sets these, and the amounts the commission is worked out from
-- (payment_status, payment_method and the totals are kept by prevent_financial_field_updates).
CREATE OR REPLACE FUNCTION public.protect_wallet_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    NEW.payment_recorded_by := OLD.payment_recorded_by;
    NEW.payment_recorded_at := OLD.payment_recorded_at;
    NEW.lab_amount := OLD.lab_amount;
    NEW.collection_fee := OLD.collection_fee;
    NEW.platform_fee := OLD.platform_fee;
    NEW.vendor_id := OLD.vendor_id;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_wallet_fields ON public.orders;
CREATE TRIGGER protect_wallet_fields BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.protect_wallet_fields();

-- The collector records it once, right after the code (or at the end of a BP / ECG visit,
-- which has no code); the lab can record it when the collector didn't, and correct it.
-- Runs as the caller (service_role), which is who may change the payment on an order.
CREATE OR REPLACE FUNCTION public.record_order_payment(_order_id uuid, _vendor_id uuid, _method text, _by text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_order public.orders;
  v_status text;
  v_known boolean;
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'Server only' USING ERRCODE = '42501';
  END IF;
  IF _method IS NULL OR _method NOT IN ('cash', 'online') OR _by IS NULL OR _by NOT IN ('collector', 'lab') THEN
    RAISE EXCEPTION 'Choose cash or online' USING ERRCODE = '22023', DETAIL = 'invalid_method';
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = _order_id AND vendor_id = _vendor_id FOR UPDATE;
  IF NOT FOUND OR public.is_doctor_order(v_order.test_name, v_order.order_number) THEN
    RAISE EXCEPTION 'Booking not found' USING ERRCODE = 'P0002';
  END IF;
  v_status := lower(coalesce(v_order.status, ''));
  IF v_status = 'cancelled' THEN
    RAISE EXCEPTION 'This booking is cancelled' USING ERRCODE = '22023', DETAIL = 'order_cancelled';
  END IF;
  IF v_order.sample_collected_at IS NULL
     AND NOT (public.is_vitals_order(v_order.test_name) AND v_status IN ('assigned', 'partner_assigned', 'out_for_collection', 'processing'))
     AND NOT (NOT public.is_vitals_order(v_order.test_name) AND v_status = 'processing') THEN
    RAISE EXCEPTION 'The payment is recorded after the sample is collected' USING ERRCODE = '22023', DETAIL = 'not_collected';
  END IF;

  v_known := lower(coalesce(v_order.payment_status, '')) = 'paid' AND lower(coalesce(v_order.payment_method, '')) IN ('cash', 'online');
  IF v_known AND lower(v_order.payment_method) <> _method AND _by = 'collector' THEN
    RAISE EXCEPTION 'The payment is already recorded. Ask your lab to correct it.' USING ERRCODE = '22023', DETAIL = 'already_recorded';
  END IF;
  IF NOT v_known OR lower(v_order.payment_method) <> _method THEN
    UPDATE public.orders
    SET payment_method = _method, payment_status = 'paid', payment_recorded_by = _by, payment_recorded_at = now(), updated_at = now()
    WHERE id = v_order.id;
  END IF;
  RETURN jsonb_build_object('payment_method', _method, 'payment_status', 'paid');
END $$;

-- ─── 8. What Admin sees and does ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.lab_wallets_overview()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH labs AS (
    SELECT DISTINCT ON (coalesce(dc.vendor_id, dc.id))
      coalesce(dc.vendor_id, dc.id) AS vendor_id, dc.id AS center_id, dc.name, dc.city, dc.is_active, dc.bookings_on_hold
    FROM public.diagnostic_centers dc
    ORDER BY coalesce(dc.vendor_id, dc.id), dc.is_active DESC NULLS LAST, dc.created_at DESC
  ), recent AS (
    SELECT vendor_id,
      count(*) FILTER (WHERE kind = 'charge') - count(*) FILTER (WHERE kind = 'refund') AS bookings_30d,
      -sum(amount) FILTER (WHERE kind IN ('charge', 'refund')) AS taken_30d
    FROM public.lab_wallet_entries WHERE created_at > now() - interval '30 days' GROUP BY vendor_id
  ), added AS (
    SELECT vendor_id, max(created_at) AS last_added_at FROM public.lab_wallet_entries WHERE kind = 'topup' GROUP BY vendor_id
  )
  SELECT jsonb_build_object(
    'settings', (SELECT to_jsonb(s) - 'id' FROM public.lab_wallet_settings s WHERE s.id),
    'percent', (SELECT r.percent FROM public.lab_commission_rates r WHERE r.starts_at <= now() ORDER BY r.starts_at DESC, r.id DESC LIMIT 1),
    'rates', (SELECT coalesce(jsonb_agg(jsonb_build_object('percent', r.percent, 'set_by', r.set_by,
        'starts_at', CASE WHEN isfinite(r.starts_at) THEN r.starts_at END) ORDER BY r.id DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.lab_commission_rates ORDER BY id DESC LIMIT 10) r),
    'labs', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'vendor_id', l.vendor_id, 'center_id', l.center_id, 'name', l.name, 'city', l.city, 'is_active', l.is_active,
        'balance', coalesce(w.balance, 0), 'on_hold', l.bookings_on_hold, 'has_qr', w.payment_qr IS NOT NULL,
        'bookings_30d', coalesce(r.bookings_30d, 0), 'taken_30d', coalesce(r.taken_30d, 0), 'last_added_at', a.last_added_at)
        ORDER BY l.name)
      FROM labs l
      LEFT JOIN public.lab_wallets w ON w.vendor_id = l.vendor_id
      LEFT JOIN recent r ON r.vendor_id = l.vendor_id
      LEFT JOIN added a ON a.vendor_id = l.vendor_id), '[]'::jsonb)
  );
$$;

/** Admin adds (+) or takes (-) money by hand, always with a reason the lab can read. */
CREATE OR REPLACE FUNCTION public.lab_wallet_adjust(_vendor uuid, _amount numeric, _note text, _by text, _request_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _amount IS NULL OR _amount = 0 OR abs(_amount) > 1000000 THEN
    RAISE EXCEPTION 'Enter an amount' USING ERRCODE = '22023', DETAIL = 'invalid_amount';
  END IF;
  IF coalesce(length(btrim(_note)), 0) < 3 THEN
    RAISE EXCEPTION 'Write the reason' USING ERRCODE = '22023', DETAIL = 'reason_required';
  END IF;
  IF NOT public.lab_wallet_known(_vendor) THEN
    RAISE EXCEPTION 'Lab not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.lab_wallet_post(_vendor, 'adjust', _amount, NULL, NULL, NULL, left(btrim(_note), 300), _by, 'admin:' || _request_key);
END $$;

-- The minimum is the lab's own money, kept while it works with BloodLyn. When the lab leaves
-- for good, its whole balance goes back. BloodLyn's team sends the money; this records it.
-- Its last bookings (30 days) must be finished first, so their commission is settled.
CREATE OR REPLACE FUNCTION public.lab_wallet_close(_vendor uuid, _note text, _by text, _request_key text)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_balance numeric(12, 2);
  v_open integer;
BEGIN
  IF coalesce(length(_request_key), 0) NOT BETWEEN 8 AND 80 THEN
    RAISE EXCEPTION 'Please try again' USING ERRCODE = '22023', DETAIL = 'invalid_request';
  END IF;
  SELECT -e.amount INTO v_balance FROM public.lab_wallet_entries e WHERE e.request_key = 'close:' || _request_key;
  IF FOUND THEN RETURN v_balance; END IF;
  PERFORM public.lab_wallet_catch_up(_vendor);
  SELECT count(*) INTO v_open FROM public.orders o
  WHERE o.vendor_id = _vendor AND o.created_at > now() - interval '30 days'
    AND NOT public.is_doctor_order(o.test_name, o.order_number)
    AND lower(coalesce(o.status, '')) NOT IN ('cancelled', 'completed', 'report_ready', 'report_uploaded', 'report_delivered');
  IF v_open > 0 THEN
    RAISE EXCEPTION 'This lab still has % unfinished booking(s). Finish or cancel them first.', v_open USING ERRCODE = '22023', DETAIL = 'open_bookings';
  END IF;
  SELECT balance INTO v_balance FROM public.lab_wallets WHERE vendor_id = _vendor FOR UPDATE;
  IF coalesce(v_balance, 0) <= 0 THEN
    RAISE EXCEPTION 'There is no money in this wallet to refund' USING ERRCODE = '22023', DETAIL = 'empty';
  END IF;
  PERFORM public.lab_wallet_post(_vendor, 'payout', -v_balance, NULL, NULL, NULL, left(nullif(btrim(_note), ''), 300), _by, 'close:' || _request_key);
  -- If it ever comes back, it starts again with "add money first".
  UPDATE public.lab_wallets SET first_ready_at = NULL WHERE vendor_id = _vendor;
  RETURN v_balance;
END $$;

-- The rate for bookings made from _starts_at (NULL: now); bookings already made keep theirs.
-- Labs were promised 30 days' notice, so a change is normally planned ahead. One planned
-- change at a time: a new one replaces it, and choosing today's rate again cancels it.
CREATE OR REPLACE FUNCTION public.lab_wallet_set_rate(_percent numeric, _starts_at timestamptz, _by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _percent IS NULL OR _percent < 0 OR _percent > 100 OR _percent <> round(_percent, 2) THEN
    RAISE EXCEPTION 'Enter a rate from 0 to 100, with up to two decimals' USING ERRCODE = '22023', DETAIL = 'invalid_rate';
  END IF;
  IF _starts_at > now() + interval '1 year' THEN
    RAISE EXCEPTION 'Choose a date within a year' USING ERRCODE = '22023', DETAIL = 'invalid_date';
  END IF;
  DELETE FROM public.lab_commission_rates WHERE starts_at > now();
  IF _percent IS DISTINCT FROM (SELECT percent FROM public.lab_commission_rates ORDER BY starts_at DESC, id DESC LIMIT 1) THEN
    INSERT INTO public.lab_commission_rates (percent, starts_at, set_by) VALUES (_percent, greatest(coalesce(_starts_at, now()), now()), _by);
  END IF;
END $$;

/** The three amounts: what must stay, when the lab is warned, and what "Add money" suggests. */
CREATE OR REPLACE FUNCTION public.lab_wallet_set_limits(_minimum numeric, _warning numeric, _suggested numeric, _by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _minimum IS NULL OR _warning IS NULL OR _suggested IS NULL OR _minimum < 0 OR _suggested > 1000000
     OR _minimum <> trunc(_minimum) OR _warning <> trunc(_warning) OR _suggested <> trunc(_suggested) THEN
    RAISE EXCEPTION 'Enter whole amounts in rupees' USING ERRCODE = '22023', DETAIL = 'invalid_amount';
  END IF;
  IF _warning < _minimum OR _suggested < _minimum OR _suggested < 100 THEN
    RAISE EXCEPTION 'The warning and the suggested amount can''t be under the minimum' USING ERRCODE = '22023', DETAIL = 'invalid_amount';
  END IF;
  UPDATE public.lab_wallet_settings
  SET minimum_balance = _minimum, warning_balance = _warning, suggested_amount = _suggested, updated_at = now(), updated_by = _by
  WHERE id;
  UPDATE public.lab_wallets SET first_ready_at = now() WHERE first_ready_at IS NULL AND balance >= _minimum;
  PERFORM public.lab_wallet_refresh_holds(NULL);
END $$;

-- On: labs under the minimum stop getting new bookings at once, and bookings made from now
-- on are charged. Off: every lab reopens and nothing is charged.
CREATE OR REPLACE FUNCTION public.lab_wallet_set_on(_on boolean, _by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.lab_wallet_settings
  SET started_at = CASE WHEN _on THEN coalesce(started_at, now()) END, updated_at = now(), updated_by = _by
  WHERE id;
  PERFORM public.lab_wallet_refresh_holds(NULL);
END $$;

-- ─── 9. Server only ────────────────────────────────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'lab_wallet_known(uuid)', 'lab_wallet_on_hold(uuid)', 'lab_wallet_refresh_holds(uuid)', 'lab_wallet_new_lab()', 'refuse_booking_low_balance()',
    'lab_wallet_post(uuid, text, numeric, uuid, text, jsonb, text, text, text)', 'lab_wallet_charge_order(public.orders)',
    'lab_wallet_refund_order(public.orders)', 'lab_wallet_follow_order()', 'lab_wallet_catch_up(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'lab_wallet_summary(uuid, integer, bigint)', 'lab_wallet_add_money(uuid, numeric, text)', 'lab_wallet_qr(uuid)', 'lab_wallet_set_qr(uuid, text)',
    'record_order_payment(uuid, uuid, text, text)', 'lab_wallets_overview()', 'lab_wallet_adjust(uuid, numeric, text, text, text)',
    'lab_wallet_close(uuid, text, text, text)',
    'lab_wallet_set_rate(numeric, timestamptz, text)', 'lab_wallet_set_limits(numeric, numeric, numeric, text)', 'lab_wallet_set_on(boolean, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
