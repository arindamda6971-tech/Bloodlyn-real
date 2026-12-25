import type { ComponentType } from "react";
import {
  Bell,
  CheckCircle2,
  Clock,
  FileText,
  FlaskConical,
  Gift,
  Megaphone,
  ShoppingBag,
  Stethoscope,
  Truck,
  XCircle,
} from "lucide-react";
import { differenceInCalendarDays, format, isToday, isYesterday } from "date-fns";
import type { Notification } from "@/contexts/NotificationContext";

/** How the Notifications page shows each alert: its icon and colour, filters, groups and time. */
export type Tone = "blue" | "green" | "amber" | "red" | "violet" | "slate";

export const TONE: Record<Tone, string> = {
  blue: "bg-blue-50 text-blue-600 ring-blue-100",
  green: "bg-emerald-50 text-emerald-600 ring-emerald-100",
  amber: "bg-amber-50 text-amber-600 ring-amber-100",
  red: "bg-rose-50 text-rose-600 ring-rose-100",
  violet: "bg-violet-50 text-violet-600 ring-violet-100",
  slate: "bg-slate-100 text-slate-600 ring-slate-200",
};

/** The icon and colour for an alert, from what it says: good news green, problems red, waits amber. */
export function notificationLook(n: Pick<Notification, "type" | "title">): { tone: Tone; Icon: ComponentType<{ className?: string }> } {
  const t = n.title.toLowerCase();
  if (n.type === "promo") return { tone: "violet", Icon: Gift };
  if (n.type === "announcement") return { tone: "violet", Icon: Megaphone };
  if (/cancel|sorry|couldn't/.test(t)) return { tone: "red", Icon: XCircle };
  if (/\breport|prescription/.test(t) || n.type === "report") return { tone: "green", Icon: FileText };
  if (/\blate\b|no sample collector|move your visit|asks to move/.test(t)) return { tone: "amber", Icon: Clock };
  if (/consultation|doctor|your turn|you're next/.test(t)) return { tone: "blue", Icon: Stethoscope };
  if (/on the way|collector assigned|collector has changed|collection scheduled/.test(t)) return { tone: "blue", Icon: Truck };
  if (/collected|testing/.test(t)) return { tone: "blue", Icon: FlaskConical };
  if (/accepted|completed|confirmed|stays as booked/.test(t)) return { tone: "green", Icon: CheckCircle2 };
  if (n.type === "system") return { tone: "slate", Icon: Bell };
  return { tone: "blue", Icon: ShoppingBag };
}

export type Filter = "all" | "unread" | "bookings" | "reports" | "news";

export const inFilter = (n: Notification, f: Filter) => {
  if (f === "unread") return !n.read;
  if (f === "bookings") return n.type === "order";
  if (f === "reports") return n.type === "report" || /report/i.test(n.title);
  if (f === "news") return n.type === "announcement" || n.type === "promo" || n.type === "system";
  return true;
};

export const groupOf = (iso: string, now = new Date()) => {
  const d = new Date(iso);
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  if (differenceInCalendarDays(now, d) < 7) return "This week";
  return "Earlier";
};

/** The clock time today and yesterday (the group already says which day), "Mon" this week, then "12 Dec". */
export const notificationTime = (iso: string, now = new Date()) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (isToday(d) || isYesterday(d)) return format(d, "h:mm a");
  if (differenceInCalendarDays(now, d) < 7) return format(d, "EEE");
  return format(d, "d MMM");
};


/** The title without a trailing emoji: the coloured icon already says it, and the emoji wrapped onto a line of its own. */
export const notificationTitle = (title: string) => title.replace(/(\s*\p{Extended_Pictographic}️?)+\s*$/u, "").trim() || title;
