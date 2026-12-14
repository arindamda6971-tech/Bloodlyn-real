-- Booking watchdog, the patient's alert inbox, and the lab alert outbox.
--
-- Why: alerts reached a patient only while the app was open, a booking a lab never
-- answered waited forever, and a missed-visit report that failed to reach the Partner
-- portal was never sent again. Every minute pg_cron calls the booking-watchdog edge
-- function, which reminds labs, releases bookings nobody answered (once switched to
-- 'live'), and delivers the queued lab alerts and missed-visit reports.
--
-- Exactly once: each alert has a unique dedupe_key, and the orders trigger writes only
-- when a status really changes (it sees OLD and NEW, which Realtime never sent the app).

-- ─── 1. The patient's alert inbox ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.patient_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  -- 'status': the order reached `status`; 'no_collector_yet': the visit window began with
  -- no collector assigned (sent by the watchdog).
  kind text NOT NULL CHECK (kind IN ('status', 'no_collector_yet')),
  status text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- "<order id>:<status>", the same key the app uses to alert once per order and status.
  dedupe_key text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS patient_notifications_user_recent_idx ON public.patient_notifications (user_id, created_at DESC);
ALTER TABLE public.patient_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Patients read their own alerts" ON public.patient_notifications;
CREATE POLICY "Patients read their own alerts" ON public.patient_notifications
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Patients mark their own alerts read" ON public.patient_notifications;
CREATE POLICY "Patients mark their own alerts read" ON public.patient_notifications
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
-- Only the server writes alerts; a patient can change nothing but read_at.
REVOKE ALL ON public.patient_notifications FROM anon, authenticated;
GRANT SELECT ON public.patient_notifications TO authenticated;
GRANT UPDATE (read_at) ON public.patient_notifications TO authenticated;
GRANT ALL ON public.patient_notifications TO service_role;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.patient_notifications;
EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
END $$;

-- ─── 2. Alerts for labs, delivered to the Partner portal by the watchdog ───────────────
CREATE TABLE IF NOT EXISTS public.lab_alert_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN (
    'remind_accept', 'remind_accept_urgent', 'remind_assign', 'remind_assign_urgent',
    'released', 'patient_cancelled', 'patient_moved', 'missed_visit'
  )),
  dedupe_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  failed_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lab_alert_outbox_due_idx ON public.lab_alert_outbox (next_attempt_at)
  WHERE delivered_at IS NULL AND failed_at IS NULL;
ALTER TABLE public.lab_alert_outbox ENABLE ROW LEVEL SECURITY; -- server only
REVOKE ALL ON public.lab_alert_outbox FROM anon, authenticated;
GRANT ALL ON public.lab_alert_outbox TO service_role;

-- ─── 3. Missed-visit reports: retried until the Partner portal has them ────────────────
ALTER TABLE public.no_show_deliveries
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS failed_at timestamptz;
CREATE INDEX IF NOT EXISTS no_show_deliveries_due_idx ON public.no_show_deliveries (next_attempt_at)
  WHERE delivered_at IS NULL AND failed_at IS NULL;

-- ─── 4. Bookings a lab never answered ─────────────────────────────────────────────────
-- One row per booking that reached its deadline: in 'report_only' mode it only records
-- what would have happened; in 'live' mode the booking was released.
CREATE TABLE IF NOT EXISTS public.booking_releases (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  mode text NOT NULL CHECK (mode IN ('report_only', 'live')),
  released boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS booking_releases_vendor_idx ON public.booking_releases (vendor_id, decided_at DESC);
ALTER TABLE public.booking_releases ENABLE ROW LEVEL SECURITY; -- server only
REVOKE ALL ON public.booking_releases FROM anon, authenticated;
GRANT ALL ON public.booking_releases TO service_role;

-- ─── 5. Watchdog settings and its run log ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.watchdog_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- 'report_only' first: deadlines are recorded, nothing is released. Switch with
  -- UPDATE public.watchdog_settings SET mode = 'live';
  mode text NOT NULL DEFAULT 'report_only' CHECK (mode IN ('report_only', 'live')),
  -- One run at a time: a run takes the lease, and a run still going after a minute
  -- keeps the next one out.
  lease_until timestamptz NOT NULL DEFAULT '-infinity',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.watchdog_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.watchdog_settings ENABLE ROW LEVEL SECURITY; -- server only
REVOKE ALL ON public.watchdog_settings FROM anon, authenticated;
GRANT ALL ON public.watchdog_settings TO service_role;

CREATE TABLE IF NOT EXISTS public.watchdog_runs (
  id bigserial PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  mode text,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text
);
CREATE INDEX IF NOT EXISTS watchdog_runs_started_idx ON public.watchdog_runs (started_at DESC);
ALTER TABLE public.watchdog_runs ENABLE ROW LEVEL SECURITY; -- read in the dashboard
REVOKE ALL ON public.watchdog_runs FROM anon, authenticated;
GRANT ALL ON public.watchdog_runs TO service_role;
GRANT USAGE ON SEQUENCE public.watchdog_runs_id_seq TO service_role;

/** The run lease: true when this run may go ahead. */
CREATE OR REPLACE FUNCTION public.watchdog_take_lease(_seconds integer DEFAULT 55)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH taken AS (
    UPDATE public.watchdog_settings SET lease_until = now() + make_interval(secs => _seconds)
    WHERE id AND lease_until < now()
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM taken);
$$;
CREATE OR REPLACE FUNCTION public.watchdog_end_lease()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.watchdog_settings SET lease_until = '-infinity' WHERE id;
$$;
REVOKE ALL ON FUNCTION public.watchdog_take_lease(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.watchdog_end_lease() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.watchdog_take_lease(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.watchdog_end_lease() TO service_role;

-- ─── 6. Releasing a booking nobody answered ───────────────────────────────────────────
-- The reason the app and the portal recognise as "released".
CREATE OR REPLACE FUNCTION public.release_reason() RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'Released: the lab did not accept in time'::text;
$$;

-- Locks the booking and cancels it only if it is still waiting for the lab. If the lab
-- presses Accept at the same moment, exactly one of the two wins: the other sees the
-- changed row. Orders of one home visit are released together. Returns the released
-- orders (none when the lab had answered after all).
CREATE OR REPLACE FUNCTION public.release_unanswered_order(_order_id uuid)
RETURNS SETOF public.orders LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_order public.orders;
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'Server only' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF lower(coalesce(v_order.status, '')) NOT IN ('pending', 'confirmed') OR coalesce(v_order.is_escalated, false) THEN
    RETURN;
  END IF;
  RETURN QUERY
  UPDATE public.orders o
     SET status = 'cancelled', cancellation_reason = public.release_reason(),
         cancelled_at = now(), updated_at = now()
   WHERE (o.id = v_order.id OR (v_order.visit_group_id IS NOT NULL AND o.visit_group_id = v_order.visit_group_id))
     AND lower(coalesce(o.status, '')) IN ('pending', 'confirmed')
     AND NOT coalesce(o.is_escalated, false)
  RETURNING o.*;
END $$;
REVOKE ALL ON FUNCTION public.release_unanswered_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_unanswered_order(uuid) TO service_role;

-- ─── 7. Every real change to an order, recorded once ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_doctor_order(_test_name text, _order_number text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(_test_name, '') ~* '^\s*(video call|audio call|physical appointment|clinic visit) with '
      OR coalesce(_order_number, '') LIKE 'DOC%';
$$;

CREATE OR REPLACE FUNCTION public.record_order_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_status text := lower(coalesce(NEW.status, ''));
  v_old_status text := lower(coalesce(OLD.status, ''));
  v_reason text := btrim(coalesce(NEW.cancellation_reason, ''));
  v_doctor boolean := public.is_doctor_order(NEW.test_name, NEW.order_number);
  v_by_patient boolean := v_reason ~* '^cancelled by patient';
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
    INSERT INTO public.patient_notifications (user_id, order_id, kind, status, data, dedupe_key)
    VALUES (NEW.user_id, NEW.id, 'status', v_status, v_payload, NEW.id::text || ':' || v_status)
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
        INSERT INTO public.lab_alert_outbox (order_id, vendor_id, kind, dedupe_key, payload)
        VALUES (NEW.id, NEW.vendor_id, 'patient_cancelled', 'patient_cancelled:' || NEW.id, v_payload)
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
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'record_order_events skipped for order %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.record_order_events() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS record_order_events ON public.orders;
CREATE TRIGGER record_order_events AFTER UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.record_order_events();
