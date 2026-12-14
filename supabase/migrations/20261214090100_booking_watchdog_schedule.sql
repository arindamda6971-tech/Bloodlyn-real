-- Runs the booking watchdog every minute (see 20261214090000_booking_watchdog.sql).
--
-- Before this works, the owner adds one secret in two places, with the same value:
--   1. Supabase dashboard → Edge Functions → Secrets: WATCHDOG_SECRET
--   2. Supabase dashboard → Vault: a secret named booking_watchdog_secret
-- Until then each call is refused (401) and nothing happens. Check it runs with:
--   SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 5;
--   SELECT * FROM public.watchdog_runs ORDER BY started_at DESC LIMIT 5;

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DO $$ BEGIN
  PERFORM cron.unschedule('booking-watchdog');
EXCEPTION WHEN OTHERS THEN NULL; -- not scheduled yet
END $$;

SELECT cron.schedule(
  'booking-watchdog',
  '* * * * *',
  $job$
  SELECT net.http_post(
    url := 'https://dmfqfswgnfpqeseqswhl.supabase.co/functions/v1/booking-watchdog',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-watchdog-secret', coalesce((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'booking_watchdog_secret' LIMIT 1), '')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 50000
  );
  $job$
);

-- Old run history goes after a week (the watchdog itself also trims what it keeps).
DO $$ BEGIN
  PERFORM cron.unschedule('booking-watchdog-cleanup');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule(
  'booking-watchdog-cleanup',
  '17 3 * * *',
  $job$
  DELETE FROM public.watchdog_runs WHERE started_at < now() - interval '7 days';
  DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days';
  $job$
);
