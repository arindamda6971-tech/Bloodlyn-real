-- Doctor bookings: the patient picks the time and can show the doctor their lab reports
-- (the owner, 16 Dec 2026).
--
-- A picked time is saved in orders.consult_at by create-order when the booking is made
-- (only the server may set it: protect_consult_at, 20261216090000), so nothing new is
-- needed for it here.
--
-- The lab orders whose reports the patient chose to show the doctor. create-order fills it
-- with the patient's own orders only, and sends those reports to the doctor's appointment.
-- The booking page lists them, so the patient can see what the doctor was shown.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS shared_report_ids uuid[];

-- Only the server sets it: a patient's own update keeps what was there.
CREATE OR REPLACE FUNCTION public.protect_shared_report_ids() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' THEN
    IF TG_OP = 'INSERT' THEN NEW.shared_report_ids := NULL; ELSE NEW.shared_report_ids := OLD.shared_report_ids; END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS protect_shared_report_ids ON public.orders;
CREATE TRIGGER protect_shared_report_ids
  BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.protect_shared_report_ids();
