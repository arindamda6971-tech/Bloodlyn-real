/**
 * One reminder on the phone 10 minutes before a doctor consultation: "Your consultation
 * starts in 10 minutes", or in an online session, where the time is a likely one and the
 * patient joins when the doctor calls, "Your turn is in about 10 minutes". It is scheduled
 * on the phone itself, so it shows even when BloodLyn is closed, as long as the app has seen
 * the time once (ConsultReminders loads it when the app opens and follows live booking
 * changes). A new time replaces it; a cancelled, finished or ended consultation takes it
 * away. A tap opens the booking.
 */
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { consultInfo, consultStatus } from "@/lib/doctor-orders";
import { callEnded } from "@/lib/meet";
import { consultAtOf, consultTokenOf, istTimeLabel, reminderAt } from "@/lib/consult-time";
import { doctorWithTitle } from "../../supabase/functions/_shared/patient-alert-words";

export const CONSULT_REMINDER_KIND = "consult_reminder";

export interface ConsultReminderOrder {
  id: string;
  status?: string | null;
  test_name?: string | null;
  order_number?: string | null;
  scheduled_date?: string | null;
  consult_at?: string | null;
  consult_token?: number | null;
  call_status?: string | null;
}

/**
 * The same order always gets the same notification id, so scheduling again replaces it.
 * Kept apart from the collection reminder's ids (1,000,000,000 and up) and under 2^31.
 */
export function consultReminderId(orderId: string): number {
  let h = 0;
  for (let i = 0; i < orderId.length; i++) h = (h * 31 + orderId.charCodeAt(i)) | 0;
  return 2_000_000_000 + (Math.abs(h) % 100_000_000);
}

/** When to remind (ms), or null when no reminder should be on the phone. */
export function consultReminderAt(order: ConsultReminderOrder, now = Date.now()): number | null {
  if (!consultInfo(order)) return null;
  if (consultStatus(order.status, order.scheduled_date, new Date(now)) !== "upcoming") return null;
  if (callEnded(order)) return null;
  const at = consultAtOf(order);
  if (at === null) return null;
  const remind = reminderAt(at);
  return remind > now ? remind : null;
}

/** What the reminder says. */
export function consultReminderWords(order: ConsultReminderOrder): { title: string; body: string } {
  const name = consultInfo(order)?.doctorName;
  const token = consultTokenOf(order);
  if (token) {
    return {
      title: "Your turn is in about 10 minutes",
      body: `Token ${token} with ${name ? doctorWithTitle(name) : "your doctor"}. Open BloodLyn and keep it open.`,
    };
  }
  const at = consultAtOf(order);
  return {
    title: "Your consultation starts in 10 minutes",
    body: `${name ? doctorWithTitle(name) : "Your doctor"}${at === null ? "" : ` at ${istTimeLabel(at)}`} on Google Meet. Tap to open your booking and join.`,
  };
}

// What this phone was last told for each order, so repeated updates don't schedule again.
const last = new Map<string, number | null>();

export async function syncConsultReminder(order: ConsultReminderOrder | null | undefined): Promise<void> {
  if (!order?.id || !Capacitor.isNativePlatform()) return;
  const at = consultReminderAt(order);
  if (last.has(order.id) && last.get(order.id) === at) return;
  last.set(order.id, at);
  const id = consultReminderId(order.id);
  try {
    if (at === null) {
      await LocalNotifications.cancel({ notifications: [{ id }] });
      return;
    }
    // Never asks for permission here: only reminds when notifications are already allowed.
    if ((await LocalNotifications.checkPermissions()).display !== "granted") return;
    await LocalNotifications.schedule({
      notifications: [
        {
          id,
          ...consultReminderWords(order),
          schedule: { at: new Date(at), allowWhileIdle: true },
          smallIcon: "ic_stat_bloodlyn",
          iconColor: "#0474DC",
          // NotificationTapHandler opens the booking (its appointment page) from orderId.
          extra: { kind: CONSULT_REMINDER_KIND, orderId: order.id, doctor: true },
        },
      ],
    });
  } catch {
    last.delete(order.id); // try again next time
  }
}
