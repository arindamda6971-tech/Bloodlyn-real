-- Booking updates reach the patient's phone even with BloodLyn closed: each new row in
-- patient_notifications of a kind the phone gets is handed to the inbox-push function,
-- which sends it through Firebase and records pushed_at when a phone took it (the app
-- then doesn't show it twice). Uses the watchdog's Vault secret, which inbox-push checks
-- as WATCHDOG_SECRET. Never blocks the change that made the alert.

ALTER TABLE public.patient_notifications ADD COLUMN IF NOT EXISTS pushed_at timestamptz;

CREATE OR REPLACE FUNCTION public.push_patient_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.kind IN ('status', 'no_collector_yet', 'lab_request') AND NEW.user_id IS NOT NULL THEN
    PERFORM net.http_post(
      url := 'https://dmfqfswgnfpqeseqswhl.supabase.co/functions/v1/inbox-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-watchdog-secret', coalesce((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'booking_watchdog_secret' LIMIT 1), '')
      ),
      body := jsonb_build_object('id', NEW.id),
      timeout_milliseconds := 20000
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'push_patient_notification: %', SQLERRM;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.push_patient_notification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS push_patient_notification ON public.patient_notifications;
CREATE TRIGGER push_patient_notification
  AFTER INSERT ON public.patient_notifications
  FOR EACH ROW EXECUTE FUNCTION public.push_patient_notification();
