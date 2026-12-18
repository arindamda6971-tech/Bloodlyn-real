/**
 * A doctor consultation's time on the patient's screens (the owner, 16 Dec 2026). The doctor
 * sets the time with the Google Meet link; the booking shows it, the phone reminds the
 * patient 10 minutes before (lib/consult-reminder) and "Join" opens then. The rules are
 * shared with the servers and the doctor's portal in supabase/functions/_shared/consultTime.ts.
 */
import { meetLinkOf } from "@/lib/meet";
import { istDay, istTimeLabel, joinOpensAt, reminderAt } from "../../supabase/functions/_shared/consultTime";

export { istTimeLabel, joinOpensAt, reminderAt };

interface TimedOrder {
  consult_at?: string | null;
  meet_link?: string | null;
  call_status?: string | null;
}

/** The time the doctor set (ms), or null before they set one. */
export function consultAtOf(order: TimedOrder | null | undefined): number | null {
  const at = order?.consult_at ? Date.parse(order.consult_at) : NaN;
  return Number.isFinite(at) ? at : null;
}

/** The token of an online session booking (since 17 Dec 2026), or null. */
export function consultTokenOf(order: unknown): number | null {
  const token = (order as { consult_token?: unknown } | null | undefined)?.consult_token;
  return Number.isInteger(token) && (token as number) > 0 ? (token as number) : null;
}

/** "Today, 4:30 PM", "Tomorrow, 10:00 AM" or "Wed, 18 Dec, 6:15 PM", in India time. */
export function consultWhen(at: number, now = Date.now()): string {
  const day = istDay(at);
  const dayText =
    day === istDay(now)
      ? "Today"
      : day === istDay(now + 86_400_000)
        ? "Tomorrow"
        : new Date(at).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  return `${dayText}, ${istTimeLabel(at)}`;
}

/**
 * The Meet link the patient can join with now, or null. With a time set, "Join" opens 10
 * minutes before it; a link sent without a time (a doctor on an older portal) can be
 * joined at once, as before.
 */
export function joinableLink(order: TimedOrder | null | undefined, now = Date.now()): string | null {
  const link = meetLinkOf(order);
  if (!link) return null;
  const at = consultAtOf(order);
  return at === null || now >= joinOpensAt(at) ? link : null;
}
