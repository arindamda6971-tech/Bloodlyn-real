/**
 * The patient's alert inbox on the server (public.patient_notifications), written by the
 * database whenever an order really changes and by the booking watchdog. Alerts used to
 * exist only while the app was open; now an update that happened while the phone was
 * locked or the app closed is waiting in the bell when the patient comes back.
 */
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { ON_THE_WAY_FRESH_MS, consultTimeNotification, consultTurnNotification, type OrderNotificationContent } from "@/lib/order-notifications";
import { consultInfo, inboxWords } from "../../supabase/functions/_shared/patient-alert-words";

export interface InboxRow {
  id: string;
  order_id: string | null;
  kind: "status" | "no_collector_yet" | "lab_request" | "consult_time" | string;
  status: string | null;
  data: Record<string, unknown> | null;
  dedupe_key: string;
  read_at: string | null;
  created_at: string;
  /** When Firebase delivered it to a phone (inbox-push). */
  pushed_at?: string | null;
}

/** How far back the bell looks. */
export const INBOX_DAYS = 7;
// Every column, so the bell still reads its alerts on a database without pushed_at yet.
const COLUMNS = "*";
const text = (v: unknown) => (typeof v === "string" ? v : null);

/**
 * The patient's alerts from the last week, newest first. Throws when it can't read them
 * (no live session, offline, table missing), so the caller keeps what it shows instead
 * of replacing it with an empty list: an expired session reads as "no rows".
 */
export async function fetchInbox(userId: string): Promise<InboxRow[]> {
  const { data: auth } = await supabase.auth.getSession();
  if (!auth.session || auth.session.user.id !== userId) throw new Error("No live session for this patient");
  const since = new Date(Date.now() - INBOX_DAYS * 24 * 3600_000).toISOString();
  const { data, error } = await (supabase as any)
    .from("patient_notifications")
    .select(COLUMNS)
    .eq("user_id", userId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message || "Couldn't read alerts");
  return (data ?? []) as InboxRow[];
}

/** The words for an inbox alert, or null when the app has nothing to say about it. */
export function inboxNotification(row: InboxRow): OrderNotificationContent | null {
  if (row.kind === "consult_time") {
    const d = row.data ?? {};
    const consult = { test_name: text(d.test_name), order_number: text(d.order_number), consult_at: text(d.consult_at) };
    return row.status === "your_turn" ? consultTurnNotification(consult) : consultTimeNotification(consult);
  }
  return inboxWords(row);
}

/** The alert is about a doctor booking: it opens the appointment page. */
export const inboxIsDoctor = (row: Pick<InboxRow, "data">): boolean =>
  consultInfo({ test_name: text(row.data?.test_name), order_number: text(row.data?.order_number) }) !== null;

/**
 * The key the app uses to alert once on this phone, shared with the live order updates:
 * the status, plus the visit time when the server sends it again for a moved visit (a
 * collector assigned for the new time).
 */
export function inboxAlertKey(row: InboxRow): { orderId: string; key: string } {
  const orderId = row.order_id ?? row.id;
  if (row.kind !== "status" || !row.status) return { orderId, key: `inbox:${row.id}` };
  // Kept per visit, not per order: "<visit>:on_the_way:<date>:<time>" (onTheWayKey).
  const onTheWay = row.status === "on_the_way" ? row.dedupe_key?.indexOf(":on_the_way:") ?? -1 : -1;
  if (onTheWay > 0) return { orderId: row.dedupe_key.slice(0, onTheWay), key: row.dedupe_key.slice(onTheWay + 1) };
  const prefix = `${orderId}:${row.status}:`;
  return { orderId, key: row.dedupe_key?.startsWith(prefix) ? row.dedupe_key.slice(orderId.length + 1) : row.status };
}

/** The doctor has moved on by then (the phone alert's time limit too: _shared/consult-push.ts). */
const YOUR_TURN_FRESH_MS = 15 * 60_000;
const freshFor = (status: string | null) =>
  status === "on_the_way" ? ON_THE_WAY_FRESH_MS : status === "your_turn" ? YOUR_TURN_FRESH_MS : 24 * 3600_000;

/** Whether an alert is still new enough to ring; an older one just waits in the bell. */
export const inboxAlertIsFresh = (row: Pick<InboxRow, "status" | "created_at">, now = Date.now()) =>
  now - Date.parse(row.created_at) < freshFor(row.status);

/** Marks alerts read on the server too, so it holds on another phone or after reinstalling. */
export async function markInboxRead(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    await (supabase as any).from("patient_notifications").update({ read_at: new Date().toISOString() }).in("id", ids).is("read_at", null);
  } catch {
    // Read on this phone already; the server catches up next time.
  }
}

/**
 * Calls `onNew` when the server adds an alert for this patient. Its own channel, so a
 * problem here never stops the order updates on the shared one (lib/userLive).
 */
export function subscribeInbox(userId: string, onNew: () => void): () => void {
  let channel: RealtimeChannel | null = null;
  try {
    channel = supabase
      .channel(`patient-inbox-${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "patient_notifications", filter: `user_id=eq.${userId}` }, () => onNew())
      .subscribe();
  } catch {
    channel = null;
  }
  return () => {
    if (channel) void supabase.removeChannel(channel);
  };
}

/** Alerts the patient cleared stay cleared: those up to this moment are hidden. */
const clearedKey = (userId: string) => `bloodlyn-inbox-cleared-${userId}`;
export function inboxClearedAt(userId: string): number {
  return Number(localStorage.getItem(clearedKey(userId)) ?? 0) || 0;
}
export function rememberInboxCleared(userId: string, at = Date.now()): void {
  try {
    localStorage.setItem(clearedKey(userId), String(at));
  } catch {
    // Storage unavailable: cleared for this visit only.
  }
}

/**
 * Alerts the patient removed one by one stay removed on this phone: their keys
 * (dedupe_key), each with when. Forgotten once the bell no longer looks back that far.
 */
const removedKey = (userId: string) => `bloodlyn-inbox-removed-${userId}`;
export function inboxRemoved(userId: string): Record<string, number> {
  try {
    const saved = JSON.parse(localStorage.getItem(removedKey(userId)) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? (saved as Record<string, number>) : {};
  } catch {
    return {};
  }
}
function saveInboxRemoved(userId: string, removed: Record<string, number>): void {
  try {
    localStorage.setItem(removedKey(userId), JSON.stringify(removed));
  } catch {
    // Storage unavailable: removed for this visit only.
  }
}
export function rememberInboxRemoved(userId: string, key: string, at = Date.now()): void {
  const oldest = at - (INBOX_DAYS + 1) * 24 * 3600_000;
  const kept = Object.entries(inboxRemoved(userId)).filter(([, when]) => when > oldest);
  saveInboxRemoved(userId, { ...Object.fromEntries(kept), [key]: at });
}
/** Undo: the alert may show again. */
export function forgetInboxRemoved(userId: string, key: string): void {
  const { [key]: _back, ...rest } = inboxRemoved(userId);
  saveInboxRemoved(userId, rest);
}
