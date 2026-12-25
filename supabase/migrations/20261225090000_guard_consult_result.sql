-- A doctor's prescription is written by the server only (update-order-report). Patients could
-- change orders.prescription on their own open booking, so a prescription shown as the
-- doctor's might not have been. And once the doctor has ended a call it stays ended: an app
-- joining late can't make the booking look open again. As with consult_at and
-- consult_token, a patient's own update keeps what was there instead of failing.
CREATE OR REPLACE FUNCTION public.protect_consult_result() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.prescription := NULL;
    ELSE
      NEW.prescription := OLD.prescription;
      IF lower(COALESCE(OLD.call_status, '')) IN ('ended', 'completed', 'cancelled') THEN
        NEW.call_status := OLD.call_status;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS protect_consult_result ON public.orders;
CREATE TRIGGER protect_consult_result
  BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.protect_consult_result();
