import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { useAuth } from "@/hooks/useAuth";
import { subscribeUserLive } from "@/lib/userLive";
import { COLLECTION_CHECK_KIND, syncCollectionCheckReminder, type ReminderOrder } from "@/lib/collection-check-reminder";

/**
 * Keeps the "Was your sample collected?" reminder on the phone in step with the patient's
 * bookings as they change (lab accepts, sample collected, cancelled), using the live order
 * updates the app already receives, and opens the order when the reminder is tapped.
 */
export default function CollectionCheckReminders() {
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!user) return;
    return subscribeUserLive("orders", user.id, (payload) => {
      if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
        void syncCollectionCheckReminder(payload.new as ReminderOrder);
      }
    });
  }, [user]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const handle = LocalNotifications.addListener("localNotificationActionPerformed", (action) => {
      const extra = action.notification?.extra as { kind?: string; route?: string } | undefined;
      if (extra?.kind === COLLECTION_CHECK_KIND && extra.route?.startsWith("/tracking/")) navigate(extra.route);
    });
    return () => {
      void handle.then((h) => h.remove());
    };
  }, [navigate]);

  return null;
}
