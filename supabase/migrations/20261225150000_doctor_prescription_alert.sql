-- "Your prescription is ready" (the owner, 25 Dec 2026: a doctor booking's alerts speak of the
-- doctor). A prescription sent after the consultation was finished gave the patient no alert
-- at all, and one that finished it only said "Consultation completed". Once per booking; the
-- words are in supabase/functions/_shared/patient-alert-words.ts.
--
-- Push the functions first: inbox-push must know 'prescription_ready' before this is applied.
--
-- Same function as 20261224090000_on_the_way_and_late_report.sql plus v_prescription and its
-- block; the trigger (AFTER UPDATE ON orders) is unchanged.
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
    VALUES (NEW.user_id, NEW.id, 'status', v_status, v_payload,
      NEW.id::text || ':' || v_status || CASE WHEN v_status = 'partner_assigned' AND OLD.partner_assigned_at IS NOT NULL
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
