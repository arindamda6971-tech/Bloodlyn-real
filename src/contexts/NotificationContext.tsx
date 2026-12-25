import { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef, ReactNode } from "react";
import { subscribeUserLive } from "@/lib/userLive";
import { useAuth } from "@/hooks/useAuth";
import { LocalNotifications } from '@capacitor/local-notifications';
import { showPhoneAlert } from '@/lib/phone-alert';
import { isDoctorOrder } from "@/lib/doctor-orders";
import { onTheWayKey, onTheWayNotification, orderStatusNotification, runningLateNotification, shouldNotifyStatus } from "@/lib/order-notifications";
import { Capacitor } from '@capacitor/core';
import { inboxAlertOnPhone, phoneShowsBookingUpdates } from "@/lib/push-device";
import { ANNOUNCEMENTS_CACHE_MS, fetchAnnouncements, recordAnnouncements } from "@/lib/app-announcements";
import {
  fetchInbox,
  forgetInboxRemoved,
  inboxAlertIsFresh,
  inboxAlertKey,
  inboxClearedAt,
  inboxIsDoctor,
  inboxNotification,
  inboxRemoved,
  markInboxRead,
  rememberInboxCleared,
  rememberInboxRemoved,
  subscribeInbox,
  type InboxRow,
} from "@/lib/patient-inbox";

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
  /** Takes one off the list, for good on this phone. */
  removeNotification: (notification: Notification) => void;
  /** Undo of removeNotification: back in its place, read or unread as it was. */
  restoreNotification: (notification: Notification) => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

const inboxIdOf = (n: Notification | undefined) => (typeof n?.data?.inboxId === "string" ? n.data.inboxId : null);
/** The server's key for this update, on its own copy and on the one that arrived live. */
const inboxKeyOf = (n: Notification) => (typeof n.data?.inboxKey === "string" ? n.data.inboxKey : null);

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
      // A doctor booking has no lab. All its alerts come from the server inbox (syncInbox):
      // a new row here may still be refused by the doctor's side, and has no token yet.
      if (payload.eventType !== "DELETE" && isDoctorOrder(payload.new as { test_name?: string | null; order_number?: string | null })) return;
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
        const order = payload.new as { id: string; order_number: string; status: string; late_until?: string | null; on_the_way_at?: string | null; visit_group_id?: string | null; scheduled_date?: string | null; scheduled_time_slot?: string | null; delivery_partner_name?: string | null; lab_name?: string | null; is_escalated?: boolean | null };
        const onTheWay = onTheWayNotification(order);
        const visit = onTheWayKey(order);
        // In the background, Firebase shows this one too (see below).
        if (onTheWay && !phoneShowsBookingUpdates() && shouldNotifyStatus(visit.orderId, visit.key)) {
          addNotification({
            ...onTheWay,
            type: "order",
            data: { orderId: order.id, orderNumber: order.order_number, inboxKey: `${visit.orderId}:${visit.key}` },
          });
        }
        const late = runningLateNotification(order);
        if (late && shouldNotifyStatus(order.id, `late:${order.late_until}`)) {
          addNotification({ ...late, type: "order", data: { orderId: order.id, orderNumber: order.order_number } });
        }
        const content = orderStatusNotification(order);
        // In the background, Firebase shows booking updates on this phone; the inbox decides on opening.
        if (!content || phoneShowsBookingUpdates() || !shouldNotifyStatus(order.id, order.status)) return;
        addNotification({
          ...content,
          type: "order",
          data: { orderId: order.id, orderNumber: order.order_number, inboxKey: `${order.id}:${order.status}` },
        });
      }
    });

    return unsubscribe;
  }, [user]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;

  const markAsRead = useCallback((id: string) => {
    const inboxId = inboxIdOf(notificationsRef.current.find((n) => n.id === id));
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
    if (inboxId) void markInboxRead([inboxId]);
  }, []);

  const markAllAsRead = useCallback(() => {
    const inboxIds = notificationsRef.current.filter((n) => !n.read).map(inboxIdOf).filter((v): v is string => !!v);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    void markInboxRead(inboxIds);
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

  /** Chime, and an alert on this phone (or on screen in a browser). Adds nothing to the bell. */
  const alertOnDevice = useCallback(async (
    alert: { title: string; message: string; type: Notification["type"]; data?: Record<string, unknown> },
  ) => {
    playChime(alert.type);

    // In a browser the bell's count and the chime are the alert; on the phone it is a real
    // notification. No small pop-up inside the app.
    if (!Capacitor.isNativePlatform()) return;
    try {
      // Which booking to open, and which bell item to mark read, when tapped.
      await showPhoneAlert(alert.title, alert.message, alert.data ?? {});
    } catch (err) {
      console.error("Failed to show native notification:", err);
    }
  }, [playChime]);

  const addNotification = useCallback(async (notification: Omit<Notification, "id" | "read" | "created_at">) => {
    const id = crypto.randomUUID();
    const newNotification: Notification = {
      ...notification,
      id: id,
      read: false,
      created_at: new Date().toISOString(),
    };
    setNotifications((prev) => [newNotification, ...prev].slice(0, 50));
    await alertOnDevice({ ...notification, data: { ...notification.data, notificationId: id } });
  }, [alertOnDevice]);

  const clearNotifications = useCallback(() => {
    const inboxIds = notificationsRef.current.filter((n) => !n.read).map(inboxIdOf).filter((v): v is string => !!v);
    setNotifications([]);
    // The server keeps them; hidden here from now on, and read.
    if (user?.id) rememberInboxCleared(user.id);
    void markInboxRead(inboxIds);
  }, [user?.id]);

  const removeNotification = useCallback((gone: Notification) => {
    const key = inboxKeyOf(gone);
    setNotifications((prev) => prev.filter((n) => n.id !== gone.id && !(key && inboxKeyOf(n) === key)));
    // The server keeps its copy: remembered here, so it doesn't come back with the next read
    // of the inbox (which also marks it read there, together with any others).
    if (user?.id && key) rememberInboxRemoved(user.id, key);
  }, [user?.id]);

  const restoreNotification = useCallback((back: Notification) => {
    const key = inboxKeyOf(back);
    if (user?.id && key) forgetInboxRemoved(user.id, key);
    setNotifications((prev) =>
      prev.some((n) => n.id === back.id || (key && inboxKeyOf(n) === key))
        ? prev
        : [...prev, back].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 50),
    );
  }, [user?.id]);

  // The server inbox: what happened while the app was closed (or the phone locked), and
  // the booking watchdog's messages. Read on opening, on coming back to the app, and when
  // the server adds one. Each alert rings once on this phone: the live order updates above
  // and this share one memory (shouldNotifyStatus), whichever hears of it first.
  const syncInbox = useCallback(async () => {
    const userId = user?.id;
    if (!userId) return;
    let rows: InboxRow[];
    try {
      rows = await fetchInbox(userId);
    } catch {
      return; // Offline, signed out or not set up yet: keep what the bell shows.
    }
    const clearedAt = inboxClearedAt(userId);
    const removed = inboxRemoved(userId);
    const removedUnread: string[] = [];
    const items: Notification[] = [];
    const fresh: Notification[] = [];
    for (const row of rows) {
      if (Date.parse(row.created_at) <= clearedAt) continue;
      if (Object.prototype.hasOwnProperty.call(removed, row.dedupe_key)) {
        if (!row.read_at) removedUnread.push(row.id);
        continue;
      }
      const content = inboxNotification(row);
      if (!content) continue;
      const item: Notification = {
        id: `inbox-${row.id}`,
        title: content.title,
        message: content.message,
        type: "order",
        read: !!row.read_at,
        created_at: row.created_at,
        data: { orderId: row.order_id ?? undefined, orderNumber: row.data?.order_number, doctor: inboxIsDoctor(row), inboxId: row.id, inboxKey: row.dedupe_key },
      };
      items.push(item);
      const { orderId, key } = inboxAlertKey(row);
      const onPhone = inboxAlertOnPhone(row);
      // Firebase showed it already: remember it, don't show it again.
      if (onPhone === "shown") shouldNotifyStatus(orderId, key);
      // Too old to be news (inboxAlertIsFresh): just in the bell, no ring.
      else if (onPhone === "ring" && !row.read_at && shouldNotifyStatus(orderId, key) && inboxAlertIsFresh(row)) fresh.push(item);
    }

    // Read here already (the live copy was tapped): tell the server.
    const readHere = new Set(
      notificationsRef.current.filter((n) => n.read && typeof n.data?.inboxKey === "string").map((n) => n.data!.inboxKey as string),
    );
    const nowRead = items.filter((i) => !i.read && readHere.has(i.data!.inboxKey as string));
    for (const i of nowRead) i.read = true;
    void markInboxRead([...nowRead.map((i) => i.data!.inboxId as string), ...removedUnread]);

    const keys = new Set(items.map((i) => i.data!.inboxKey as string));
    setNotifications((prev) =>
      [...items, ...prev.filter((n) => !n.id.startsWith("inbox-") && !(typeof n.data?.inboxKey === "string" && keys.has(n.data.inboxKey)))]
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, 50),
    );

    if (fresh.length === 1) {
      const [only] = fresh;
      void alertOnDevice({ title: only.title, message: only.message, type: "order", data: { ...only.data, notificationId: only.id } });
    } else if (fresh.length > 1) {
      void alertOnDevice({
        title: `${fresh.length} updates on your bookings`,
        message: fresh.slice(0, 3).map((n) => n.title).join(" · "),
        type: "order",
        data: { openList: true },
      });
    }
  }, [user?.id, alertOnDevice]);

  useEffect(() => {
    if (!user?.id) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void syncInbox(), 600);
    };
    void syncInbox();
    const stop = subscribeInbox(user.id, soon);
    const onVisible = () => {
      if (document.visibilityState === "visible") soon();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user?.id, syncInbox]);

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
      removeNotification,
      restoreNotification,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notifications, unreadCount, clearNotifications, removeNotification, restoreNotification]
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
