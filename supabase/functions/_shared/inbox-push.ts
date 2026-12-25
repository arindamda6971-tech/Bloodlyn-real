/**
 * A booking update reaches the patient's phone even with BloodLyn closed: each alert the
 * record_order_events trigger (and the lab-visit functions) put in patient_notifications
 * is also sent through Firebase, with the same words as the app's bell
 * (patient-alert-words.ts). The database calls inbox-push once per new row; pushed_at
 * records that a phone took it, so the app doesn't show it a second time when it opens.
 */
import { consultInfo, inboxWords, PHONE_INBOX_KINDS } from "./patient-alert-words.ts";
import type { PhonePush } from "./consult-push.ts";

/** Older than this, the update is old news by the time it would arrive. */
export const INBOX_PUSH_MAX_AGE_MS = 60 * 60_000;
/** How long Firebase may hold it for a phone that's off or offline. */
export const INBOX_PUSH_TTL_SECONDS = 24 * 3600;
/** "On the way" is wrong once the collector has come and gone, and "today" the day after. */
export const SOON_TTL_SECONDS = 2 * 3600;
const SOON = ["on_the_way", "booked"];

export interface InboxPushRow {
  id: string;
  user_id: string | null;
  order_id: string | null;
  kind: string;
  status: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
  pushed_at?: string | null;
}

const text = (v: unknown) => (typeof v === "string" ? v : null);

/** The phone alert for an inbox row, or null when it isn't one to send. */
export function inboxPhonePush(row: InboxPushRow, now = Date.now()): PhonePush | null {
  if (!PHONE_INBOX_KINDS.includes(row.kind) || !row.order_id || !row.user_id) return null;
  const created = Date.parse(row.created_at);
  if (!Number.isFinite(created) || now - created > INBOX_PUSH_MAX_AGE_MS) return null;
  const words = inboxWords(row, now);
  if (!words) return null;
  const d = row.data ?? {};
  const doctor = consultInfo({ test_name: text(d.test_name), order_number: text(d.order_number) }) !== null;
  return {
    kind: `inbox_${row.kind}`,
    // Its own notification: sharing one per booking made Android update the first quietly.
    tag: `inbox-${row.id}`,
    title: words.title,
    body: words.message,
    route: doctor ? `/appointment/${row.order_id}` : `/tracking/${row.order_id}`,
    orderId: row.order_id,
    ttlSeconds: SOON.includes(row.status ?? "") ? SOON_TTL_SECONDS : INBOX_PUSH_TTL_SECONDS,
  };
}

// deno-lint-ignore no-explicit-any
type Db = any;

/** Sends the alert for one inbox row to the patient's phones, once. */
export async function pushInboxAlert(
  db: Db,
  id: string,
  send: (userId: string, alert: PhonePush) => Promise<number>,
  now = Date.now(),
): Promise<{ sent: number; skipped?: string }> {
  const { data: row, error } = await db
    .from("patient_notifications")
    .select("id, user_id, order_id, kind, status, data, created_at, pushed_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message ?? "Couldn't read the alert");
  if (!row) return { sent: 0, skipped: "missing" };
  if (row.pushed_at) return { sent: 0, skipped: "already_sent" };
  const alert = inboxPhonePush(row as InboxPushRow, now);
  if (!alert) return { sent: 0, skipped: "not_for_phone" };
  const sent = await send(row.user_id, alert);
  if (sent > 0) {
    const { error: markError } = await db
      .from("patient_notifications")
      .update({ pushed_at: new Date(now).toISOString() })
      .eq("id", id)
      .is("pushed_at", null);
    if (markError) console.error("Couldn't record the phone alert:", markError.message ?? markError);
  }
  return { sent };
}

/** Compares secrets in constant time. */
export function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
