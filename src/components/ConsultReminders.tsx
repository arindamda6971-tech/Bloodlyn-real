import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { subscribeUserLive } from "@/lib/userLive";
import { syncConsultReminder, type ConsultReminderOrder } from "@/lib/consult-reminder";

const COLUMNS = "id, status, test_name, order_number, scheduled_date, consult_at, consult_token, call_status";

/**
 * Keeps the "consultation in 10 minutes" reminder on the phone in step with the patient's
 * doctor bookings: the ones with a time still ahead when the app opens, and every live
 * change after that (a time set or changed, a call ended, a cancel). Taps are opened by
 * NotificationTapHandler.
 */
export default function ConsultReminders() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    let gone = false;
    (async () => {
      try {
        // consult_at isn't in the generated types yet.
        const { data, error } = await (supabase.from("orders") as any)
          .select(COLUMNS)
          .eq("user_id", user.id)
          .gte("consult_at", new Date().toISOString());
        if (error || gone) return;
        for (const order of (data ?? []) as ConsultReminderOrder[]) void syncConsultReminder(order);
      } catch {
        // The live updates below still keep it right.
      }
    })();
    const stop = subscribeUserLive("orders", user.id, (payload) => {
      if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
        void syncConsultReminder(payload.new as ConsultReminderOrder);
      }
    });
    return () => {
      gone = true;
      stop();
    };
  }, [user]);

  return null;
}
