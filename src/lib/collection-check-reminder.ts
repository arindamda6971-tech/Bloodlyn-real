/**
 * One reminder on the phone, 30 minutes after the booked slot ends (when "No one came"
 * opens): "Was your sample collected?". It is scheduled on the phone itself, so it shows
 * even when BloodLyn is closed and costs no server calls. It is set whenever the app sees
 * an accepted booking (the tracking screen, a live order update) and taken away once the
 * sample is collected or the booking is cancelled or reported. A tap opens the order,
 * where the Yes / No question is.
 */
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { missedVisitReportOpensAt } from "@/lib/lab-slots";

export const COLLECTION_CHECK_KIND = "collection_check";

/** Accepted by the lab (with or without a collection partner), sample not collected yet. */
const WAITING_FOR_COLLECTION = new Set(["accepted", "assigned", "partner_assigned", "phlebotomist_assigned", "out_for_collection", "processing", "collection_pending"]);

export interface ReminderOrder {
  id: string;
  status?: string | null;
  is_escalated?: boolean | null;
  scheduled_date?: string | null;
  scheduled_time_slot?: string | null;
  created_at?: string | null;
  service_type?: string | null;
  /** The lab said its collector is running late: remind after this instead. */
  late_until?: string | null;
}

/** The same order always gets the same notification id, so scheduling again replaces it. */
export function reminderId(orderId: string): number {
  let h = 0;
  for (let i = 0; i < orderId.length; i++) h = (h * 31 + orderId.charCodeAt(i)) | 0;
  return 1_000_000_000 + (Math.abs(h) % 1_000_000_000);
}

/** When to remind (ms), or null when no reminder should be on the phone. */
export function collectionCheckAt(order: ReminderOrder, now = Date.now()): number | null {
  if (order.is_escalated) return null;
  if (!WAITING_FOR_COLLECTION.has(String(order.status ?? "").toLowerCase())) return null;
  const at = missedVisitReportOpensAt(order.scheduled_date, order.scheduled_time_slot, order.created_at, order.late_until);
  return at !== null && at > now ? at : null;
}

// What this phone was last told for each order, so re-renders don't schedule again.
const last = new Map<string, number | null>();

export async function syncCollectionCheckReminder(order: ReminderOrder | null | undefined): Promise<void> {
  if (!order?.id || !Capacitor.isNativePlatform()) return;
  const at = collectionCheckAt(order);
  if (last.has(order.id) && last.get(order.id) === at) return;
  last.set(order.id, at);
  const id = reminderId(order.id);
  try {
    if (at === null) {
      await LocalNotifications.cancel({ notifications: [{ id }] });
      return;
    }
    // Never asks for permission here: only reminds when notifications are already allowed.
    if ((await LocalNotifications.checkPermissions()).display !== "granted") return;
    const vitals = order.service_type === "vitals";
    await LocalNotifications.schedule({
      notifications: [
        {
          id,
          title: vitals ? "Was your BP or ECG check done?" : "Was your sample collected?",
          body: "Your booked slot has ended. Tap to answer Yes, or report it if no one came.",
          schedule: { at: new Date(at), allowWhileIdle: true },
          smallIcon: "ic_stat_bloodlyn",
          iconColor: "#0474DC",
          extra: { kind: COLLECTION_CHECK_KIND, route: `/tracking/${order.id}` },
        },
      ],
    });
  } catch {
    last.delete(order.id); // try again next time
  }
}
