import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { pushRoute, registerPushDevice } from "@/lib/push-device";

/**
 * Alerts from the server on the phone (lib/push-device): registers this phone whenever
 * someone signs in, opens the booking an alert is about when it's tapped, and, since
 * Android doesn't show them while the app is open, shows them here instead.
 */
export default function PushAlerts() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const userId = user?.id;

  useEffect(() => {
    if (userId) void registerPushDevice();
  }, [userId]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const tapped = PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
      const route = pushRoute(notification?.data);
      if (route) navigate(route);
    });
    const received = PushNotifications.addListener("pushNotificationReceived", (notification) => {
      // Booking updates: the bell shows them itself while the app is open.
      if (String(notification?.data?.type ?? "").startsWith("inbox_")) return;
      const route = pushRoute(notification?.data);
      toast(notification?.title || "BloodLyn", {
        description: notification?.body,
        ...(route ? { action: { label: "Open", onClick: () => navigate(route) } } : {}),
      });
    });
    return () => {
      void tapped.then((h) => h.remove());
      void received.then((h) => h.remove());
    };
  }, [navigate]);

  return null;
}
