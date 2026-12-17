-- The booking watchdog is called only when it has something to do (the owner, 17 Dec 2026).
--
-- pg_cron called booking-watchdog every minute, day and night, and each run made about ten
-- requests even with nothing to watch: some 14,000 logged requests a day, most of the free
-- plan's log quota. Now pg_cron still looks every minute, but inside the database, which
-- logs nothing per request, and calls the watchdog only when one of these is true:
--   * the time the watchdog asked to be called again has come (it works that out at the end of
--     each run from the same rules it acts on, _shared/booking-watchdog.ts nextWatchdogCheck,
--     and asks again at least once a day, at 7 AM India time);
--   * a booking waiting for the lab or for a collector was made or changed since its last run;
--   * a message for a lab, or a missed-visit report, is waiting to be sent.
-- A run that fails before it finishes leaves the old time in place, so it is called again a
-- minute later, as before.
--
-- Apply this before deploying the new booking-watchdog: the old function keeps working with
-- it (it never sets next_check_at, so it is still called every minute).
-- See when it runs next with:
--   SELECT next_check_at, orders_seen_at FROM public.watchdog_settings;
--   SELECT * FROM public.watchdog_runs ORDER BY started_at DESC LIMIT 5;

ALTER TABLE public.watchdog_settings
  ADD COLUMN IF NOT EXISTS next_check_at timestamptz NOT NULL DEFAULT '-infinity',
  ADD COLUMN IF NOT EXISTS orders_seen_at timestamptz NOT NULL DEFAULT '-infinity';

-- Bookings the watchdog watches, by when they last changed (orders.updated_at is stamped by
-- the update_orders_updated_at trigger on every change).
CREATE INDEX IF NOT EXISTS orders_watchdog_changed_idx ON public.orders (updated_at)
  WHERE status IN ('pending', 'confirmed', 'accepted');

/** True when the watchdog has something to do now. Same conditions as the run itself. */
CREATE OR REPLACE FUNCTION public.watchdog_due()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.watchdog_settings s
    WHERE s.id
      AND s.lease_until < now() -- a run still going is left to finish
      AND (
        s.next_check_at <= now()
        OR EXISTS (
          SELECT 1 FROM public.orders o
          WHERE o.status IN ('pending', 'confirmed', 'accepted') AND o.updated_at > s.orders_seen_at
        )
        OR EXISTS (
          SELECT 1 FROM public.lab_alert_outbox a
          WHERE a.delivered_at IS NULL AND a.failed_at IS NULL AND a.next_attempt_at <= now()
        )
        OR EXISTS (
          SELECT 1 FROM public.no_show_deliveries d
          WHERE d.delivered_at IS NULL AND d.failed_at IS NULL AND d.next_attempt_at <= now()
            AND d.reported_at <= now() - interval '2 minutes' -- report-no-show is still sending one this new
        )
      )
  );
$$;

/**
 * Starts a run in one request: takes the run lease (one run at a time), records the run, and
 * says the mode and whether lab messages or missed-visit reports are waiting. NULL when
 * another run is still going.
 */
CREATE OR REPLACE FUNCTION public.watchdog_start_run(_seconds integer DEFAULT 55)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_mode text;
  v_run bigint;
BEGIN
  UPDATE public.watchdog_settings SET lease_until = now() + make_interval(secs => _seconds)
  WHERE id AND lease_until < now()
  RETURNING mode INTO v_mode;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.watchdog_runs (mode) VALUES (v_mode) RETURNING id INTO v_run;
  RETURN jsonb_build_object(
    'run_id', v_run,
    'mode', v_mode,
    'alerts_due', EXISTS (
      SELECT 1 FROM public.lab_alert_outbox a
      WHERE a.delivered_at IS NULL AND a.failed_at IS NULL AND a.next_attempt_at <= now()
    ),
    'reports_due', EXISTS (
      SELECT 1 FROM public.no_show_deliveries d
      WHERE d.delivered_at IS NULL AND d.failed_at IS NULL AND d.next_attempt_at <= now()
        AND d.reported_at <= now() - interval '2 minutes'
    )
  );
END;
$$;

/**
 * Ends a run in one request: saves what it did, when to call it again (never more than a day
 * away, whatever it asks), that it has seen bookings changed up to a minute before it started
 * (a booking saved as the run began is looked at again), and frees the lease.
 */
CREATE OR REPLACE FUNCTION public.watchdog_finish_run(
  _run_id bigint, _summary jsonb, _error text, _next_check_at timestamptz
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_started timestamptz;
BEGIN
  UPDATE public.watchdog_runs
  SET finished_at = now(), mode = coalesce(_summary->>'mode', mode), summary = coalesce(_summary, '{}'::jsonb), error = _error
  WHERE id = _run_id
  RETURNING started_at INTO v_started;

  UPDATE public.watchdog_settings
  SET lease_until = '-infinity',
      next_check_at = least(coalesce(_next_check_at, now() + interval '1 minute'), now() + interval '1 day'),
      orders_seen_at = CASE
        WHEN v_started IS NULL THEN orders_seen_at
        ELSE greatest(orders_seen_at, v_started - interval '1 minute')
      END
  WHERE id;
END;
$$;

/** What pg_cron runs each minute: calls booking-watchdog only when it has something to do. */
CREATE OR REPLACE FUNCTION public.watchdog_tick()
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.watchdog_due() THEN
    RETURN;
  END IF;
  PERFORM net.http_post(
    url := 'https://dmfqfswgnfpqeseqswhl.supabase.co/functions/v1/booking-watchdog',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-watchdog-secret', coalesce((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'booking_watchdog_secret' LIMIT 1), '')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 50000
  );
END;
$$;

REVOKE ALL ON FUNCTION public.watchdog_due() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.watchdog_start_run(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.watchdog_finish_run(bigint, jsonb, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.watchdog_tick() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.watchdog_due() TO service_role;
GRANT EXECUTE ON FUNCTION public.watchdog_start_run(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.watchdog_finish_run(bigint, jsonb, text, timestamptz) TO service_role;
-- watchdog_take_lease / watchdog_end_lease stay for the old function until the new one is deployed.

DO $$ BEGIN
  PERFORM cron.unschedule('booking-watchdog');
EXCEPTION WHEN OTHERS THEN NULL; -- not scheduled yet
END $$;

SELECT cron.schedule('booking-watchdog', '* * * * *', 'SELECT public.watchdog_tick()');
