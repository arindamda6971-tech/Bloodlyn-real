import { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef, ReactNode } from "react";
import { subscribeUserLive } from "@/lib/userLive";
import { useAuth } from "@/hooks/useAuth";
import { LocalNotifications } from '@capacitor/local-notifications';
import { onTheWayNotification, orderStatusNotification, runningLateNotification, shouldNotifyStatus } from "@/lib/order-notifications";
import { Capacitor } from '@capacitor/core';
import { ANNOUNCEMENTS_CACHE_MS, fetchAnnouncements, recordAnnouncements } from "@/lib/app-announcements";

export interface Notification {
  id: string;
  title: string;
  message: string;
  /** "announcement": published by the BloodLyn team in Admin. */
  type: "order" | "report" | "promo" | "system" | "announcement";
  read: boolean;
  created_at: string;
  data?: Record<string, unknown>;
}

interface NotificationContextType {
  notifications: Notification[];
  unreadCount: number;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  addNotification: (notification: Omit<Notification, "id" | "read" | "created_at">) => void;
  clearNotifications: () => void;
  smartAlertsEnabled: boolean;
  setSmartAlertsEnabled: (enabled: boolean) => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  // Use sessionStorage for sensitive health notifications - clears when browser tab closes
  const [notifications, setNotifications] = useState<Notification[]>(() => {
    const stored = sessionStorage.getItem("bloodlyn-notifications");
    return stored ? JSON.parse(stored) : [];
  });

  // One account's notifications (order numbers, report alerts) never carry over to the
  // next person who signs in on this phone.
  const userId = user?.id ?? null;
  const previousUserId = useRef<string | null>(userId);
  useEffect(() => {
    if (previousUserId.current && previousUserId.current !== userId) setNotifications([]);
    previousUserId.current = userId;
  }, [userId]);

  const [smartAlertsEnabled, setSmartAlertsEnabled] = useState<boolean>(false);

  useEffect(() => {
    localStorage.setItem("bloodlyn-smart-alerts", JSON.stringify(false));
  }, [smartAlertsEnabled]);

  // Auto-expire old notifications (7 days) and save to sessionStorage
  useEffect(() => {
    const MAX_NOTIFICATION_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days
    const now = Date.now();
    const filtered = notifications.filter(n => {
      const age = now - new Date(n.created_at).getTime();
      return age < MAX_NOTIFICATION_AGE;
    });
    
    // Only update if there are expired notifications to remove
    if (filtered.length !== notifications.length) {
      setNotifications(filtered);
    }
    
    sessionStorage.setItem("bloodlyn-notifications", JSON.stringify(filtered));
  }, [notifications]);

  // Listen for new orders in real-time
  useEffect(() => {
    if (!user) return;

    const unsubscribe = subscribeUserLive("orders", user.id, (payload) => {
      if (payload.eventType === "INSERT") {
        const order = payload.new as { order_number: string; status: string };
        shouldNotifyStatus((payload.new as { id: string }).id, order.status);
        addNotification({
          title: "Booking placed 🩸",
          message: "We've sent your booking to the lab. We'll tell you as soon as they accept it.",
          type: "order",
          data: { orderId: (payload.new as { id: string }).id, orderNumber: order.order_number },
        });
      } else if (payload.eventType === "UPDATE") {
        // Realtime sends only the new row (no previous status), so notify once
        // per order per status — other edits to the row don't repeat it.
        const order = payload.new as { id: string; order_number: string; status: string; late_until?: string | null; on_the_way_at?: string | null; delivery_partner_name?: string | null; lab_name?: string | null; is_escalated?: boolean | null };
        const onTheWay = onTheWayNotification(order);
        if (onTheWay && shouldNotifyStatus(order.id, "on_the_way")) {
          addNotification({ ...onTheWay, type: "order", data: { orderId: order.id, orderNumber: order.order_number } });
        }
        const late = runningLateNotification(order);
        if (late && shouldNotifyStatus(order.id, `late:${order.late_until}`)) {
          addNotification({ ...late, type: "order", data: { orderId: order.id, orderNumber: order.order_number } });
        }
        const content = orderStatusNotification(order);
        if (!content || !shouldNotifyStatus(order.id, order.status)) return;
        addNotification({
          ...content,
          type: "order",
          data: { orderId: order.id, orderNumber: order.order_number },
        });
      }
    });

    return unsubscribe;
  }, [user]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const markAsRead = useCallback((id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  }, []);

  const markAllAsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const playChime = useCallback((type: Notification["type"]) => {
    if (type !== "order" && type !== "report") return;
    try {
      const AudioCtx =
        (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const tones = type === "order" ? [880, 1320] : [660, 990];
      tones.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, now + i * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.22, now + i * 0.18 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.18);
        osc.stop(now + i * 0.18 + 0.3);
      });
      setTimeout(() => ctx.close().catch(() => {}), 800);
    } catch { /* silently ignore — autoplay may be blocked until first gesture */ }
  }, []);

  // Request permission on mount for native devices
  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      LocalNotifications.requestPermissions();
    }
  }, []);

  const addNotification = useCallback(async (notification: Omit<Notification, "id" | "read" | "created_at">) => {
    // Announcements come from the BloodLyn team and always go through.
    if (!smartAlertsEnabled && notification.type !== "order" && notification.type !== "announcement") {
      return;
    }

    const id = crypto.randomUUID();
    const newNotification: Notification = {
      ...notification,
      id: id,
      read: false,
      created_at: new Date().toISOString(),
    };
    setNotifications((prev) => [newNotification, ...prev].slice(0, 50));
    playChime(notification.type);

    // Trigger native notification if on device
    if (Capacitor.isNativePlatform()) {
      try {
        const hasPerms = await LocalNotifications.checkPermissions();
        if (hasPerms.display === 'granted') {
          await LocalNotifications.schedule({
            notifications: [
              {
                title: notification.title,
                body: notification.message,
                largeBody: notification.message,
                summaryText: 'BloodLyn',
                id: Math.floor(Math.random() * 1000000),
                schedule: { at: new Date(Date.now() + 1000) },
                sound: 'beep.wav',
                smallIcon: 'ic_stat_bloodlyn',
                largeIcon: 'splash_icon',
                iconColor: '#0474DC',
                attachments: [],
                actionTypeId: '',
                extra: notification.data
              }
            ]
          });
        }
      } catch (err) {
        console.error("Failed to show native notification:", err);
      }
    }
  }, [smartAlertsEnabled, playChime]);

  const clearNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  // Announcements the team publishes in Admin arrive once each, as a notification here and
  // on the phone. Checked on opening, every 5 minutes, and on coming back to the app; the
  // device keeps Admin's answer for 5 minutes, so this costs at most one call per 5 minutes.
  useEffect(() => {
    if (!user?.id) return;
    let stopped = false;
    const check = async () => {
      const list = await fetchAnnouncements("user_app").catch(() => []);
      if (stopped) return;
      for (const a of recordAnnouncements(list).fresh) {
        void addNotification({ title: a.title, message: a.message, type: "announcement", data: { announcementId: a.id } });
      }
    };
    void check();
    const timer = setInterval(() => void check(), ANNOUNCEMENTS_CACHE_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user?.id, addNotification]);

  const value = useMemo(
    () => ({
      notifications,
      unreadCount,
      markAsRead,
      markAllAsRead,
      addNotification,
      clearNotifications,
      smartAlertsEnabled,
      setSmartAlertsEnabled,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notifications, unreadCount, smartAlertsEnabled]
  );

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (context === undefined) {
    throw new Error("useNotifications must be used within a NotificationProvider");
  }
  return context;
}
