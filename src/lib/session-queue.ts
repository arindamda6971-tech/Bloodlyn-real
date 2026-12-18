/**
 * Where a patient stands in a doctor's online session on the day (the owner, 18 Dec 2026),
 * as the Partner doctor-directory works it out (`queue_for`, its _shared/sessions.ts
 * queueView): the token being seen, how many patients are before them and a likely time
 * that moves with the doctor. The booking page reads it every minute while it is open, and
 * the phone reminder follows the time.
 */
export type QueueState = "waiting" | "your_turn" | "not_here" | "done" | "cancelled";

export interface SessionQueue {
  state: QueueState;
  token: number | null;
  /** The token the doctor is seeing now. */
  nowSeeing: number | null;
  /** Patients the doctor will see before this one. */
  ahead: number;
  /** The likely time (ms) while the patient waits. */
  likelyAt: number | null;
  /** The session began a while ago and the doctor hasn't called anyone yet. */
  notStarted: boolean;
}

const STATES = new Set<string>(["waiting", "your_turn", "not_here", "done", "cancelled"]);
const tokenOf = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);

/** The doctor's side's answer, checked; null for anything else. */
export function queueFrom(value: unknown): SessionQueue | null {
  const q = value as Record<string, unknown> | null | undefined;
  if (!q || typeof q.state !== "string" || !STATES.has(q.state)) return null;
  const at = typeof q.likelyAt === "string" ? Date.parse(q.likelyAt) : NaN;
  return {
    state: q.state as QueueState,
    token: tokenOf(q.token),
    nowSeeing: tokenOf(q.nowSeeing),
    ahead: Number.isInteger(q.ahead) && (q.ahead as number) >= 0 ? (q.ahead as number) : 0,
    likelyAt: Number.isFinite(at) ? at : null,
    notStarted: q.notStarted === true,
  };
}

/** The time to show and remind at while the patient waits, else null. */
export const liveTimeOf = (q: SessionQueue | null | undefined): number | null =>
  q && (q.state === "waiting" || q.state === "not_here") ? q.likelyAt : null;

/** The line under "Token 31 · about 10:40 AM", or null when there is nothing live to say. */
export function queueLine(q: SessionQueue | null | undefined): string | null {
  if (!q) return null;
  if (q.state === "your_turn") return "It's your turn. The Meet link is on its way.";
  if (q.state === "not_here") return "You missed your turn. The doctor will call you again after the patients waiting now. Keep the app open.";
  if (q.state !== "waiting") return null;
  const now = q.nowSeeing ? `Now seeing token ${q.nowSeeing}. ` : q.notStarted ? "The doctor hasn't started yet. " : "";
  if (q.ahead === 0) return `${now}You're next. Keep the app open.`;
  return `${now}${q.ahead} ${q.ahead === 1 ? "patient" : "patients"} before you.${q.ahead <= 2 ? " Keep the app open." : ""}`;
}
