import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { useNotifications } from "@/contexts/NotificationContext";
import { COLLECTION_CHECK_KIND } from "@/lib/collection-check-reminder";

/** Where a tapped phone alert should open, or null to just open the app. */
export function tappedNotificationRoute(extra: Record<string, unknown> | null | undefined): string | null {
  if (!extra || extra.kind === COLLECTION_CHECK_KIND) return null; // CollectionCheckReminders opens those
  // "3 updates on your bookings" opens the list.
  if (extra.openList === true) return "/notifications";
  const orderId = typeof extra.orderId === "string" ? extra.orderId : "";
  // Tracking forwards a doctor booking that isn't marked as one to its appointment page.
  if (/^[0-9a-f-]{36}$/i.test(orderId)) return extra.doctor === true ? `/appointment/${orderId}` : `/tracking/${orderId}`;
  if (typeof extra.announcementId === "string") return "/notifications";
  return null;
}

/**
 * Tapping a BloodLyn alert on the phone opens what it is about (the booking, or the
 * notifications list for a team announcement) and marks it read in the bell. Before this
 * a tap only opened the app on whatever screen it was last on.
 */
export default function NotificationTapHandler() {
  const navigate = useNavigate();
  const { markAsRead } = useNotifications();

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const handle = LocalNotifications.addListener("localNotificationActionPerformed", (action) => {
      const extra = action.notification?.extra as Record<string, unknown> | undefined;
      const route = tappedNotificationRoute(extra);
      if (!route) return;
      if (typeof extra?.notificationId === "string") markAsRead(extra.notificationId);
      navigate(route);
    });
    return () => {
      void handle.then((h) => h.remove());
    };
  }, [navigate, markAsRead]);

  return null;
}
