/**
 * Alerts for a doctor's online session on the patient's phone, even with BloodLyn closed
 * and the screen off (the owner, 18 Dec 2026): "It's your turn" when the doctor calls them,
 * and "You're next" and "Your turn is coming" as the queue moves. update-call-status sends
 * them when the doctor's portal forwards a call together with the session's queue.
 *
 * They go through Firebase Cloud Messaging to the phones in push_devices, signed in with
 * push-alerts.ts's Firebase key (FCM_SERVICE_ACCOUNT), which belongs to the lab-call work
 * and is reused here unchanged. Unlike those alerts these are always high priority: a phone
 * asleep with its screen off holds normal ones back for many minutes, and a turn heard
 * late is a turn missed.
 *
 * Lock screens show these, so they never name the doctor, a specialty or the patient.
 * Nothing here uses Deno, so the app's tests run it.
 */
import { errorForLog } from "./log-error.ts";
import { accessToken, type ServiceAccount } from "./push-alerts.ts";

export type ConsultPushKind = "consult_turn" | "consult_next" | "consult_near";

/** The Android channel the app creates for booking updates (src/lib/push-device.ts). */
export const CONSULT_PUSH_CHANNEL = "updates";
/** "Your turn is coming" when this many patients are before them. */
export const QUEUE_NEAR = 3;

/** A phone alert: a doctor's session call here, or a booking update (inbox-push.ts). */
export interface PhonePush {
  kind: string;
  /**
   * Android's id for it on the phone. One per alert: a second alert under the same tag only
   * updates the first one quietly, with no banner or sound, so later updates went unseen.
   */
  tag: string;
  title: string;
  body: string;
  /** Where a tap opens the app. */
  route: string;
  orderId: string;
  /** How long Firebase may hold it for a phone that's offline: an old "You're next" is no use. */
  ttlSeconds: number;
}

export interface ConsultPush extends PhonePush {
  kind: ConsultPushKind;
}

const consultPush = (kind: ConsultPushKind, orderId: string, title: string, body: string, ttlMinutes: number): ConsultPush => ({
  kind,
  orderId,
  title,
  body,
  tag: `consult-${orderId}-${kind}`,
  route: `/appointment/${orderId}`,
  ttlSeconds: ttlMinutes * 60,
});

export const turnPush = (orderId: string) =>
  consultPush("consult_turn", orderId, "It's your turn", "Your doctor is ready for you. Tap to join on Google Meet.", 15);
export const nextPush = (orderId: string) =>
  consultPush("consult_next", orderId, "You're next", "Your doctor will call you soon. Open BloodLyn and keep it open.", 30);
export const nearPush = (orderId: string, ahead: number) =>
  consultPush("consult_near", orderId, "Your turn is coming", `${ahead} patients before you. Open BloodLyn to see your time.`, 45);

const ORDER_ID = /^[0-9a-f-]{36}$/i;

/**
 * Who waiting in the session hears what after a call, from the queue the doctor's side sent
 * ([{ order_id, ahead }]): the next patient, and the one with QUEUE_NEAR before them. Each
 * call moves everyone on by one, so each hears each once.
 */
export function queuePushesDue(queue: unknown, calledOrderId: string): ConsultPush[] {
  if (!Array.isArray(queue)) return [];
  return queue.flatMap((entry) => {
    const orderId = typeof entry?.order_id === "string" ? entry.order_id : "";
    const ahead = entry?.ahead;
    if (!ORDER_ID.test(orderId) || orderId === calledOrderId || !Number.isInteger(ahead)) return [];
    if (ahead === 0) return [nextPush(orderId)];
    if (ahead === QUEUE_NEAR) return [nearPush(orderId, ahead)];
    return [];
  });
}

/** The Firebase message for one phone. */
export function consultPushMessage(token: string, alert: PhonePush) {
  return {
    message: {
      token,
      // Reaches the app when the alert is tapped, and at once when the app is open.
      data: { type: alert.kind, orderId: alert.orderId, route: alert.route },
      android: {
        priority: "HIGH",
        ttl: `${alert.ttlSeconds}s`,
        notification: {
          channel_id: CONSULT_PUSH_CHANNEL,
          tag: alert.tag,
          title: alert.title,
          body: alert.body,
          icon: "ic_stat_bloodlyn",
          color: "#0474DC",
          visibility: "PUBLIC",
          notification_priority: "PRIORITY_HIGH",
          default_sound: true,
          default_vibrate_timings: true,
        },
      },
    },
  };
}

// deno-lint-ignore no-explicit-any
type Db = { from(table: string): any };

/** Firebase says the phone's token will never work again (app removed, data cleared). */
const tokenIsGone = (status: number, body: unknown) => status === 404 || JSON.stringify(body ?? "").includes("UNREGISTERED");

/** Sends to every phone this person is signed in on, dropping phones that are gone. Returns how many took it. */
export async function pushToUser(
  db: Db,
  userId: string | null | undefined,
  alert: PhonePush,
  account: ServiceAccount | null,
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  if (!account || !userId) return 0;
  const { data, error } = await db.from("push_devices").select("token").eq("user_id", userId);
  if (error) {
    console.error("Couldn't read the patient's phones:", error.message ?? error);
    return 0;
  }
  const tokens = ((data ?? []) as Array<{ token?: string | null }>).map((d) => d.token).filter((t): t is string => !!t);
  if (tokens.length === 0) return 0;
  let bearer: string;
  try {
    bearer = await accessToken(account, fetchImpl);
  } catch (err) {
    console.error("Firebase sign-in failed, no alert sent:", err instanceof Error ? err.message : err);
    return 0;
  }
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`;
  let sent = 0;
  await Promise.all(
    tokens.map(async (token) => {
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
          body: JSON.stringify(consultPushMessage(token, alert)),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          sent++;
          return;
        }
        const body = await res.json().catch(() => null);
        if (tokenIsGone(res.status, body)) await db.from("push_devices").delete().eq("token", token);
        else console.error(`Alert "${alert.kind}" refused:`, res.status, JSON.stringify(body));
      } catch (err) {
        console.error(`Alert "${alert.kind}" not sent:`, err instanceof Error ? err.message : err);
      }
    }),
  );
  return sent;
}

/**
 * A doctor's call in an online session: "It's your turn" to the patient called, and the
 * queue's alerts to those still waiting (never to a booking cancelled or finished). One
 * failed alert never stops the others.
 */
export async function sessionCallPushes(
  db: Db,
  call: { orderId: string; userId: string | null | undefined; queue: unknown },
  send: (userId: string, alert: ConsultPush) => Promise<unknown>,
): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  if (call.userId) jobs.push(send(call.userId, turnPush(call.orderId)));
  const due = queuePushesDue(call.queue, call.orderId);
  if (due.length > 0) {
    const { data, error } = await db.from("orders").select("id, user_id, status").in("id", due.map((d) => d.orderId));
    if (error) console.error("Couldn't read the waiting patients' bookings:", error.message ?? error);
    for (const row of (data ?? []) as Array<{ id: string; user_id: string | null; status: string | null }>) {
      if (!row.user_id || row.status === "cancelled" || row.status === "completed") continue;
      const alert = due.find((d) => d.orderId === row.id);
      if (alert) jobs.push(send(row.user_id, alert));
    }
  }
  await Promise.all(jobs.map((job) => job.catch((err) => console.error("A session alert failed:", errorForLog(err)))));
}
