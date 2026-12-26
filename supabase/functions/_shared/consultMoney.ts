/**
 * Paying a doctor online when booking (the owner, 25 Dec 2026): the rules and the words, in
 * one place for the app and the functions. The database decides who gets the money
 * (consult_settle in 20261225210000_doctor_wallet.sql); what the app says beforehand is
 * worked out here the same way. No Deno code, so the app's bundler and tests read it as it is.
 */

/** Cancelled this long before the session: the consultation fee comes back. */
export const FREE_CANCEL_HOURS = 2;
/** A patient who waited this long after their time, with no call from the doctor, gets everything back. */
export const DOCTOR_LATE_HOURS = 1;
/** The doctor can say "the patient didn't come" this long after calling them. */
export const ABSENT_AFTER_MINUTES = 10;

/** Under the Pay button, word for word as the owner approved. */
export const REFUND_RULE =
  "If the doctor cancels or doesn't see you, you get all your money back. If you cancel at least 2 hours before the session, you get the consultation fee back, but not the platform fee. After that, there is no refund.";

export type ConsultMoneyState = "held" | "earned" | "refunded";
export type ConsultMoneyOutcome =
  | "done" | "patient_absent" | "late_cancel" | "early_cancel" | "doctor_late"
  | "doctor_cancelled" | "not_seen" | "cancelled" | "booking_failed" | "admin_refund";

/** The patient's own payment, as consult_payments lets them read it. */
export interface ConsultPayment {
  id: string;
  fee: number;
  platform_fee: number;
  amount: number;
  demo: boolean;
  state: ConsultMoneyState;
  outcome: ConsultMoneyOutcome | null;
  refund_amount: number;
  settled_at: string | null;
  created_at: string;
}

/** Admin's switch, as consult_pay_rules answers it. */
export interface ConsultPayRules {
  /** Patients pay when they book. */
  on: boolean;
  /** A payment succeeds without any money moving. */
  demo: boolean;
}

/** "₹420", "₹333.50". */
export const rupees = (n: number): string =>
  `₹${n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

interface BookedConsult {
  scheduled_date?: string | null;
  scheduled_time_slot?: string | null;
  consult_at?: string | null;
  meet_link?: string | null;
  call_status?: string | null;
}

/** When the booked session begins (ms): "8:00 AM - 10:00 AM" on the booked day, India. NaN when unknown. */
export function sessionStart(order: BookedConsult): number {
  const at = order.consult_at ? Date.parse(order.consult_at) : NaN;
  const day = order.scheduled_date?.slice(0, 10) ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return at;
  const midnight = Date.parse(`${day}T00:00:00+05:30`);
  const m = /(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i.exec(order.scheduled_time_slot ?? "");
  if (!m) return Number.isFinite(at) ? at : midnight;
  const hours = (Number(m[1]) % 12) + (m[3].toUpperCase() === "PM" ? 12 : 0);
  return midnight + (hours * 60 + Number(m[2] ?? 0)) * 60_000;
}

/** The doctor sent the Meet link or rang: they came. */
const doctorCalled = (order: BookedConsult) =>
  !!order.meet_link || !["", "pending", "cancelled"].includes(String(order.call_status ?? "").toLowerCase());

/** What the patient gets back if they cancel now, and why. */
export function cancelRefund(
  order: BookedConsult,
  paid: Pick<ConsultPayment, "fee" | "amount">,
  now = Date.now(),
): { amount: number; why: "early_cancel" | "doctor_late" | "late_cancel" } {
  const start = sessionStart(order);
  if (now <= start - FREE_CANCEL_HOURS * 3_600_000) return { amount: paid.fee, why: "early_cancel" };
  const at = order.consult_at ? Date.parse(order.consult_at) : NaN;
  const due = Math.max(start, Number.isFinite(at) ? at : start);
  if (!doctorCalled(order) && now >= due + DOCTOR_LATE_HOURS * 3_600_000) return { amount: paid.amount, why: "doctor_late" };
  return { amount: 0, why: "late_cancel" };
}

/** The question before cancelling a paid consultation: exactly what comes back. */
export function cancelRefundText(order: BookedConsult, paid: Pick<ConsultPayment, "fee" | "amount" | "platform_fee">, now = Date.now()): string {
  const back = cancelRefund(order, paid, now);
  if (back.why === "doctor_late") return `The doctor hasn't come, so you get all your money back: ${rupees(back.amount)}.`;
  if (back.why === "early_cancel") {
    return `You get ${rupees(back.amount)} back.${paid.platform_fee > 0 ? ` The ${rupees(paid.platform_fee)} platform fee isn't returned.` : ""}`;
  }
  return now < sessionStart(order)
    ? `It's less than ${FREE_CANCEL_HOURS} hours to your session, so there is no refund.`
    : "Your session has started, so there is no refund.";
}

/** What became of the money, for the appointment page. Null while the consultation is still to come. */
export function moneyOutcomeText(paid: ConsultPayment): string | null {
  const back = rupees(paid.refund_amount);
  switch (paid.outcome) {
    case "early_cancel":
      return paid.platform_fee > 0
        ? `You cancelled in time, so the consultation fee came back. The ${rupees(paid.platform_fee)} platform fee isn't returned.`
        : "You cancelled in time, so your money came back.";
    case "late_cancel":
      return `You cancelled less than ${FREE_CANCEL_HOURS} hours before the session, so there is no refund.`;
    case "patient_absent":
      return "The doctor waited for you, but you didn't join, so there is no refund.";
    case "doctor_late":
      return `The doctor didn't come in time, so you got all ${back} back.`;
    case "doctor_cancelled":
      return `The doctor cancelled, so you got all ${back} back.`;
    case "not_seen":
      return `The doctor didn't see you, so you got all ${back} back.`;
    case "cancelled":
    case "booking_failed":
      return `This booking was cancelled, so you got all ${back} back.`;
    case "admin_refund":
      return `BloodLyn returned all ${back} to you.`;
    default:
      return null;
  }
}

/**
 * Why the doctor can't say "the patient didn't come" yet; null when they can. The doctor must
 * have called the patient in, and waited; a patient who joined was there.
 */
export function absentProblem(order: BookedConsult, now = Date.now()): string | null {
  const call = String(order.call_status ?? "").toLowerCase();
  if (call === "in_progress") return "BloodLyn shows this patient joined. Mark it done instead.";
  if (["ended", "completed"].includes(call)) return "This consultation has already ended.";
  if (!order.meet_link) return "Call the patient first, then wait 10 minutes.";
  const at = order.consult_at ? Date.parse(order.consult_at) : sessionStart(order);
  if (Number.isFinite(at) && now < at + ABSENT_AFTER_MINUTES * 60_000) return `Please wait ${ABSENT_AFTER_MINUTES} minutes for the patient first.`;
  return null;
}
