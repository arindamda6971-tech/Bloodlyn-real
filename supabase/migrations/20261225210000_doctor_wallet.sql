-- Doctors are paid online when the patient books (the owner, 25 Dec 2026).
--
-- The patient pays the consultation fee and the platform fee; only then is the booking made.
-- BloodLyn keeps the money, and the doctor's wallet shows the doctor's share of it: on hold
-- until 24 hours after the consultation, then free to withdraw. Labs are not part of this:
-- their patients still pay the lab at home, and lab_wallet.sql is unchanged.
--
-- What happens to the money of one booking (consult_payments.outcome):
--   done             the doctor finished the consultation             the doctor gets the fee
--   patient_absent   the doctor waited and the patient didn't come    the doctor gets the fee
--   late_cancel      cancelled less than 2 hours before the session   the doctor gets the fee
--   early_cancel     cancelled 2 hours or more before the session     the patient gets the fee back, not the platform fee
--   doctor_late      cancelled after waiting an hour for the doctor   the patient gets everything back
--   doctor_cancelled, not_seen, cancelled, booking_failed, admin_refund          ... everything back
-- The doctor's share is the fee less BloodLyn's commission (5%, changed in Admin).
--
-- Until a payment company is connected every payment is a demo: it always succeeds, no money
-- moves, and its row says demo = true. Balances count only rows of the current kind, so demo
-- earnings can never be paid out once real payments begin.
--
-- Safe to run before or after the app and functions are updated: nothing changes for anyone
-- until Admin switches "Pay when booking" on (doctor_pay_settings.started_at).

-- ─── 1. Settings and the commission ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.doctor_pay_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- When Admin switched "pay when booking" on; NULL = off, patients pay after the consultation.
  started_at timestamptz,
  -- true: a payment succeeds without any money. false only when a payment company is connected.
  demo boolean NOT NULL DEFAULT true,
  -- The doctor's money is on hold this long after the consultation, for a complaint.
  hold_hours integer NOT NULL DEFAULT 24 CHECK (hold_hours BETWEEN 0 AND 720),
  -- Cancelled this long before the session: the patient gets the fee back.
  free_cancel_hours integer NOT NULL DEFAULT 2 CHECK (free_cancel_hours BETWEEN 0 AND 72),
  minimum_withdrawal numeric(12, 2) NOT NULL DEFAULT 500 CHECK (minimum_withdrawal > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
INSERT INTO public.doctor_pay_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- Every rate with the time it began, so a payment keeps the rate of the moment it was made.
CREATE TABLE IF NOT EXISTS public.doctor_commission_rates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  percent numeric(5, 2) NOT NULL CHECK (percent >= 0 AND percent <= 100),
  starts_at timestamptz NOT NULL DEFAULT now(),
  set_by text
);
INSERT INTO public.doctor_commission_rates (percent, starts_at, set_by)
SELECT 5, '-infinity', 'launch rate'
WHERE NOT EXISTS (SELECT 1 FROM public.doctor_commission_rates);

-- ─── 2. Payments, wallets, withdrawals ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.doctor_wallets (
  -- The doctor's Partner user id, as orders.vendor_id names them.
  doctor_id uuid PRIMARY KEY,
  name text,
  -- Admin stopped this doctor's withdrawals; the note is shown to the doctor.
  paused_at timestamptz,
  paused_note text,
  paused_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.consult_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- No foreign keys: the money's history stays when an order or account is deleted.
  user_id uuid NOT NULL,
  doctor_id uuid NOT NULL REFERENCES public.doctor_wallets(doctor_id),
  order_id uuid,
  order_number text,
  -- What the patient paid.
  fee numeric(12, 2) NOT NULL CHECK (fee > 0),
  platform_fee numeric(12, 2) NOT NULL DEFAULT 0 CHECK (platform_fee >= 0),
  amount numeric(12, 2) NOT NULL,
  -- How the fee is shared if the doctor earns it.
  percent numeric(5, 2) NOT NULL,
  commission numeric(12, 2) NOT NULL CHECK (commission >= 0),
  doctor_net numeric(12, 2) NOT NULL CHECK (doctor_net >= 0),
  demo boolean NOT NULL,
  method text NOT NULL DEFAULT 'demo',
  -- held: paid, the consultation is still to come; then the doctor earned it, or it went back.
  state text NOT NULL DEFAULT 'held' CHECK (state IN ('held', 'earned', 'refunded')),
  outcome text CHECK (outcome IN ('done', 'patient_absent', 'late_cancel', 'early_cancel', 'doctor_late',
    'doctor_cancelled', 'not_seen', 'cancelled', 'booking_failed', 'admin_refund')),
  refund_amount numeric(12, 2) NOT NULL DEFAULT 0,
  -- earned: when the doctor can withdraw it.
  available_at timestamptz,
  settled_at timestamptz,
  settled_by text,
  note text,
  request_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consult_payments_adds_up CHECK (amount = fee + platform_fee AND fee = commission + doctor_net),
  CONSTRAINT consult_payments_state_fits CHECK (CASE state
    WHEN 'held' THEN outcome IS NULL AND refund_amount = 0 AND available_at IS NULL AND settled_at IS NULL
    WHEN 'earned' THEN outcome IS NOT NULL AND refund_amount = 0 AND available_at IS NOT NULL AND settled_at IS NOT NULL
    ELSE outcome IS NOT NULL AND refund_amount > 0 AND refund_amount <= amount AND available_at IS NULL AND settled_at IS NOT NULL END)
);
-- One payment per booking, and a double tap pays once (a payment given back frees its key).
CREATE UNIQUE INDEX IF NOT EXISTS consult_payments_order_once ON public.consult_payments (order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS consult_payments_request_once ON public.consult_payments (user_id, request_key) WHERE state <> 'refunded';
CREATE INDEX IF NOT EXISTS consult_payments_doctor_idx ON public.consult_payments (doctor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS consult_payments_when_idx ON public.consult_payments (created_at DESC);
CREATE INDEX IF NOT EXISTS consult_payments_held_idx ON public.consult_payments (created_at) WHERE state = 'held';

CREATE TABLE IF NOT EXISTS public.doctor_withdrawals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doctor_id uuid NOT NULL REFERENCES public.doctor_wallets(doctor_id),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  -- requested: waiting for Admin; paid: sent to the bank; refused: back in the wallet.
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'paid', 'refused')),
  demo boolean NOT NULL,
  -- The account the doctor chose, as it was then: { holder, bank, account, ifsc }.
  bank jsonb NOT NULL,
  -- paid: the bank's reference, if written down; refused: the reason, shown to the doctor.
  note text,
  request_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by text
);
-- One request at a time.
CREATE UNIQUE INDEX IF NOT EXISTS doctor_withdrawals_one_open ON public.doctor_withdrawals (doctor_id) WHERE status = 'requested';
CREATE INDEX IF NOT EXISTS doctor_withdrawals_doctor_idx ON public.doctor_withdrawals (doctor_id, created_at DESC);

ALTER TABLE public.doctor_pay_settings ENABLE ROW LEVEL SECURITY; -- server only, except the patient's own payment
ALTER TABLE public.doctor_commission_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consult_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_withdrawals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.doctor_pay_settings, public.doctor_commission_rates, public.doctor_wallets, public.consult_payments, public.doctor_withdrawals FROM anon, authenticated;
GRANT SELECT ON public.doctor_pay_settings, public.doctor_commission_rates, public.doctor_wallets, public.consult_payments, public.doctor_withdrawals TO service_role;
-- The patient's receipt on the appointment page: what they paid and what came back, never
-- how the fee is shared between the doctor and BloodLyn.
GRANT SELECT (id, user_id, order_id, fee, platform_fee, amount, demo, method, state, outcome, refund_amount, settled_at, created_at)
  ON public.consult_payments TO authenticated;
DROP POLICY IF EXISTS "Patients see their own consultation payments" ON public.consult_payments;
CREATE POLICY "Patients see their own consultation payments" ON public.consult_payments
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

/** What the patient app needs before booking: is it paid now, and is it a demo. */
CREATE OR REPLACE FUNCTION public.consult_pay_rules()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('on', s.started_at IS NOT NULL, 'demo', s.demo, 'free_cancel_hours', s.free_cancel_hours)
  FROM public.doctor_pay_settings s WHERE s.id;
$$;

-- ─── 3. Paying, and what becomes of the money ──────────────────────────────────────────
/** Whole rupees without decimals, as the sentences below show an amount. */
CREATE OR REPLACE FUNCTION public.rupees_text(_amount numeric)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT '₹' || CASE WHEN _amount = trunc(_amount) THEN trunc(_amount)::text ELSE round(_amount, 2)::text END;
$$;

/**
 * Takes the payment for a booking create-order has just checked. The same request pays once:
 * a repeat gets the payment already made. (With a real payment company this is where its
 * confirmation is checked, before the row is written.)
 */
CREATE OR REPLACE FUNCTION public.consult_pay(_user uuid, _doctor uuid, _doctor_name text, _fee numeric, _platform_fee numeric, _request_key text)
RETURNS public.consult_payments LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.doctor_pay_settings;
  v_percent numeric(5, 2);
  v_fee numeric(12, 2) := round(_fee, 2);
  v_platform numeric(12, 2) := round(greatest(coalesce(_platform_fee, 0), 0), 2);
  v_commission numeric(12, 2);
  v_row public.consult_payments;
BEGIN
  IF _user IS NULL OR _doctor IS NULL OR length(coalesce(_request_key, '')) < 8 OR NOT coalesce(v_fee > 0, false) THEN
    RAISE EXCEPTION 'The payment could not be started' USING ERRCODE = '22023', DETAIL = 'invalid_payment';
  END IF;
  SELECT * INTO s FROM public.doctor_pay_settings WHERE id;
  IF s.started_at IS NULL THEN
    RAISE EXCEPTION 'Online payment is switched off' USING ERRCODE = '22023', DETAIL = 'payment_off';
  END IF;
  IF NOT s.demo THEN
    RAISE EXCEPTION 'Online payment isn''t available right now. Please try again later.' USING ERRCODE = '22023', DETAIL = 'payment_unavailable';
  END IF;
  SELECT * INTO v_row FROM public.consult_payments WHERE user_id = _user AND request_key = _request_key AND state <> 'refunded';
  IF FOUND THEN RETURN v_row; END IF;

  SELECT percent INTO v_percent FROM public.doctor_commission_rates WHERE starts_at <= now() ORDER BY starts_at DESC, id DESC LIMIT 1;
  v_percent := coalesce(v_percent, 0);
  v_commission := round(v_fee * v_percent / 100, 2);
  INSERT INTO public.doctor_wallets (doctor_id, name) VALUES (_doctor, nullif(btrim(coalesce(_doctor_name, '')), ''))
  ON CONFLICT (doctor_id) DO UPDATE SET name = coalesce(EXCLUDED.name, doctor_wallets.name);
  BEGIN
    INSERT INTO public.consult_payments (user_id, doctor_id, fee, platform_fee, amount, percent, commission, doctor_net, demo, request_key)
    VALUES (_user, _doctor, v_fee, v_platform, v_fee + v_platform, v_percent, v_commission, v_fee - v_commission, true, _request_key)
    RETURNING * INTO v_row;
  EXCEPTION WHEN unique_violation THEN -- the same tap, a moment earlier
    SELECT * INTO v_row FROM public.consult_payments WHERE user_id = _user AND request_key = _request_key AND state <> 'refunded';
  END;
  RETURN v_row;
END $$;

/** The booking this payment bought. */
CREATE OR REPLACE FUNCTION public.consult_pay_booked(_payment uuid, _order uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.consult_payments
  SET order_id = _order, order_number = (SELECT order_number FROM public.orders WHERE id = _order)
  WHERE id = _payment AND state = 'held' AND (order_id IS NULL OR order_id = _order);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This payment already belongs to another booking' USING ERRCODE = '22023', DETAIL = 'payment_used';
  END IF;
END $$;

/** The money goes to the doctor's wallet, on hold for a day. Once per payment. */
CREATE OR REPLACE FUNCTION public.consult_earn(_payment uuid, _outcome text, _from timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.consult_payments
  SET state = 'earned', outcome = _outcome, settled_at = now(),
      available_at = greatest(now(), coalesce(_from, now())) + make_interval(hours => (SELECT hold_hours FROM public.doctor_pay_settings WHERE id))
  WHERE id = _payment AND state = 'held';
$$;

/** The money goes back to the patient. Once per payment, and never after the doctor can withdraw it. */
CREATE OR REPLACE FUNCTION public.consult_refund(_payment uuid, _outcome text, _amount numeric, _note text DEFAULT NULL, _by text DEFAULT NULL)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row public.consult_payments;
BEGIN
  UPDATE public.consult_payments
  SET state = 'refunded', outcome = _outcome, refund_amount = coalesce(_amount, amount), available_at = NULL, settled_at = now(), note = _note, settled_by = _by
  WHERE id = _payment AND (state = 'held' OR (state = 'earned' AND available_at > now()))
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN 0; END IF;
  IF v_row.order_id IS NOT NULL THEN
    UPDATE public.orders SET payment_status = 'refunded' WHERE id = v_row.order_id AND payment_status IS DISTINCT FROM 'refunded';
  END IF;
  RETURN v_row.refund_amount;
END $$;

/** The booking could not be made after the payment: everything goes back at once. */
CREATE OR REPLACE FUNCTION public.consult_pay_failed(_payment uuid)
RETURNS numeric LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public.consult_refund(_payment, 'booking_failed', NULL);
$$;

/** When the booked session begins ("8:00 AM - 10:00 AM" on the booked day, India). */
CREATE OR REPLACE FUNCTION public.consult_session_start(_order public.orders)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE m text[];
BEGIN
  IF _order.scheduled_date IS NULL THEN RETURN coalesce(_order.consult_at, _order.created_at); END IF;
  m := regexp_match(coalesce(_order.scheduled_time_slot, ''), '(\d{1,2})(?::(\d{2}))?\s*(AM|PM)', 'i');
  IF m IS NULL THEN
    RETURN coalesce(_order.consult_at, _order.scheduled_date::timestamp AT TIME ZONE 'Asia/Kolkata');
  END IF;
  RETURN (_order.scheduled_date::timestamp
    + make_interval(hours => (m[1]::integer % 12) + CASE WHEN upper(m[3]) = 'PM' THEN 12 ELSE 0 END, mins => coalesce(m[2], '0')::integer))
    AT TIME ZONE 'Asia/Kolkata';
END $$;

/** Until when the doctor can finish a consultation: 12 noon on the day after it (India). */
CREATE OR REPLACE FUNCTION public.consult_finish_by(_order public.orders)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN _order.scheduled_date IS NOT NULL
    THEN ((_order.scheduled_date + 1)::timestamp + interval '12 hours') AT TIME ZONE 'Asia/Kolkata'
    ELSE _order.created_at + interval '2 days' END;
$$;

/** Moves one booking's money to where it belongs now. Changes nothing while the consultation is still to come. */
CREATE OR REPLACE FUNCTION public.consult_settle(_order public.orders)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p public.consult_payments;
  s public.doctor_pay_settings;
  v_status text := lower(coalesce(_order.status, ''));
  v_call text := lower(coalesce(_order.call_status, ''));
  v_reason text := btrim(coalesce(_order.cancellation_reason, ''));
  v_start timestamptz;
  v_called boolean;
BEGIN
  SELECT * INTO p FROM public.consult_payments WHERE order_id = _order.id FOR UPDATE;
  IF NOT FOUND OR p.state = 'refunded' THEN RETURN; END IF;

  IF v_status = 'cancelled' THEN
    IF v_reason ~* '^cancelled by patient' THEN
      IF p.state <> 'held' THEN RETURN; END IF;
      SELECT * INTO s FROM public.doctor_pay_settings WHERE id;
      v_start := public.consult_session_start(_order);
      -- The doctor has called the patient: sent the Meet link, or rung.
      v_called := coalesce(_order.meet_link, '') <> '' OR v_call NOT IN ('', 'pending', 'cancelled');
      IF now() <= v_start - make_interval(hours => s.free_cancel_hours) THEN
        PERFORM public.consult_refund(p.id, 'early_cancel', p.fee);
      ELSIF NOT v_called AND now() >= greatest(coalesce(_order.consult_at, v_start), v_start) + interval '1 hour' THEN
        PERFORM public.consult_refund(p.id, 'doctor_late', NULL);
      ELSE
        PERFORM public.consult_earn(p.id, 'late_cancel', v_start);
      END IF;
    ELSE
      PERFORM public.consult_refund(p.id, CASE
        WHEN v_reason ~* '^cancelled by the doctor' THEN 'doctor_cancelled'
        WHEN v_reason ~* '^closed by bloodlyn: not seen' THEN 'not_seen'
        WHEN v_reason ~* 'could not reach the doctor' THEN 'booking_failed'
        ELSE 'cancelled' END, NULL);
    END IF;
  ELSIF p.state = 'held' AND (v_status IN ('completed', 'report_ready', 'report_delivered') OR v_call IN ('ended', 'completed')) THEN
    -- Finished early or not, the hold begins no sooner than the patient's own time.
    PERFORM public.consult_earn(p.id, CASE WHEN v_call = 'missed' THEN 'patient_absent' ELSE 'done' END,
      coalesce(_order.consult_at, public.consult_session_start(_order)));
  END IF;
END $$;

-- A problem with the money must never stop a doctor or patient from changing the booking: it
-- is only logged, and consult_settle_due puts it right within the hour. Its name sorts before
-- record_order_events, so the patient's alert can already say what comes back.
CREATE OR REPLACE FUNCTION public.consult_money_follow_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    PERFORM public.consult_settle(NEW);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'consultation money skipped for order %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS consult_money_follow_order ON public.orders;
CREATE TRIGGER consult_money_follow_order AFTER UPDATE ON public.orders
  FOR EACH ROW
  WHEN (public.is_doctor_order(NEW.test_name, NEW.order_number)
    AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.call_status IS DISTINCT FROM NEW.call_status))
  EXECUTE FUNCTION public.consult_money_follow_order();

/**
 * Once an hour, inside the database (no function call, nothing downloaded):
 *  - a payment whose booking was never made, or is gone, goes back;
 *  - a booking whose money the trigger missed is settled;
 *  - a consultation the doctor hasn't finished by 12 noon the next day is closed, and the
 *    patient gets everything back.
 */
CREATE OR REPLACE FUNCTION public.consult_settle_due()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  v_order public.orders;
  v_count integer := 0;
BEGIN
  FOR r IN SELECT id, order_id, created_at FROM public.consult_payments WHERE state = 'held' ORDER BY created_at LIMIT 1000 LOOP
    BEGIN
      v_order := NULL;
      IF r.order_id IS NOT NULL THEN SELECT * INTO v_order FROM public.orders WHERE id = r.order_id; END IF;
      IF v_order.id IS NULL THEN
        IF r.created_at < now() - interval '15 minutes' THEN
          PERFORM public.consult_refund(r.id, 'booking_failed', NULL);
          v_count := v_count + 1;
        END IF;
        CONTINUE;
      END IF;
      PERFORM public.consult_settle(v_order);
      IF EXISTS (SELECT 1 FROM public.consult_payments WHERE id = r.id AND state = 'held') THEN
        IF now() >= public.consult_finish_by(v_order) THEN
          UPDATE public.orders SET status = 'cancelled', cancelled_at = now(), cancellation_reason = 'Closed by BloodLyn: not seen in time', meet_link = NULL
          WHERE id = v_order.id AND lower(coalesce(status, '')) <> 'cancelled';
          v_count := v_count + 1;
        END IF;
      ELSE
        v_count := v_count + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'consultation payment % not settled: %', r.id, SQLERRM;
    END;
  END LOOP;
  RETURN v_count;
END $$;

/** What pg_cron runs: as the server, because only it may change an order's payment status. */
CREATE OR REPLACE FUNCTION public.consult_settle_tick()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.consult_payments WHERE state = 'held') THEN RETURN; END IF;
  PERFORM set_config('role', 'service_role', true);
  PERFORM public.consult_settle_due();
END $$;

-- What decides who gets the money can't be changed from a patient's own phone: only joining
-- the call and the rating are theirs to write. Cancelling goes through cancel-order.
CREATE OR REPLACE FUNCTION public.protect_consult_money()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND public.is_doctor_order(OLD.test_name, OLD.order_number)
     AND lower(coalesce(OLD.payment_method, '')) = 'online' THEN
    NEW.status := OLD.status;
    NEW.cancellation_reason := OLD.cancellation_reason;
    NEW.cancelled_at := OLD.cancelled_at;
    NEW.scheduled_date := OLD.scheduled_date;
    NEW.scheduled_time_slot := OLD.scheduled_time_slot;
    NEW.test_name := OLD.test_name;
    NEW.order_number := OLD.order_number;
    NEW.meet_link := OLD.meet_link;
    IF NEW.call_status IS DISTINCT FROM 'in_progress' OR coalesce(OLD.meet_link, '') = '' THEN NEW.call_status := OLD.call_status; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_consult_money ON public.orders;
CREATE TRIGGER protect_consult_money BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.protect_consult_money();

-- ─── 4. The doctor's wallet ────────────────────────────────────────────────────────────
/** A doctor's money, added up from the payments and withdrawals of the current kind (demo or real). */
CREATE OR REPLACE FUNCTION public.doctor_wallet_numbers(_doctor uuid)
RETURNS TABLE (on_hold numeric, on_hold_count bigint, next_at timestamptz, available numeric, waiting numeric, withdrawn numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH p AS (
    SELECT
      coalesce(sum(cp.doctor_net) FILTER (WHERE cp.state = 'held' OR cp.available_at > now()), 0) AS on_hold,
      count(*) FILTER (WHERE cp.state = 'held' OR cp.available_at > now()) AS on_hold_count,
      min(cp.available_at) FILTER (WHERE cp.available_at > now()) AS next_at,
      coalesce(sum(cp.doctor_net) FILTER (WHERE cp.available_at <= now()), 0) AS free
    FROM public.consult_payments cp
    WHERE cp.doctor_id = _doctor AND cp.state <> 'refunded' AND cp.demo = (SELECT s.demo FROM public.doctor_pay_settings s WHERE s.id)
  ), w AS (
    SELECT coalesce(sum(dw.amount) FILTER (WHERE dw.status = 'requested'), 0) AS waiting,
           coalesce(sum(dw.amount) FILTER (WHERE dw.status = 'paid'), 0) AS withdrawn
    FROM public.doctor_withdrawals dw
    WHERE dw.doctor_id = _doctor AND dw.demo = (SELECT s.demo FROM public.doctor_pay_settings s WHERE s.id)
  )
  SELECT p.on_hold, p.on_hold_count, p.next_at, p.free - w.waiting - w.withdrawn, w.waiting, w.withdrawn FROM p, w;
$$;

/**
 * The doctor's wallet page: the amounts, the rules and (_limit > 0) the history, newest first.
 * _before: the last line already shown. The patient's platform fee is never in it.
 */
CREATE OR REPLACE FUNCTION public.doctor_wallet_summary(_doctor uuid, _limit integer DEFAULT 0, _before timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.doctor_pay_settings;
  w public.doctor_wallets;
  n record;
  v_limit integer := least(greatest(coalesce(_limit, 0), 0), 100);
  v_entries jsonb;
  v_more boolean := false;
BEGIN
  SELECT * INTO s FROM public.doctor_pay_settings WHERE id;
  SELECT * INTO w FROM public.doctor_wallets WHERE doctor_id = _doctor;
  SELECT * INTO n FROM public.doctor_wallet_numbers(_doctor);
  IF v_limit > 0 THEN
    SELECT coalesce(jsonb_agg(l.line ORDER BY l.at DESC) FILTER (WHERE l.n <= v_limit), '[]'::jsonb), coalesce(max(l.n), 0) > v_limit
    INTO v_entries, v_more
    FROM (
      SELECT x.*, row_number() OVER (ORDER BY x.at DESC) AS n FROM (
        SELECT cp.created_at AS at, jsonb_build_object(
          'kind', 'consult', 'id', cp.id, 'at', cp.created_at, 'demo', cp.demo, 'order_id', cp.order_id, 'order_number', cp.order_number,
          'test_name', o.test_name, 'scheduled_date', o.scheduled_date, 'state', cp.state, 'outcome', cp.outcome,
          'fee', cp.fee, 'percent', cp.percent, 'commission', cp.commission, 'amount', cp.doctor_net,
          'available_at', cp.available_at, 'settled_at', cp.settled_at) AS line
        FROM public.consult_payments cp LEFT JOIN public.orders o ON o.id = cp.order_id
        WHERE cp.doctor_id = _doctor AND cp.order_id IS NOT NULL AND cp.outcome IS DISTINCT FROM 'booking_failed'
          AND (_before IS NULL OR cp.created_at < _before)
        UNION ALL
        SELECT dw.created_at, jsonb_build_object(
          'kind', 'withdrawal', 'id', dw.id, 'at', dw.created_at, 'demo', dw.demo, 'amount', dw.amount, 'status', dw.status,
          'bank', dw.bank->>'bank', 'last4', right(dw.bank->>'account', 4), 'note', dw.note, 'decided_at', dw.decided_at)
        FROM public.doctor_withdrawals dw WHERE dw.doctor_id = _doctor AND (_before IS NULL OR dw.created_at < _before)
      ) x ORDER BY x.at DESC LIMIT v_limit + 1
    ) l;
  END IF;
  RETURN jsonb_build_object(
    'on', s.started_at IS NOT NULL, 'demo', s.demo, 'minimum', s.minimum_withdrawal, 'hold_hours', s.hold_hours,
    'percent', (SELECT r.percent FROM public.doctor_commission_rates r WHERE r.starts_at <= now() ORDER BY r.starts_at DESC, r.id DESC LIMIT 1),
    -- A change of rate already planned, so the doctor hears of it before it starts.
    'next_percent', (SELECT r.percent FROM public.doctor_commission_rates r WHERE r.starts_at > now() ORDER BY r.starts_at LIMIT 1),
    'next_from', (SELECT r.starts_at FROM public.doctor_commission_rates r WHERE r.starts_at > now() ORDER BY r.starts_at LIMIT 1),
    'paused', w.paused_at IS NOT NULL, 'paused_note', w.paused_note,
    'on_hold', n.on_hold, 'on_hold_count', n.on_hold_count, 'next_at', n.next_at,
    'available', n.available, 'waiting', n.waiting, 'withdrawn', n.withdrawn,
    -- What the doctor earned each day (India) in the last 400, for Home and Report.
    'earned', coalesce((SELECT jsonb_object_agg(d.day, d.amount) FROM (
        SELECT (cp.settled_at AT TIME ZONE 'Asia/Kolkata')::date AS day, sum(cp.doctor_net) AS amount
        FROM public.consult_payments cp
        WHERE cp.doctor_id = _doctor AND cp.state = 'earned' AND cp.demo = s.demo AND cp.settled_at > now() - interval '400 days'
        GROUP BY 1) d), '{}'::jsonb),
    'entries', coalesce(v_entries, '[]'::jsonb), 'more', v_more);
END $$;

/** The doctor asks for money. The wallet row is locked first, so two requests can't both take it. */
CREATE OR REPLACE FUNCTION public.doctor_withdraw(_doctor uuid, _amount numeric, _bank jsonb, _request_key text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.doctor_pay_settings;
  w public.doctor_wallets;
  v_available numeric;
  v_id bigint;
  v_bank jsonb;
BEGIN
  IF length(coalesce(_request_key, '')) < 8 THEN RAISE EXCEPTION 'Please try again' USING ERRCODE = '22023', DETAIL = 'invalid_request'; END IF;
  SELECT * INTO s FROM public.doctor_pay_settings WHERE id;
  SELECT * INTO w FROM public.doctor_wallets WHERE doctor_id = _doctor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is nothing to withdraw yet' USING ERRCODE = '22023', DETAIL = 'nothing_yet'; END IF;
  SELECT id INTO v_id FROM public.doctor_withdrawals WHERE request_key = _request_key AND doctor_id = _doctor;
  IF FOUND THEN RETURN v_id; END IF;
  IF w.paused_at IS NOT NULL THEN
    RAISE EXCEPTION 'Your withdrawals are paused. Please contact BloodLyn.' USING ERRCODE = '22023', DETAIL = 'paused';
  END IF;
  IF EXISTS (SELECT 1 FROM public.doctor_withdrawals WHERE doctor_id = _doctor AND status = 'requested') THEN
    RAISE EXCEPTION 'Your last request is still being checked. You can ask again after that.' USING ERRCODE = '22023', DETAIL = 'one_at_a_time';
  END IF;
  IF _amount IS NULL OR _amount <> round(_amount, 2) OR _amount < s.minimum_withdrawal THEN
    RAISE EXCEPTION 'The smallest withdrawal is %', public.rupees_text(s.minimum_withdrawal) USING ERRCODE = '22023', DETAIL = 'too_small';
  END IF;
  SELECT n.available INTO v_available FROM public.doctor_wallet_numbers(_doctor) n;
  IF _amount > v_available THEN
    RAISE EXCEPTION 'You can withdraw up to %', public.rupees_text(greatest(v_available, 0)) USING ERRCODE = '22023', DETAIL = 'too_much';
  END IF;
  v_bank := jsonb_build_object('holder', left(btrim(coalesce(_bank->>'holder', '')), 120), 'bank', left(btrim(coalesce(_bank->>'bank', '')), 120),
    'account', regexp_replace(coalesce(_bank->>'account', ''), '\s', '', 'g'), 'ifsc', upper(btrim(coalesce(_bank->>'ifsc', ''))));
  IF v_bank->>'holder' = '' OR v_bank->>'bank' = '' OR v_bank->>'account' !~ '^\d{9,18}$' OR v_bank->>'ifsc' !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN
    RAISE EXCEPTION 'Check your bank account details first' USING ERRCODE = '22023', DETAIL = 'bad_bank';
  END IF;
  INSERT INTO public.doctor_withdrawals (doctor_id, amount, demo, bank, request_key) VALUES (_doctor, _amount, s.demo, v_bank, _request_key)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ─── 5. Admin ──────────────────────────────────────────────────────────────────────────
/** Whether the money and the bookings agree. Each line is a count of problems; 0 is good. */
CREATE OR REPLACE FUNCTION public.doctor_money_check()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH s AS (SELECT demo, started_at FROM public.doctor_pay_settings WHERE id
  ), p AS (SELECT cp.* FROM public.consult_payments cp, s WHERE cp.demo = s.demo
  ), sums AS (
    SELECT coalesce(sum(amount), 0) AS money_in, coalesce(sum(refund_amount), 0) AS returned,
      coalesce(sum(amount) FILTER (WHERE state = 'held'), 0) AS held,
      coalesce(sum(doctor_net) FILTER (WHERE state = 'earned'), 0) AS doctors,
      coalesce(sum(platform_fee + commission) FILTER (WHERE state = 'earned'), 0) + coalesce(sum(amount - refund_amount) FILTER (WHERE state = 'refunded'), 0) AS bloodlyn
    FROM p
  ), o AS (
    SELECT p.state, p.outcome, p.settled_at, lower(coalesce(o.status, '')) AS status, lower(coalesce(o.call_status, '')) AS call_status,
      btrim(coalesce(o.cancellation_reason, '')) AS reason, lower(coalesce(o.payment_status, '')) AS paid, public.consult_finish_by(o) AS finish_by
    FROM p JOIN public.orders o ON o.id = p.order_id
  ), doctors AS (
    SELECT n.available FROM public.doctor_wallets w, LATERAL public.doctor_wallet_numbers(w.doctor_id) n
  )
  SELECT jsonb_build_object(
    -- Rupees that came in and are not with the patient, a doctor or BloodLyn.
    'missing', (SELECT money_in - returned - held - doctors - bloodlyn FROM sums),
    'unbooked', (SELECT count(*) FROM p WHERE state = 'held' AND created_at < now() - interval '90 minutes'
      AND NOT EXISTS (SELECT 1 FROM public.orders x WHERE x.id = p.order_id)),
    'unpaid', (SELECT count(*) FROM public.orders x, s WHERE x.created_at >= s.started_at AND x.created_at < now() - interval '5 minutes'
      AND public.is_doctor_order(x.test_name, x.order_number) AND lower(coalesce(x.payment_status, '')) IN ('paid', 'refunded')
      AND NOT EXISTS (SELECT 1 FROM public.consult_payments cp WHERE cp.order_id = x.id)),
    -- Finished or cancelled, but the money is somewhere else.
    'unsettled', (SELECT count(*) FROM o WHERE
      (state = 'held' AND (status IN ('cancelled', 'completed', 'report_ready', 'report_delivered') OR call_status IN ('ended', 'completed')))
      OR (state = 'earned' AND status = 'cancelled' AND reason !~* '^cancelled by patient')
      OR (state = 'refunded' AND paid <> 'refunded') OR (state <> 'refunded' AND paid = 'refunded')),
    'overdue', (SELECT count(*) FROM o WHERE state = 'held' AND finish_by < now() - interval '90 minutes'),
    'overdrawn', (SELECT count(*) FROM doctors WHERE available < 0)
  );
$$;

/** The Doctor Wallets tab: rules, totals, the check, each doctor, and the requests to answer. */
CREATE OR REPLACE FUNCTION public.doctor_wallets_overview()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.consult_settle_due();
  WITH s AS (SELECT * FROM public.doctor_pay_settings WHERE id
  ), p AS (SELECT cp.* FROM public.consult_payments cp, s WHERE cp.demo = s.demo
  ), d AS (
    SELECT w.doctor_id, w.name, w.paused_at, w.paused_note, n.*,
      (SELECT count(*) FROM p WHERE p.doctor_id = w.doctor_id AND p.outcome IS DISTINCT FROM 'booking_failed') AS bookings,
      (SELECT count(*) FROM p WHERE p.doctor_id = w.doctor_id AND p.state = 'refunded' AND p.outcome <> 'booking_failed') AS refunds,
      (SELECT max(p.created_at) FROM p WHERE p.doctor_id = w.doctor_id) AS last_at
    FROM public.doctor_wallets w, LATERAL public.doctor_wallet_numbers(w.doctor_id) n
  )
  SELECT jsonb_build_object(
    'settings', (SELECT to_jsonb(s) - 'id' FROM s),
    'percent', (SELECT r.percent FROM public.doctor_commission_rates r WHERE r.starts_at <= now() ORDER BY r.starts_at DESC, r.id DESC LIMIT 1),
    'rates', (SELECT coalesce(jsonb_agg(jsonb_build_object('percent', r.percent, 'set_by', r.set_by,
        'starts_at', CASE WHEN isfinite(r.starts_at) THEN r.starts_at END) ORDER BY r.id DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.doctor_commission_rates ORDER BY id DESC LIMIT 10) r),
    'totals', (SELECT jsonb_build_object(
        'paid', coalesce(sum(amount), 0), 'payments', count(*),
        'returned', coalesce(sum(refund_amount), 0), 'refunds', count(*) FILTER (WHERE state = 'refunded'),
        'held', coalesce(sum(amount) FILTER (WHERE state = 'held'), 0), 'held_count', count(*) FILTER (WHERE state = 'held'),
        'commission', coalesce(sum(commission) FILTER (WHERE state = 'earned'), 0),
        'platform_fee', coalesce(sum(CASE state WHEN 'earned' THEN platform_fee WHEN 'refunded' THEN amount - refund_amount END), 0)) FROM p),
    'check', public.doctor_money_check(),
    'doctors', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.waiting > 0 DESC, d.name) FROM d), '[]'::jsonb),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'doctor_id', r.doctor_id, 'name', w.name, 'amount', r.amount,
        'demo', r.demo, 'bank', r.bank, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.doctor_withdrawals r JOIN public.doctor_wallets w USING (doctor_id) WHERE r.status = 'requested'), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END $$;

/** Every payment, newest first. _show: coming (held), hold, free, returned; NULL for all. */
CREATE OR REPLACE FUNCTION public.consult_payments_list(_show text DEFAULT NULL, _doctor uuid DEFAULT NULL, _search text DEFAULT NULL, _limit integer DEFAULT 25, _offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH r AS (
    SELECT cp.id, cp.created_at, cp.doctor_id, w.name AS doctor_name, o.test_name, o.scheduled_date, o.scheduled_time_slot, cp.order_id, cp.order_number,
      cp.fee, cp.platform_fee, cp.amount, cp.percent, cp.commission, cp.doctor_net, cp.demo, cp.state, cp.outcome, cp.refund_amount,
      cp.available_at, cp.settled_at, cp.settled_by, cp.note,
      cp.state = 'earned' AND cp.available_at > now() AS can_refund
    FROM public.consult_payments cp
    JOIN public.doctor_wallets w USING (doctor_id)
    LEFT JOIN public.orders o ON o.id = cp.order_id
    WHERE (_doctor IS NULL OR cp.doctor_id = _doctor)
      AND (_show IS NULL
        OR (_show = 'coming' AND cp.state = 'held')
        OR (_show = 'hold' AND cp.state = 'earned' AND cp.available_at > now())
        OR (_show = 'free' AND cp.state = 'earned' AND cp.available_at <= now())
        OR (_show = 'returned' AND cp.state = 'refunded'))
      AND (coalesce(btrim(_search), '') = ''
        OR strpos(lower(concat_ws(' ', w.name, o.test_name, cp.order_number)), lower(btrim(_search))) > 0)
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM r), 'rows', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
    FROM (SELECT * FROM r ORDER BY created_at DESC LIMIT least(greatest(coalesce(_limit, 25), 1), 100) OFFSET greatest(coalesce(_offset, 0), 0)) x), '[]'::jsonb));
$$;

/** Admin answers a request: the money was sent, or it goes back into the wallet with a reason. */
CREATE OR REPLACE FUNCTION public.doctor_withdrawal_decide(_id bigint, _paid boolean, _note text, _by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.doctor_withdrawals;
  v_available numeric;
  v_note text := nullif(left(btrim(coalesce(_note, '')), 300), '');
BEGIN
  SELECT * INTO r FROM public.doctor_withdrawals WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.doctor_wallets WHERE doctor_id = r.doctor_id FOR UPDATE;
  SELECT * INTO r FROM public.doctor_withdrawals WHERE id = _id FOR UPDATE;
  IF r.status <> 'requested' THEN
    RAISE EXCEPTION 'This request has already been answered' USING ERRCODE = '22023', DETAIL = 'already_answered';
  END IF;
  IF _paid THEN
    IF r.demo IS DISTINCT FROM (SELECT demo FROM public.doctor_pay_settings WHERE id) THEN
      RAISE EXCEPTION 'This is a request for demo money, so it can''t be paid. Refuse it.' USING ERRCODE = '22023', DETAIL = 'demo_money';
    END IF;
    SELECT n.available INTO v_available FROM public.doctor_wallet_numbers(r.doctor_id) n;
    -- The request itself is already taken off "available".
    IF v_available < 0 THEN
      RAISE EXCEPTION 'The doctor no longer has this much. Refuse the request.' USING ERRCODE = '22023', DETAIL = 'too_much';
    END IF;
  ELSIF length(coalesce(v_note, '')) < 3 THEN
    RAISE EXCEPTION 'Write the reason. The doctor can read it.' USING ERRCODE = '22023', DETAIL = 'reason_needed';
  END IF;
  UPDATE public.doctor_withdrawals
  SET status = CASE WHEN _paid THEN 'paid' ELSE 'refused' END, note = v_note, decided_at = now(), decided_by = _by
  WHERE id = _id;
END $$;

/** Stops a doctor's new withdrawal requests, or allows them again. */
CREATE OR REPLACE FUNCTION public.doctor_wallet_pause(_doctor uuid, _on boolean, _note text, _by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _on AND length(btrim(coalesce(_note, ''))) < 3 THEN
    RAISE EXCEPTION 'Write the reason. The doctor can read it.' USING ERRCODE = '22023', DETAIL = 'reason_needed';
  END IF;
  UPDATE public.doctor_wallets
  SET paused_at = CASE WHEN _on THEN now() END, paused_note = CASE WHEN _on THEN left(btrim(_note), 300) END, paused_by = CASE WHEN _on THEN _by END
  WHERE doctor_id = _doctor;
  IF NOT FOUND THEN RAISE EXCEPTION 'Doctor not found' USING ERRCODE = 'P0002'; END IF;
END $$;

/** After a complaint: a finished consultation's money goes back to the patient while it is still on hold. */
CREATE OR REPLACE FUNCTION public.consult_refund_by_admin(_payment uuid, _note text, _by text)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p public.consult_payments;
  v_amount numeric;
BEGIN
  IF length(btrim(coalesce(_note, ''))) < 3 THEN
    RAISE EXCEPTION 'Write the reason for the refund' USING ERRCODE = '22023', DETAIL = 'reason_needed';
  END IF;
  SELECT * INTO p FROM public.consult_payments WHERE id = _payment FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found' USING ERRCODE = 'P0002'; END IF;
  IF p.state <> 'earned' OR p.available_at <= now() THEN
    RAISE EXCEPTION '%', CASE WHEN p.state = 'held' THEN 'This consultation hasn''t finished yet, so its money settles by itself'
      WHEN p.state = 'refunded' THEN 'This money has already gone back to the patient'
      ELSE 'The hold is over and the money is the doctor''s, so it can''t be returned from here' END USING ERRCODE = '22023', DETAIL = 'not_on_hold';
  END IF;
  v_amount := public.consult_refund(p.id, 'admin_refund', NULL, left(btrim(_note), 300), _by);
  -- The booking itself doesn't change, so the patient's alert is written here.
  INSERT INTO public.patient_notifications (user_id, order_id, kind, status, data, dedupe_key)
  SELECT o.user_id, o.id, 'status', 'refunded',
    jsonb_build_object('order_number', o.order_number, 'test_name', o.test_name, 'refund', v_amount), o.id::text || ':refunded'
  FROM public.orders o WHERE o.id = p.order_id
  ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  RETURN v_amount;
END $$;

/** Admin's switch: patients pay when they book (on), or after the consultation (off). */
CREATE OR REPLACE FUNCTION public.doctor_pay_set_on(_on boolean, _by text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.doctor_pay_settings
  SET started_at = CASE WHEN _on THEN coalesce(started_at, now()) END, updated_at = now(), updated_by = _by WHERE id;
$$;

/** _starts_at NULL: from now. Payments already made keep their own rate. */
CREATE OR REPLACE FUNCTION public.doctor_pay_set_rate(_percent numeric, _starts_at timestamptz, _by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _percent IS NULL OR _percent < 0 OR _percent > 100 OR _percent <> round(_percent, 2) THEN
    RAISE EXCEPTION 'Enter a rate from 0 to 100, with up to two decimals' USING ERRCODE = '22023', DETAIL = 'invalid_rate';
  END IF;
  IF _starts_at > now() + interval '1 year' THEN
    RAISE EXCEPTION 'Choose a date within a year' USING ERRCODE = '22023', DETAIL = 'invalid_date';
  END IF;
  DELETE FROM public.doctor_commission_rates WHERE starts_at > now();
  IF _percent IS DISTINCT FROM (SELECT percent FROM public.doctor_commission_rates ORDER BY starts_at DESC, id DESC LIMIT 1) THEN
    INSERT INTO public.doctor_commission_rates (percent, starts_at, set_by) VALUES (_percent, greatest(coalesce(_starts_at, now()), now()), _by);
  END IF;
END $$;

-- ─── 6. The patient's alerts say what happens to the money ─────────────────────────────
-- Same function as 20261225150000 plus v_alert, v_refund and v_money; the trigger is unchanged.
-- The words are in supabase/functions/_shared/patient-alert-words.ts.
CREATE OR REPLACE FUNCTION public.record_order_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_status text := lower(coalesce(NEW.status, ''));
  v_old_status text := lower(coalesce(OLD.status, ''));
  v_reason text := btrim(coalesce(NEW.cancellation_reason, ''));
  v_doctor boolean := public.is_doctor_order(NEW.test_name, NEW.order_number);
  v_by_patient boolean := v_reason ~* '^cancelled by patient';
  -- The doctor's prescription arrived with this change (update-order-report).
  v_prescription boolean := v_doctor
    AND coalesce(jsonb_typeof(NEW.prescription) = 'object' OR btrim(coalesce(NEW.report_url, '')) <> '', false)
    AND NOT coalesce(jsonb_typeof(OLD.prescription) = 'object' OR btrim(coalesce(OLD.report_url, '')) <> '', false);
  v_cancel_kind text;
  -- The patient's alert when it isn't the status itself.
  v_alert text := v_status;
  v_refund numeric;
  v_money text;
  v_payload jsonb;
  v_report_due timestamptz;
BEGIN
  -- An alert must never block a change to a booking: if writing one fails (an order of a
  -- deleted account, say), the change goes through and the failure is only logged.
  BEGIN
  v_payload := jsonb_build_object(
    'order_number', NEW.order_number, 'test_name', NEW.test_name, 'lab_name', NEW.lab_name,
    'collector', NEW.delivery_partner_name, 'scheduled_date', NEW.scheduled_date,
    'scheduled_time_slot', NEW.scheduled_time_slot, 'is_escalated', NEW.is_escalated,
    'cancellation_reason', NEW.cancellation_reason);
  -- A consultation paid online: what came back (consult_money_follow_order has just run), and
  -- a patient who didn't come when the doctor called (the doctor finished it as "missed").
  IF v_doctor AND v_status IS DISTINCT FROM v_old_status THEN
    SELECT p.refund_amount, p.outcome INTO v_refund, v_money FROM public.consult_payments p WHERE p.order_id = NEW.id;
    IF FOUND THEN v_payload := v_payload || jsonb_build_object('refund', v_refund, 'money', v_money); END IF;
    IF v_status = 'completed' AND lower(coalesce(NEW.call_status, '')) = 'missed' THEN v_alert := 'patient_absent'; END IF;
  END IF;

  -- The patient's inbox: statuses the app has words for. The patient's own cancel and a
  -- missed-visit report are confirmed on screen already, so they get no alert.
  IF v_status IS DISTINCT FROM v_old_status AND NEW.user_id IS NOT NULL
     AND NOT (v_status = 'cancelled' AND (v_by_patient OR coalesce(NEW.is_escalated, false)))
     AND (
       (NOT v_doctor AND v_status IN ('confirmed', 'accepted', 'partner_assigned', 'collection_pending',
         'sample_collected', 'collected', 'processing', 'report_ready', 'completed', 'cancelled'))
       -- Finished by sending the prescription: that one alert (below) says both.
       OR (v_doctor AND (v_status = 'cancelled' OR (v_status = 'completed' AND NOT v_prescription)))
     ) THEN
    -- A collector assigned again for a moved visit is news again: that alert is once per visit time.
    INSERT INTO public.patient_notifications (user_id, order_id, kind, status, data, dedupe_key)
    VALUES (NEW.user_id, NEW.id, 'status', v_alert, v_payload,
      NEW.id::text || ':' || v_alert || CASE WHEN v_status = 'partner_assigned' AND OLD.partner_assigned_at IS NOT NULL
        THEN ':' || coalesce(NEW.scheduled_date::text, '') || ':' || coalesce(NEW.scheduled_time_slot, '') ELSE '' END)
    ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  END IF;

  -- The prescription is news of its own, also when the consultation was finished before.
  IF v_prescription AND v_status <> 'cancelled' AND NEW.user_id IS NOT NULL THEN
    INSERT INTO public.patient_notifications (user_id, order_id, kind, status, data, dedupe_key)
    VALUES (NEW.user_id, NEW.id, 'status', 'prescription_ready', v_payload, NEW.id::text || ':prescription_ready')
    ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  END IF;

  -- A different collector for the same visit (the first didn't come to work): the patient
  -- hears who comes now, as the collection code was already remade for the new name. Every
  -- change is news, so the key has the time (changing back to the first collector too).
  IF v_status = v_old_status AND v_status IN ('partner_assigned', 'collection_pending')
     AND NOT v_doctor AND NEW.user_id IS NOT NULL
     AND btrim(coalesce(OLD.delivery_partner_name, '')) <> ''
     AND btrim(coalesce(NEW.delivery_partner_name, '')) <> ''
     AND lower(btrim(OLD.delivery_partner_name)) <> lower(btrim(NEW.delivery_partner_name)) THEN
    INSERT INTO public.patient_notifications (user_id, order_id, kind, status, data, dedupe_key)
    VALUES (NEW.user_id, NEW.id, 'status', 'collector_changed', v_payload,
      NEW.id::text || ':collector_changed:' || floor(extract(epoch FROM clock_timestamp()))::bigint::text)
    ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  END IF;

  -- The collector tapped Start: the patient's phone says so even with the app closed. Once
  -- for the whole visit (one order per family member), and again if the visit was moved.
  IF NEW.on_the_way_at IS NOT NULL AND OLD.on_the_way_at IS NULL
     AND NOT v_doctor AND NEW.user_id IS NOT NULL THEN
    INSERT INTO public.patient_notifications (user_id, order_id, kind, status, data, dedupe_key)
    VALUES (NEW.user_id, NEW.id, 'status', 'on_the_way', v_payload,
      coalesce(NEW.visit_group_id, NEW.id)::text || ':on_the_way:' || coalesce(NEW.scheduled_date::text, '') || ':' || coalesce(NEW.scheduled_time_slot, ''))
    ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  END IF;

  -- A sample was collected: queue the lab's two reminders now, for when its report is late
  -- (and a day after), so nothing has to keep looking. The report, a repeat sample or a
  -- cancel takes back those not sent yet.
  IF NEW.vendor_id IS NOT NULL AND NOT v_doctor AND NOT public.is_vitals_order(NEW.test_name) THEN
    IF NEW.sample_collected_at IS DISTINCT FROM OLD.sample_collected_at
       OR (NEW.report_ready_at IS NOT NULL AND OLD.report_ready_at IS NULL)
       OR (v_status = 'cancelled' AND v_old_status <> 'cancelled') THEN
      DELETE FROM public.lab_alert_outbox
      WHERE order_id = NEW.id AND kind = 'late_report' AND delivered_at IS NULL AND failed_at IS NULL;
    END IF;
    IF NEW.sample_collected_at IS NOT NULL AND NEW.sample_collected_at IS DISTINCT FROM OLD.sample_collected_at
       AND NEW.report_ready_at IS NULL AND v_status <> 'cancelled' THEN
      v_report_due := public.report_late_at(NEW.vendor_id, NEW.test_name, NEW.sample_collected_at);
      -- created_at is the due time: a message is tried again for a day after that, not after now.
      INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload, next_attempt_at, created_at)
      SELECT NEW.id, NEW.vendor_id, 'late_report',
        'late_report:' || NEW.id || ':' || floor(extract(epoch FROM NEW.sample_collected_at))::bigint || ':' || n,
        v_payload || jsonb_build_object('sample_collected_at', NEW.sample_collected_at),
        v_report_due + (n - 1) * interval '1 day', v_report_due + (n - 1) * interval '1 day'
      FROM generate_series(1, 2) AS n
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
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

-- ─── 7. Server only, and the hourly look ───────────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'consult_earn(uuid, text, timestamptz)', 'consult_refund(uuid, text, numeric, text, text)', 'consult_settle(public.orders)',
    'consult_money_follow_order()', 'consult_settle_tick()', 'protect_consult_money()', 'doctor_wallet_numbers(uuid)', 'doctor_money_check()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'consult_pay(uuid, uuid, text, numeric, numeric, text)', 'consult_pay_booked(uuid, uuid)', 'consult_pay_failed(uuid)', 'consult_settle_due()',
    'doctor_wallet_summary(uuid, integer, timestamptz)', 'doctor_withdraw(uuid, numeric, jsonb, text)',
    'doctor_wallets_overview()', 'consult_payments_list(text, uuid, text, integer, integer)', 'doctor_withdrawal_decide(bigint, boolean, text, text)',
    'doctor_wallet_pause(uuid, boolean, text, text)', 'consult_refund_by_admin(uuid, text, text)', 'doctor_pay_set_on(boolean, text)',
    'doctor_pay_set_rate(numeric, timestamptz, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  -- The booking screen reads these three facts.
  REVOKE ALL ON FUNCTION public.consult_pay_rules() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.consult_pay_rules() TO anon, authenticated, service_role;
END $$;

DO $$ BEGIN
  PERFORM cron.unschedule('consult-money');
EXCEPTION WHEN OTHERS THEN NULL; -- not scheduled yet
END $$;
-- One minute past every hour in India (UTC+5:30), so 12:01 closes yesterday's unfinished ones.
SELECT cron.schedule('consult-money', '31 * * * *', 'SELECT public.consult_settle_tick()');
