-- The bank book: Admin's Transactions page (the owner, 26 Dec 2026).
--
-- Every rupee that comes into or goes out of BloodLyn's bank account, in one list:
--   by itself   a lab adds money to its wallet, a patient pays for a doctor, a refund, a
--               doctor's withdrawal, the balance of a lab that left;
--   by Admin    the starting balance, money the owners put in or took out, expenses, a
--               sponsor, a joining fee, other income.
-- What is in the bank is then split in two: wallet money, which belongs to labs, doctors and
-- patients and must stay, and BloodLyn's own. A commission moves money from the first to the
-- second; it is not a bank movement. A patient paying a lab at home never reaches this bank.
--
-- Payments are still demos, so every line says how much of it is real money. The same book is
-- worked out twice: with the demo money, and with real money only (what the bank must show).
--
-- Also here: doctors' earnings beside the labs' in the Revenue page's Overview and Ledger.
-- Safe to run before or after Admin is updated, and to run twice.

-- ─── 1. What Admin writes down ─────────────────────────────────────────────────────────
-- Sponsors, joining fees and other income stay in other_income, which Revenue counts.
CREATE TABLE IF NOT EXISTS public.bank_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- opening: in the bank before the book began; put_in, taken_out: the owners' own money.
  kind text NOT NULL CHECK (kind IN ('opening', 'put_in', 'taken_out', 'expense')),
  category text CHECK (category IN ('rent', 'salary', 'marketing', 'software', 'bank_charge', 'travel', 'tax', 'other')),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  note text NOT NULL,
  moved_on date NOT NULL,
  request_key text UNIQUE,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- A wrong entry is marked removed, never deleted.
  removed_by text,
  removed_at timestamptz,
  CONSTRAINT bank_entries_category_fits CHECK ((kind = 'expense') = (category IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS bank_entries_one_opening ON public.bank_entries (kind) WHERE kind = 'opening' AND removed_at IS NULL;

-- What the real bank showed, beside what the book said at that moment.
CREATE TABLE IF NOT EXISTS public.bank_checks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  balance numeric(12, 2) NOT NULL,
  book numeric(12, 2) NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.bank_entries ENABLE ROW LEVEL SECURITY; -- server only, both
ALTER TABLE public.bank_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bank_entries, public.bank_checks FROM anon, authenticated;
GRANT SELECT ON public.bank_entries, public.bank_checks TO service_role;

-- ─── 2. Lab wallets: did the money move in the bank? ───────────────────────────────────
-- A correction by Admin says so in detail.bank, and detail.demo when no real money moved.
-- Those made before this were tests with demo money.
UPDATE public.lab_wallet_entries SET detail = detail || '{"bank": true, "demo": true}'::jsonb
WHERE kind = 'adjust' AND NOT detail ? 'bank';

/**
 * How much of a lab's balance is real money BloodLyn owes it. Demo money is used up first, so
 * the answer is never too low, and it is the whole balance once no demo money is left.
 */
CREATE OR REPLACE FUNCTION public.lab_wallet_real(_vendor uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((
    SELECT least(greatest(w.balance, 0), greatest(coalesce((
      SELECT sum(e.amount) FROM public.lab_wallet_entries e
      WHERE e.vendor_id = w.vendor_id AND e.kind IN ('topup', 'adjust') AND NOT coalesce((e.detail->>'demo')::boolean, false)
        -- A lab that left and came back starts from nothing.
        AND e.id > coalesce((SELECT max(p.id) FROM public.lab_wallet_entries p WHERE p.vendor_id = w.vendor_id AND p.kind = 'payout'), 0)
    ), 0), 0))
    FROM public.lab_wallets w WHERE w.vendor_id = _vendor
  ), 0);
$$;

/**
 * Admin adds (+) or takes (-) money, always with a reason the lab can read. _bank: whether
 * that money really moved in BloodLyn's bank. If it didn't: demo money while adding money is
 * a demo, later a correction that BloodLyn pays for (or keeps) itself.
 */
DROP FUNCTION IF EXISTS public.lab_wallet_adjust(uuid, numeric, text, text, text);
CREATE OR REPLACE FUNCTION public.lab_wallet_adjust(_vendor uuid, _amount numeric, _note text, _by text, _request_key text, _bank boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_demo boolean := NOT coalesce(_bank, false) AND (SELECT demo_money FROM public.lab_wallet_settings WHERE id);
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
  PERFORM public.lab_wallet_post(_vendor, 'adjust', _amount, NULL, NULL,
    jsonb_build_object('bank', coalesce(_bank, false) OR v_demo) || CASE WHEN v_demo THEN '{"demo": true}'::jsonb ELSE '{}'::jsonb END,
    left(btrim(_note), 300), _by, 'admin:' || _request_key);
END $$;

-- As in lab_wallet.sql; new: the entry keeps how much of the balance was real money
-- (detail.real), which is what must really be sent to the lab.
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
  PERFORM public.lab_wallet_post(_vendor, 'payout', -v_balance, NULL, NULL, jsonb_build_object('real', public.lab_wallet_real(_vendor)),
    left(nullif(btrim(_note), ''), 300), _by, 'close:' || _request_key);
  -- If it ever comes back, it starts again with "add money first".
  UPDATE public.lab_wallets SET first_ready_at = NULL WHERE vendor_id = _vendor;
  RETURN v_balance;
END $$;

-- As in lab_wallet.sql; new: "real", the part of each balance that is real money.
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
        'balance', coalesce(w.balance, 0), 'real', public.lab_wallet_real(l.vendor_id), 'on_hold', l.bookings_on_hold, 'has_qr', w.payment_qr IS NOT NULL,
        'bookings_30d', coalesce(r.bookings_30d, 0), 'taken_30d', coalesce(r.taken_30d, 0), 'last_added_at', a.last_added_at)
        ORDER BY l.name)
      FROM labs l
      LEFT JOIN public.lab_wallets w ON w.vendor_id = l.vendor_id
      LEFT JOIN recent r ON r.vendor_id = l.vendor_id
      LEFT JOIN added a ON a.vendor_id = l.vendor_id), '[]'::jsonb)
  );
$$;

-- ─── 3. Every line of the book ─────────────────────────────────────────────────────────
/**
 * All movements of BloodLyn's bank account: + came in, - went out. _demo true: demo money
 * counts too; false: only real money. real_amount is the real part of a line.
 */
CREATE OR REPLACE FUNCTION public.bank_lines(_demo boolean)
RETURNS TABLE (id text, at timestamptz, kind text, amount numeric, real_amount numeric, party_id uuid, party text,
  order_id uuid, order_number text, category text, note text, added_by text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH l AS (
    SELECT 'w' || e.id AS id, e.created_at AS at, 'lab_' || e.kind AS kind, e.amount,
      CASE WHEN e.kind = 'payout' THEN coalesce(-(e.detail->>'real')::numeric, e.amount)
           WHEN coalesce((e.detail->>'demo')::boolean, false) THEN 0 ELSE e.amount END AS real_amount,
      e.vendor_id AS party_id, public.revenue_lab_name(e.vendor_id) AS party, NULL::uuid AS order_id, NULL::text AS order_number,
      NULL::text AS category, e.note, CASE WHEN e.kind <> 'topup' THEN e.created_by END AS added_by
    FROM public.lab_wallet_entries e
    WHERE e.kind IN ('topup', 'payout') OR (e.kind = 'adjust' AND coalesce((e.detail->>'bank')::boolean, false))
    UNION ALL
    SELECT 'p' || cp.id, cp.created_at, 'consult_paid', cp.amount, CASE WHEN cp.demo THEN 0 ELSE cp.amount END,
      cp.doctor_id, w.name, cp.order_id, cp.order_number, NULL, NULL, NULL
    FROM public.consult_payments cp JOIN public.doctor_wallets w USING (doctor_id)
    UNION ALL
    SELECT 'r' || cp.id, cp.settled_at, 'consult_refund', -cp.refund_amount, CASE WHEN cp.demo THEN 0 ELSE -cp.refund_amount END,
      cp.doctor_id, w.name, cp.order_id, cp.order_number, cp.outcome, cp.note, cp.settled_by
    FROM public.consult_payments cp JOIN public.doctor_wallets w USING (doctor_id) WHERE cp.state = 'refunded'
    UNION ALL
    SELECT 'd' || dw.id, dw.decided_at, 'doctor_withdrawal', -dw.amount, CASE WHEN dw.demo THEN 0 ELSE -dw.amount END,
      dw.doctor_id, w.name, NULL, NULL, NULL, dw.note, dw.decided_by
    FROM public.doctor_withdrawals dw JOIN public.doctor_wallets w USING (doctor_id) WHERE dw.status = 'paid'
    UNION ALL
    SELECT 'o' || i.id,
      CASE WHEN i.received_on = (i.created_at AT TIME ZONE 'Asia/Kolkata')::date THEN i.created_at ELSE (i.received_on::timestamp + interval '12 hours') AT TIME ZONE 'Asia/Kolkata' END,
      CASE i.kind WHEN 'other' THEN 'other_income' ELSE i.kind END, i.amount, i.amount,
      i.vendor_id, public.revenue_lab_name(i.vendor_id), NULL, NULL, NULL, i.note, i.created_by
    FROM public.other_income i WHERE i.removed_at IS NULL
    UNION ALL
    SELECT 'b' || b.id,
      CASE WHEN b.kind = 'opening' THEN b.moved_on::timestamp AT TIME ZONE 'Asia/Kolkata'
           WHEN b.moved_on = (b.created_at AT TIME ZONE 'Asia/Kolkata')::date THEN b.created_at
           ELSE (b.moved_on::timestamp + interval '12 hours') AT TIME ZONE 'Asia/Kolkata' END,
      b.kind, CASE WHEN b.kind IN ('opening', 'put_in') THEN b.amount ELSE -b.amount END,
      CASE WHEN b.kind IN ('opening', 'put_in') THEN b.amount ELSE -b.amount END,
      NULL, NULL, NULL, NULL, b.category, b.note, b.created_by
    FROM public.bank_entries b WHERE b.removed_at IS NULL
  )
  SELECT l.id, l.at, l.kind, CASE WHEN _demo THEN l.amount ELSE l.real_amount END, l.real_amount, l.party_id, l.party,
    l.order_id, l.order_number, l.category, l.note, l.added_by
  FROM l WHERE _demo OR l.real_amount <> 0;
$$;

/**
 * What is in the bank and whose it is. bank = labs + doctors + coming + ours, and ours is
 * everything earned, put in, spent and taken out: "unexplained" is what is left over, 0 when
 * every rupee has a reason.
 */
CREATE OR REPLACE FUNCTION public.bank_position(_demo boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH l AS (
    SELECT kind, amount FROM public.bank_lines(_demo)
  ), b AS (
    SELECT coalesce(sum(amount), 0) AS bank,
      coalesce(sum(amount) FILTER (WHERE amount > 0), 0) AS came_in, coalesce(-sum(amount) FILTER (WHERE amount < 0), 0) AS went_out,
      coalesce(sum(amount) FILTER (WHERE kind LIKE 'lab\_%'), 0) AS lab_bank,
      coalesce(sum(amount) FILTER (WHERE kind IN ('sponsor', 'joining_fee', 'other_income')), 0) AS other_income,
      coalesce(sum(amount) FILTER (WHERE kind = 'opening'), 0) AS opening, coalesce(sum(amount) FILTER (WHERE kind = 'put_in'), 0) AS put_in,
      coalesce(-sum(amount) FILTER (WHERE kind = 'taken_out'), 0) AS taken_out, coalesce(-sum(amount) FILTER (WHERE kind = 'expense'), 0) AS spent
    FROM l
  ), labs AS (
    SELECT coalesce(sum(CASE WHEN _demo THEN greatest(w.balance, 0) ELSE public.lab_wallet_real(w.vendor_id) END), 0) AS money,
      -- A lab whose balance went under zero owes this commission; it isn't in the bank yet.
      coalesce(sum(greatest(-w.balance, 0)), 0) AS owed
    FROM public.lab_wallets w
  ), fixes AS (
    -- Added to wallets without money coming in: BloodLyn pays for it (minus: BloodLyn keeps it).
    SELECT coalesce(sum(e.amount), 0) AS given FROM public.lab_wallet_entries e
    WHERE e.kind = 'adjust' AND NOT coalesce((e.detail->>'bank')::boolean, false)
  ), c AS (
    SELECT coalesce(sum(amount) FILTER (WHERE state = 'held'), 0) AS coming,
      coalesce(sum(doctor_net) FILTER (WHERE state = 'earned'), 0) AS shares,
      coalesce(sum(commission + platform_fee) FILTER (WHERE state = 'earned'), 0) + coalesce(sum(amount - refund_amount) FILTER (WHERE state = 'refunded'), 0) AS earned
    FROM public.consult_payments WHERE _demo OR NOT demo
  ), d AS (
    SELECT c.shares - coalesce((SELECT sum(dw.amount) FROM public.doctor_withdrawals dw WHERE dw.status = 'paid' AND (_demo OR NOT dw.demo)), 0) AS money FROM c
  ), t AS (
    SELECT b.bank - labs.money - d.money - c.coming AS ours,
      -- With demo money: what was really taken from the wallets. Real money only: what is left
      -- of the labs' real money after what is still theirs.
      CASE WHEN _demo THEN coalesce((SELECT -sum(e.amount) FROM public.lab_wallet_entries e WHERE e.kind IN ('charge', 'refund')), 0)
           ELSE b.lab_bank + fixes.given + labs.owed - labs.money END AS earned_labs
    FROM b, labs, fixes, c, d
  )
  SELECT jsonb_build_object(
    'bank', b.bank, 'in', b.came_in, 'out', b.went_out,
    'labs', labs.money, 'doctors', d.money, 'coming', c.coming, 'wallets', labs.money + d.money + c.coming,
    'ours', t.ours, 'earned_labs', t.earned_labs, 'earned_doctors', c.earned, 'other_income', b.other_income,
    'opening', b.opening, 'put_in', b.put_in, 'taken_out', b.taken_out, 'spent', b.spent, 'given', fixes.given, 'owed', labs.owed,
    'unexplained', t.ours - (t.earned_labs + c.earned + b.other_income + b.opening + b.put_in - b.taken_out - b.spent - fixes.given - labs.owed)
  ) FROM b, labs, fixes, c, d, t;
$$;

/**
 * The Transactions page in one answer: what is in the bank with and without demo money, the
 * last comparison with the real bank, whether the book adds up, and a page of lines with the
 * balance after each. _show: in, out, labs, doctors (and their patients), ours (by Admin).
 * _demo: whether demo money counts; empty: while labs or doctors still use it.
 */
CREATE OR REPLACE FUNCTION public.bank_book(
  _from date DEFAULT NULL, _to date DEFAULT NULL, _show text DEFAULT NULL, _search text DEFAULT NULL,
  _demo boolean DEFAULT NULL, _limit integer DEFAULT 25, _offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH q AS (
    SELECT nullif(btrim(replace(replace(coalesce(_search, ''), '%', ''), '_', '')), '') AS text,
      (SELECT s.demo_money FROM public.lab_wallet_settings s WHERE s.id) OR (SELECT s.demo FROM public.doctor_pay_settings s WHERE s.id) AS demo_on
  ), lines AS (
    -- The balance counts every line before it, also those the filter hides.
    SELECT l.*, sum(l.amount) OVER (ORDER BY l.at, l.id) AS balance
    FROM q, public.bank_lines(coalesce(_demo, q.demo_on)) l
  ), found AS (
    SELECT l.* FROM lines l, q
    WHERE (_from IS NULL OR l.at >= _from::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND (_to IS NULL OR l.at < (_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND CASE _show WHEN 'in' THEN l.amount > 0 WHEN 'out' THEN l.amount < 0
        WHEN 'labs' THEN l.kind LIKE 'lab\_%' WHEN 'doctors' THEN l.kind IN ('consult_paid', 'consult_refund', 'doctor_withdrawal')
        WHEN 'ours' THEN l.id LIKE 'b%' OR l.id LIKE 'o%' ELSE true END
      AND (q.text IS NULL OR concat_ws(' ', l.party, l.order_number, l.note, l.category, replace(l.kind, '_', ' ')) ILIKE '%' || q.text || '%')
  ), k AS (
    SELECT * FROM public.bank_checks ORDER BY id DESC LIMIT 1
  ), r AS (
    SELECT public.bank_position(false) AS real_money
  ), a AS (
    SELECT public.bank_position(true) AS all_money
  )
  SELECT jsonb_build_object(
    'demo_on', q.demo_on, 'demo', coalesce(_demo, q.demo_on), 'with_demo', a.all_money, 'real', r.real_money,
    'opening_done', EXISTS (SELECT 1 FROM public.bank_entries b WHERE b.kind = 'opening' AND b.removed_at IS NULL),
    'compared', (SELECT jsonb_build_object('balance', k.balance, 'book', k.book, 'at', k.created_at, 'by', k.created_by,
      'moved_since', k.book <> (r.real_money->>'bank')::numeric) FROM k),
    'check', jsonb_build_object(
      'unexplained', greatest(abs((a.all_money->>'unexplained')::numeric), abs((r.real_money->>'unexplained')::numeric)),
      'labs_off', (SELECT count(*) FROM public.lab_wallets w
        WHERE w.balance <> coalesce((SELECT sum(e.amount) FROM public.lab_wallet_entries e WHERE e.vendor_id = w.vendor_id), 0)),
      'doctors', public.doctor_money_check()),
    'total', (SELECT count(*) FROM found),
    'in', (SELECT coalesce(sum(amount) FILTER (WHERE amount > 0), 0) FROM found),
    'out', (SELECT coalesce(-sum(amount) FILTER (WHERE amount < 0), 0) FROM found),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.at DESC, p.id DESC) FROM (
      SELECT * FROM found ORDER BY at DESC, id DESC LIMIT least(greatest(coalesce(_limit, 25), 1), 1000) OFFSET greatest(coalesce(_offset, 0), 0)
    ) p), '[]'::jsonb)
  ) FROM q, a, r;
$$;

-- ─── 4. What Admin adds, removes and compares ──────────────────────────────────────────
/** One line by Admin; the same request is saved once. Income goes where Revenue counts it. */
CREATE OR REPLACE FUNCTION public.bank_entry_add(_kind text, _category text, _amount numeric, _vendor uuid, _note text, _moved_on date, _by text, _request_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_note text := left(btrim(coalesce(_note, '')), 300);
BEGIN
  IF _kind IN ('sponsor', 'joining_fee', 'other_income') THEN
    PERFORM public.other_income_add(CASE _kind WHEN 'other_income' THEN 'other' ELSE _kind END, _amount, _vendor, _note, _moved_on, _by, _request_key);
    RETURN;
  END IF;
  IF _kind IS NULL OR _kind NOT IN ('opening', 'put_in', 'taken_out', 'expense') THEN
    RAISE EXCEPTION 'Choose what the money was for' USING ERRCODE = '22023', DETAIL = 'invalid_kind';
  END IF;
  IF _kind = 'expense' AND (_category IS NULL OR _category NOT IN ('rent', 'salary', 'marketing', 'software', 'bank_charge', 'travel', 'tax', 'other')) THEN
    RAISE EXCEPTION 'Choose what kind of expense it was' USING ERRCODE = '22023', DETAIL = 'invalid_category';
  END IF;
  IF _amount IS NULL OR _amount <= 0 OR _amount > 10000000 OR _amount <> round(_amount, 2) THEN
    RAISE EXCEPTION 'Enter an amount' USING ERRCODE = '22023', DETAIL = 'invalid_amount';
  END IF;
  IF _kind = 'opening' AND v_note = '' THEN v_note := 'In the bank before this book began'; END IF;
  IF length(v_note) < 3 THEN
    RAISE EXCEPTION 'Write a short note' USING ERRCODE = '22023', DETAIL = 'reason_required';
  END IF;
  IF _moved_on IS NULL OR _moved_on > (now() AT TIME ZONE 'Asia/Kolkata')::date OR _moved_on < date '2024-01-01' THEN
    RAISE EXCEPTION 'Choose the day the money moved' USING ERRCODE = '22023', DETAIL = 'invalid_date';
  END IF;
  IF coalesce(length(_request_key), 0) < 8 THEN
    RAISE EXCEPTION 'Please try again' USING ERRCODE = '22023', DETAIL = 'invalid_request';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_entries WHERE request_key = _request_key) THEN RETURN; END IF;
  BEGIN
    INSERT INTO public.bank_entries (kind, category, amount, note, moved_on, created_by, request_key)
    VALUES (_kind, CASE WHEN _kind = 'expense' THEN _category END, _amount, v_note, _moved_on, _by, _request_key);
  EXCEPTION WHEN unique_violation THEN
    -- The same tap a moment earlier, or a second starting balance.
    IF NOT EXISTS (SELECT 1 FROM public.bank_entries WHERE request_key = _request_key) THEN
      RAISE EXCEPTION 'The starting balance is already written. Remove it first to change it.' USING ERRCODE = '22023', DETAIL = 'opening_exists';
    END IF;
  END;
END $$;

/** Takes a line Admin added out of the book (b…: bank_entries, o…: other_income). */
CREATE OR REPLACE FUNCTION public.bank_entry_remove(_id text, _by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce(_id, '') !~ '^[bo][0-9]{1,18}$' THEN
    RAISE EXCEPTION 'Only a line added by Admin can be removed' USING ERRCODE = '22023', DETAIL = 'not_removable';
  END IF;
  IF left(_id, 1) = 'o' THEN
    PERFORM public.other_income_remove(substr(_id, 2)::bigint, _by);
    RETURN;
  END IF;
  UPDATE public.bank_entries SET removed_at = now(), removed_by = _by WHERE id = substr(_id, 2)::bigint AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'This entry is already removed' USING ERRCODE = 'P0002'; END IF;
END $$;

/** Admin typed what the real bank shows: kept beside what the book says, real money only. */
CREATE OR REPLACE FUNCTION public.bank_compare(_balance numeric, _by text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_book numeric := (public.bank_position(false)->>'bank')::numeric;
BEGIN
  IF _balance IS NULL OR abs(_balance) >= 1000000000 OR _balance <> round(_balance, 2) THEN
    RAISE EXCEPTION 'Enter the balance your bank shows' USING ERRCODE = '22023', DETAIL = 'invalid_amount';
  END IF;
  INSERT INTO public.bank_checks (balance, book, created_by) VALUES (_balance, v_book, _by);
  RETURN jsonb_build_object('balance', _balance, 'book', v_book);
END $$;

-- ─── 5. Revenue: doctors beside labs ───────────────────────────────────────────────────
-- commission, platform_fee and bookings are everything; the doctor_ columns are their part.
-- Doctors' payments of the current kind only (demo until a payment company is connected),
-- counted on the day the consultation was settled.
DROP FUNCTION IF EXISTS public.revenue_income(date, date);
CREATE FUNCTION public.revenue_income(_from date, _to date)
RETURNS TABLE (commission numeric, platform_fee numeric, other numeric, bookings bigint,
  doctor_commission numeric, doctor_platform_fee numeric, doctor_bookings bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH e AS (
    SELECT CASE WHEN kind = 'charge' THEN 1 ELSE -1 END AS sign, detail
    FROM public.lab_wallet_entries
    WHERE kind IN ('charge', 'refund')
      AND created_at >= _from::timestamp AT TIME ZONE 'Asia/Kolkata' AND created_at < (_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
  ), labs AS (
    SELECT coalesce(sum(sign * (detail->>'commission')::numeric), 0) AS commission, coalesce(sum(sign * (detail->>'platform_fee')::numeric), 0) AS platform_fee,
      coalesce(sum(sign), 0)::bigint AS bookings FROM e
  ), docs AS (
    SELECT coalesce(sum(cp.commission) FILTER (WHERE cp.state = 'earned'), 0) AS commission,
      coalesce(sum(CASE cp.state WHEN 'earned' THEN cp.platform_fee ELSE cp.amount - cp.refund_amount END), 0) AS platform_fee,
      count(*) FILTER (WHERE cp.state = 'earned') AS bookings
    FROM public.consult_payments cp
    WHERE cp.settled_at >= _from::timestamp AT TIME ZONE 'Asia/Kolkata' AND cp.settled_at < (_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
      AND cp.demo = (SELECT s.demo FROM public.doctor_pay_settings s WHERE s.id)
  )
  SELECT labs.commission + docs.commission, labs.platform_fee + docs.platform_fee,
    coalesce((SELECT sum(amount) FROM public.other_income WHERE removed_at IS NULL AND received_on BETWEEN _from AND _to), 0),
    labs.bookings + docs.bookings, docs.commission, docs.platform_fee, docs.bookings
  FROM labs, docs;
$$;

-- As in revenue_reports.sql; new: the doctors, in the days, in their own numbers and list.
CREATE OR REPLACE FUNCTION public.revenue_overview(_from date DEFAULT NULL, _to date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_to date := least(coalesce(_to, (now() AT TIME ZONE 'Asia/Kolkata')::date), (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_from date := _from;
  v_start timestamptz;
  v_end timestamptz;
  v_step text;
  v_demo boolean := (SELECT s.demo FROM public.doctor_pay_settings s WHERE s.id);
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

  WITH every_order AS (
    SELECT o.vendor_id, o.lab_name, o.status, o.call_status, o.total, o.lab_amount, o.collection_fee, o.subtotal, o.discount,
      o.payment_status, o.payment_method, o.created_at, o.sample_collected_at, public.is_doctor_order(o.test_name, o.order_number) AS consult
    FROM public.orders o
    WHERE (o.created_at >= v_start AND o.created_at < v_end) OR (o.sample_collected_at >= v_start AND o.sample_collected_at < v_end)
  ), o AS (
    SELECT o.vendor_id, o.lab_name, lower(coalesce(o.status, '')) AS status, coalesce(o.total, 0) AS total,
      greatest(coalesce(o.lab_amount - coalesce(o.collection_fee, 0), o.subtotal - coalesce(o.discount, 0), 0), 0) AS tests,
      CASE WHEN lower(coalesce(o.payment_status, '')) = 'paid' AND lower(coalesce(o.payment_method, '')) IN ('cash', 'online') THEN lower(o.payment_method) END AS paid_by,
      o.created_at >= v_start AND o.created_at < v_end AS booked,
      lower(coalesce(o.status, '')) <> 'cancelled' AND o.sample_collected_at >= v_start AND o.sample_collected_at < v_end AS collected,
      date_trunc(v_step, o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS booked_on,
      date_trunc(v_step, o.sample_collected_at AT TIME ZONE 'Asia/Kolkata')::date AS collected_on
    FROM every_order o WHERE NOT o.consult
  ), c AS (
    SELECT o.vendor_id AS doctor_id, o.lab_name AS name, lower(coalesce(o.status, '')) AS status, lower(coalesce(o.call_status, '')) AS call_status,
      date_trunc(v_step, o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS booked_on
    FROM every_order o WHERE o.consult AND o.created_at >= v_start AND o.created_at < v_end
  ), e AS (
    SELECT vendor_id, kind, amount, CASE kind WHEN 'charge' THEN 1 WHEN 'refund' THEN -1 ELSE 0 END AS sign,
      coalesce((detail->>'commission')::numeric, 0) AS commission, coalesce((detail->>'platform_fee')::numeric, 0) AS platform_fee,
      date_trunc(v_step, created_at AT TIME ZONE 'Asia/Kolkata')::date AS on_day
    FROM public.lab_wallet_entries WHERE created_at >= v_start AND created_at < v_end
  ), p AS (
    SELECT cp.doctor_id, cp.state, cp.fee, CASE cp.state WHEN 'earned' THEN cp.commission ELSE 0 END AS commission,
      CASE cp.state WHEN 'earned' THEN cp.platform_fee ELSE cp.amount - cp.refund_amount END AS platform_fee,
      date_trunc(v_step, cp.settled_at AT TIME ZONE 'Asia/Kolkata')::date AS on_day
    FROM public.consult_payments cp WHERE cp.settled_at >= v_start AND cp.settled_at < v_end AND cp.demo = v_demo
  ), x AS (
    SELECT amount, date_trunc(v_step, received_on::timestamp)::date AS on_day
    FROM public.other_income WHERE removed_at IS NULL AND received_on BETWEEN v_from AND v_to
  ), days AS (
    SELECT d::date AS day FROM generate_series(date_trunc(v_step, v_from::timestamp), v_to::timestamp, ('1 ' || v_step)::interval) d
  ), by_entry AS (
    SELECT on_day, sum(commission) AS commission, sum(platform_fee) AS platform_fee FROM (
      SELECT on_day, sign * commission AS commission, sign * platform_fee AS platform_fee FROM e UNION ALL SELECT on_day, commission, platform_fee FROM p
    ) both_sides GROUP BY on_day
  ), lab_income AS (
    SELECT vendor_id, sum(sign * commission) AS commission, sum(sign * platform_fee) AS platform_fee FROM e WHERE sign <> 0 GROUP BY vendor_id
  ), lab_orders AS (
    SELECT vendor_id, max(lab_name) AS lab_name, count(*) FILTER (WHERE booked) AS booked, count(*) FILTER (WHERE collected) AS collected,
      coalesce(sum(tests) FILTER (WHERE collected), 0) AS tests
    FROM o WHERE vendor_id IS NOT NULL GROUP BY vendor_id
  ), doctor_income AS (
    SELECT doctor_id, count(*) FILTER (WHERE state = 'earned') AS paid, coalesce(sum(fee) FILTER (WHERE state = 'earned'), 0) AS fees,
      sum(commission) AS commission, sum(platform_fee) AS platform_fee FROM p GROUP BY doctor_id
  ), doctor_orders AS (
    SELECT doctor_id, max(name) AS name, count(*) AS booked FROM c WHERE doctor_id IS NOT NULL GROUP BY doctor_id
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
    'consults', (SELECT jsonb_build_object(
      'booked', count(*), 'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
      'seen', count(*) FILTER (WHERE status IN ('completed', 'report_ready', 'report_delivered') OR (status <> 'cancelled' AND call_status IN ('ended', 'completed')))) FROM c),
    'wallets', jsonb_build_object(
      'held', (SELECT coalesce(sum(balance), 0) FROM public.lab_wallets),
      'added', (SELECT coalesce(sum(amount), 0) FROM e WHERE kind = 'topup'),
      'corrected', (SELECT coalesce(sum(amount), 0) FROM e WHERE kind = 'adjust'),
      'returned', (SELECT coalesce(-sum(amount), 0) FROM e WHERE kind = 'payout'),
      'on_hold', (SELECT count(*) FROM public.diagnostic_centers WHERE bookings_on_hold AND is_active),
      -- What the doctors earned and weren't sent yet, as in bank_position. A consultation still
      -- to come isn't theirs yet: the patient can still get it back.
      'doctors', (SELECT coalesce(sum(cp.doctor_net), 0) FROM public.consult_payments cp WHERE cp.state = 'earned' AND cp.demo = v_demo)
        - (SELECT coalesce(sum(dw.amount), 0) FROM public.doctor_withdrawals dw WHERE dw.status = 'paid' AND dw.demo = v_demo),
      'doctors_waiting', (SELECT coalesce(sum(dw.amount), 0) FROM public.doctor_withdrawals dw WHERE dw.status = 'requested' AND dw.demo = v_demo)),
    'settings', (SELECT jsonb_build_object('started_at', s.started_at, 'demo_money', s.demo_money) FROM public.lab_wallet_settings s WHERE s.id),
    'doctor_settings', (SELECT jsonb_build_object('started_at', s.started_at, 'demo', s.demo) FROM public.doctor_pay_settings s WHERE s.id),
    'percent', (SELECT r.percent FROM public.lab_commission_rates r WHERE r.starts_at <= now() ORDER BY r.starts_at DESC, r.id DESC LIMIT 1),
    'doctor_percent', (SELECT r.percent FROM public.doctor_commission_rates r WHERE r.starts_at <= now() ORDER BY r.starts_at DESC, r.id DESC LIMIT 1),
    'days', (SELECT jsonb_agg(jsonb_build_object(
        'day', d.day, 'commission', coalesce(b.commission, 0), 'platform_fee', coalesce(b.platform_fee, 0),
        'other', coalesce((SELECT sum(x.amount) FROM x WHERE x.on_day = d.day), 0),
        'booked', (SELECT count(*) FROM o WHERE o.booked AND o.booked_on = d.day),
        'collected', (SELECT count(*) FROM o WHERE o.collected AND o.collected_on = d.day),
        'consults', (SELECT count(*) FROM c WHERE c.booked_on = d.day)) ORDER BY d.day)
      FROM days d LEFT JOIN by_entry b ON b.on_day = d.day),
    'labs', coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.commission + l.platform_fee DESC, l.tests DESC, l.booked DESC) FROM (
        SELECT coalesce(lo.vendor_id, li.vendor_id) AS vendor_id,
          coalesce(public.revenue_lab_name(coalesce(lo.vendor_id, li.vendor_id)), lo.lab_name, 'Lab no longer listed') AS name,
          coalesce(lo.booked, 0) AS booked, coalesce(lo.collected, 0) AS collected, coalesce(lo.tests, 0) AS tests,
          coalesce(li.commission, 0) AS commission, coalesce(li.platform_fee, 0) AS platform_fee
        FROM lab_orders lo FULL JOIN lab_income li ON li.vendor_id = lo.vendor_id
        ORDER BY coalesce(li.commission, 0) + coalesce(li.platform_fee, 0) DESC, coalesce(lo.tests, 0) DESC LIMIT 100
      ) l), '[]'::jsonb),
    'doctors', coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.commission + l.platform_fee DESC, l.booked DESC) FROM (
        SELECT coalesce(dox.doctor_id, di.doctor_id) AS doctor_id, coalesce(w.name, dox.name, 'Doctor no longer listed') AS name,
          coalesce(dox.booked, 0) AS booked, coalesce(di.paid, 0) AS paid, coalesce(di.fees, 0) AS fees,
          coalesce(di.commission, 0) AS commission, coalesce(di.platform_fee, 0) AS platform_fee
        FROM doctor_orders dox FULL JOIN doctor_income di ON di.doctor_id = dox.doctor_id
        LEFT JOIN public.doctor_wallets w ON w.doctor_id = coalesce(dox.doctor_id, di.doctor_id)
        ORDER BY coalesce(di.commission, 0) + coalesce(di.platform_fee, 0) DESC, coalesce(dox.booked, 0) DESC LIMIT 100
      ) l), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END $$;

-- As in revenue_reports.sql; new: the doctors' wallets, and _side ('labs' or 'doctors') for
-- the pages that show one of the two. Doctors' kinds:
--   consult      the doctor earned a consultation: the share goes into the wallet
--   consult_fee  the patient cancelled in time: only the platform fee was kept
--   withdrawal   sent to the doctor's bank
DROP FUNCTION IF EXISTS public.revenue_ledger(date, date, text, uuid, text, integer, integer);
CREATE OR REPLACE FUNCTION public.revenue_ledger(
  _from date DEFAULT NULL, _to date DEFAULT NULL, _kind text DEFAULT NULL, _vendor uuid DEFAULT NULL,
  _search text DEFAULT NULL, _limit integer DEFAULT 25, _offset integer DEFAULT 0, _side text DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH q AS (
    SELECT nullif(btrim(replace(replace(coalesce(_search, ''), '%', ''), '_', '')), '') AS text,
      (SELECT s.demo FROM public.doctor_pay_settings s WHERE s.id) AS demo
  ), rows AS (
    SELECT 'w' || e.id AS id, e.kind, e.created_at AS at, e.amount, e.balance_after,
      CASE WHEN e.kind IN ('charge', 'refund') THEN -e.amount ELSE 0 END AS income,
      e.vendor_id, public.revenue_lab_name(e.vendor_id) AS lab_name, e.order_id, e.order_number, e.detail, e.note, e.created_by, 'labs' AS side
    FROM public.lab_wallet_entries e
    UNION ALL
    SELECT 'c' || cp.id, CASE cp.state WHEN 'earned' THEN 'consult' ELSE 'consult_fee' END, cp.settled_at,
      CASE cp.state WHEN 'earned' THEN cp.doctor_net ELSE 0 END, NULL,
      CASE cp.state WHEN 'earned' THEN cp.commission + cp.platform_fee ELSE cp.amount - cp.refund_amount END,
      cp.doctor_id, w.name, cp.order_id, cp.order_number,
      jsonb_build_object('fee', cp.fee, 'percent', cp.percent, 'outcome', cp.outcome, 'demo', cp.demo,
        'commission', CASE cp.state WHEN 'earned' THEN cp.commission ELSE 0 END,
        'platform_fee', CASE cp.state WHEN 'earned' THEN cp.platform_fee ELSE cp.amount - cp.refund_amount END),
      NULL, cp.settled_by, 'doctors'
    FROM q, public.consult_payments cp JOIN public.doctor_wallets w USING (doctor_id)
    WHERE cp.demo = q.demo AND (cp.state = 'earned' OR (cp.state = 'refunded' AND cp.amount > cp.refund_amount))
    UNION ALL
    SELECT 'd' || dw.id, 'withdrawal', dw.decided_at, -dw.amount, NULL, 0, dw.doctor_id, w.name, NULL, NULL,
      jsonb_build_object('demo', dw.demo), dw.note, dw.decided_by, 'doctors'
    FROM q, public.doctor_withdrawals dw JOIN public.doctor_wallets w USING (doctor_id) WHERE dw.status = 'paid' AND dw.demo = q.demo
    UNION ALL
    SELECT 'o' || i.id, 'other', (i.received_on::timestamp + interval '12 hours') AT TIME ZONE 'Asia/Kolkata', i.amount, NULL,
      i.amount, i.vendor_id, public.revenue_lab_name(i.vendor_id), NULL, NULL, jsonb_build_object('type', i.kind), i.note, i.created_by, 'other'
    FROM public.other_income i WHERE i.removed_at IS NULL
  ), found AS (
    SELECT r.* FROM rows r, q
    WHERE (_from IS NULL OR r.at >= _from::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND (_to IS NULL OR r.at < (_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND (_vendor IS NULL OR r.vendor_id = _vendor)
      AND (_side IS NULL OR r.side = _side)
      AND CASE _kind WHEN 'income' THEN r.kind IN ('charge', 'refund', 'consult', 'consult_fee', 'other')
        WHEN 'taken' THEN r.kind IN ('charge', 'refund', 'consult', 'consult_fee')
        ELSE _kind IS NULL OR r.kind = _kind END
      AND (q.text IS NULL OR concat_ws(' ', r.lab_name, r.order_number, r.note, r.detail->>'test_name') ILIKE '%' || q.text || '%')
  ), signed AS (
    SELECT CASE kind WHEN 'refund' THEN -1 WHEN 'charge' THEN 1 WHEN 'consult' THEN 1 WHEN 'consult_fee' THEN 1 ELSE 0 END AS sign, detail FROM found
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM found),
    'income', (SELECT coalesce(sum(income), 0) FROM found),
    'commission', (SELECT coalesce(sum(sign * coalesce((detail->>'commission')::numeric, 0)), 0) FROM signed),
    'platform_fee', (SELECT coalesce(sum(sign * coalesce((detail->>'platform_fee')::numeric, 0)), 0) FROM signed),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.at DESC, p.id DESC) FROM (
      SELECT * FROM found ORDER BY at DESC, id DESC LIMIT least(greatest(coalesce(_limit, 25), 1), 1000) OFFSET greatest(coalesce(_offset, 0), 0)
    ) p), '[]'::jsonb)
  );
$$;

-- ─── 6. Server only ────────────────────────────────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['lab_wallet_real(uuid)', 'bank_lines(boolean)', 'bank_position(boolean)', 'revenue_income(date, date)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'lab_wallet_adjust(uuid, numeric, text, text, text, boolean)', 'lab_wallet_close(uuid, text, text, text)', 'lab_wallets_overview()',
    'bank_book(date, date, text, text, boolean, integer, integer)', 'bank_entry_add(text, text, numeric, uuid, text, date, text, text)',
    'bank_entry_remove(text, text)', 'bank_compare(numeric, text)', 'revenue_overview(date, date)',
    'revenue_ledger(date, date, text, uuid, text, integer, integer, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
