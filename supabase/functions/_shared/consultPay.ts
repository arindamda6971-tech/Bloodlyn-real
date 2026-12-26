/**
 * create-order's side of paying for a consultation: Admin's switch, taking the payment,
 * and giving it back when the booking can't be made. The money itself is kept by the
 * database (20261225210000_doctor_wallet.sql).
 */
import { errorForLog } from "./log-error.ts";
import { rupees } from "./consultMoney.ts";

type DbError = { code?: string; message?: string; details?: string } | null;
type Rpc = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: any; error: DbError }> };

/** The function isn't in the database: the migration hasn't run, so nobody pays online yet. */
const notThere = (error: DbError) => error?.code === "PGRST202" || error?.code === "42883";

/** Whether patients pay when they book. "unknown": the database didn't answer, so don't guess. */
export async function prepaidSwitch(client: Rpc): Promise<"on" | "off" | "unknown"> {
  const { data, error } = await client.rpc("consult_pay_rules");
  if (!error) return data?.on === true ? "on" : "off";
  if (notThere(error)) return "off";
  console.error("Couldn't read whether consultations are paid online:", errorForLog(error));
  return "unknown";
}

export interface PayAnswer {
  status: number;
  body: Record<string, unknown>;
}

/**
 * What to answer before anything is booked, or null to go on: an app from before online
 * payment must be updated, and the patient must have agreed to the very amount taken.
 */
export function paymentProblem(
  mode: "on" | "off" | "unknown",
  payment: { amount: number } | undefined,
  bill: { total: number; platformFee: number },
): PayAnswer | null {
  if (mode === "unknown") {
    return { status: 503, body: { error: "We couldn't start the payment just now, so nothing was booked. Please try again.", code: "payment_unavailable" } };
  }
  if (mode === "on" && !payment) {
    return { status: 409, body: { error: "Doctors are now paid online when you book. Please update the BloodLyn app and book again.", code: "payment_required" } };
  }
  if (mode === "off" && payment) {
    return { status: 409, body: { error: "Online payment has just been switched off. Please check the details and book again. No money was taken.", code: "payment_off" } };
  }
  if (payment && Math.round(payment.amount * 100) !== Math.round(bill.total * 100)) {
    return {
      status: 409,
      body: { error: `The total is now ${rupees(bill.total)}. Please check it and pay again. No money was taken.`, code: "amount_changed", total: bill.total, platformFee: bill.platformFee },
    };
  }
  return null;
}

export interface TakenPayment {
  id: string;
  amount: number;
  demo: boolean;
  orderId: string | null;
}

/** Takes the payment. The same booking attempt (its key) pays once. */
export async function takePayment(
  client: Rpc,
  input: { userId: string; doctorId: string; doctorName: string; fee: number; platformFee: number; key: string },
): Promise<TakenPayment | PayAnswer> {
  const { data, error } = await client.rpc("consult_pay", {
    _user: input.userId,
    _doctor: input.doctorId,
    _doctor_name: input.doctorName,
    _fee: input.fee,
    _platform_fee: input.platformFee,
    _request_key: input.key,
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (!error && row?.id) return { id: row.id, amount: Number(row.amount), demo: row.demo === true, orderId: row.order_id ?? null };
  console.error("The consultation payment failed:", errorForLog(error));
  const said = error?.code === "22023" && error.details === "payment_unavailable" ? error.message : null;
  return { status: 502, body: { error: said || "The payment didn't go through, so nothing was booked. Please try again.", code: "payment_failed" } };
}

export const isTaken = (p: TakenPayment | PayAnswer): p is TakenPayment => "id" in p;

/** Ties the payment to its booking. False when it couldn't be, so the booking must be undone. */
export async function linkPayment(client: Rpc, paymentId: string, orderId: string): Promise<boolean> {
  const { error } = await client.rpc("consult_pay_booked", { _payment: paymentId, _order: orderId });
  if (error) console.error("Couldn't tie the payment to its booking:", errorForLog(error));
  return !error;
}

/**
 * The booking couldn't be made: everything goes back. Answers what to add to the message.
 * If even this fails, the hourly check in the database returns it (consult_settle_due).
 */
export async function returnPayment(client: Rpc, payment: TakenPayment | null): Promise<{ refunded?: number; note: string }> {
  if (!payment) return { note: "" };
  const { error } = await client.rpc("consult_pay_failed", { _payment: payment.id });
  if (error) {
    console.error("Couldn't return the payment at once; the hourly check will:", errorForLog(error));
    return { note: ` Your ${rupees(payment.amount)} will come back to you within 2 hours.` };
  }
  return { refunded: payment.amount, note: ` Your ${rupees(payment.amount)} has been returned.` };
}
