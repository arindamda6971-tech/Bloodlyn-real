-- Online sessions with tokens (the owner, 17 Dec 2026). A patient books one of the doctor's
-- online sessions ("8:00 AM - 10:00 AM", kept in orders.scheduled_time_slot) and the Partner
-- side gives the booking the session's next token. create-order saves it here, with the
-- likely time in orders.consult_at; the doctor calls patients in token order, and calling
-- one sets consult_at to that moment with the Meet link (update-call-status), as before.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS consult_token integer;

-- Only the server sets it: a patient's own update keeps what was there.
CREATE OR REPLACE FUNCTION public.protect_consult_token() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' THEN
    IF TG_OP = 'INSERT' THEN NEW.consult_token := NULL; ELSE NEW.consult_token := OLD.consult_token; END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS protect_consult_token ON public.orders;
CREATE TRIGGER protect_consult_token
  BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.protect_consult_token();
