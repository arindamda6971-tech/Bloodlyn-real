import { formatRupees } from "@/lib/booking-format";
import type { CartBill, HomeVisitFee } from "@/lib/cart-bill";

const homeVisitText = (visit: HomeVisitFee) => {
  if (visit.state === "known") return visit.fee > 0 ? formatRupees(visit.fee) : "Free";
  return visit.state === "loading" ? "…" : "Shown before you book";
};

/** "₹260", or "₹200 + fees" while a fee isn't known yet. */
export const BillTotal = ({ bill }: { bill: CartBill }) =>
  bill.total !== null ? (
    <>{formatRupees(bill.total)}</>
  ) : (
    <>
      {formatRupees(bill.items)}
      <span className="text-xs font-semibold text-muted-foreground"> + fees</span>
    </>
  );

/** What the patient will pay, line by line. The cart and step 2 show the same. */
const BillLines = ({ bill, itemsLabel = "Tests" }: { bill: CartBill; itemsLabel?: string }) => (
  <dl className="space-y-2 text-sm">
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{itemsLabel}</dt>
      <dd className="font-semibold text-foreground tabular-nums">{formatRupees(bill.items)}</dd>
    </div>
    {bill.homeVisit.state === "no-lab" ? (
      <div className="flex gap-1 text-muted-foreground">
        <dt className="shrink-0">Home visit fee:</dt>
        <dd>shown after you choose a lab</dd>
      </div>
    ) : (
      bill.homeVisit.state !== "none" && (
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Home visit</dt>
          <dd className="font-semibold text-foreground tabular-nums">{homeVisitText(bill.homeVisit)}</dd>
        </div>
      )
    )}
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">Platform fee</dt>
      <dd className="font-semibold text-foreground tabular-nums">
        {bill.platformFee !== null ? formatRupees(bill.platformFee) : bill.platformFeeLoading ? "…" : "—"}
      </dd>
    </div>
    <div className="flex items-baseline justify-between gap-3 border-t border-border/60 pt-2">
      <dt className="font-bold text-foreground">Total</dt>
      <dd className="text-lg font-black text-foreground tabular-nums"><BillTotal bill={bill} /></dd>
    </div>
  </dl>
);

export default BillLines;
