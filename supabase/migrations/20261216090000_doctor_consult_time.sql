-- A doctor consultation has a time (the owner, 16 Dec 2026). The doctor sets it on the booked
-- day with the Google Meet link; update-call-status saves both here and puts "your
-- consultation is at ..." in the patient's inbox. The app shows the time, reminds the
-- patient on the phone 10 minutes before and opens "Join" from then. This replaced ringing
-- the patient's app, which reached them only while BloodLyn was open. Null: no time yet.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS consult_at timestamptz;

-- Only the server sets it: a patient's own update keeps what was there.
CREATE OR REPLACE FUNCTION public.protect_consult_at() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_setting('role', true) <> 'service_role' THEN
    IF TG_OP = 'INSERT' THEN NEW.consult_at := NULL; ELSE NEW.consult_at := OLD.consult_at; END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS protect_consult_at ON public.orders;
CREATE TRIGGER protect_consult_at
  BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.protect_consult_at();

-- "Your consultation is at 4:30 PM" in the patient's inbox (kind consult_time).
ALTER TABLE public.patient_notifications DROP CONSTRAINT IF EXISTS patient_notifications_kind_check;
ALTER TABLE public.patient_notifications ADD CONSTRAINT patient_notifications_kind_check
  CHECK (kind IN ('status', 'no_collector_yet', 'lab_request', 'consult_time'));
