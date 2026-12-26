import { CreditCard, RotateCcw } from "lucide-react";
import { formatRupees } from "@/lib/booking-format";
import { REFUND_RULE, moneyOutcomeText, type ConsultPayment } from "../../../supabase/functions/_shared/consultMoney";

const paidOn = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).replace(/\b(am|pm)\b/, (m) => m.toUpperCase());

/** The receipt of a consultation paid online: what was paid, and what became of the money. */
export function ConsultPaymentCard({ payment }: { payment: ConsultPayment }) {
  const outcome = moneyOutcomeText(payment);
  const refunded = payment.refund_amount > 0;
  return (
    <section aria-label="Payment" className="rounded-3xl border border-border/60 bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-bold text-foreground">
            <CreditCard className="h-4 w-4 text-primary" aria-hidden /> Paid online
            {payment.demo && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">Demo</span>}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{paidOn(payment.created_at)}</p>
        </div>
        <p className="text-lg font-black tabular-nums text-foreground">{formatRupees(payment.amount)}</p>
      </div>

      <dl className="mt-3 space-y-1.5 border-t border-border/60 pt-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Consultation fee</dt>
          <dd className="font-semibold tabular-nums">{formatRupees(payment.fee)}</dd>
        </div>
        {payment.platform_fee > 0 && (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Platform fee</dt>
            <dd className="font-semibold tabular-nums">{formatRupees(payment.platform_fee)}</dd>
          </div>
        )}
        {refunded && (
          <div className="flex justify-between border-t border-dashed border-border pt-2 font-bold text-emerald-700 dark:text-emerald-400">
            <dt className="flex items-center gap-1.5">
              <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Returned to you
            </dt>
            <dd className="tabular-nums">{formatRupees(payment.refund_amount)}</dd>
          </div>
        )}
      </dl>

      {(outcome || payment.state === "held") && (
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{outcome ?? REFUND_RULE}</p>
      )}
    </section>
  );
}
