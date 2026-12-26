import { CreditCard, Loader2 } from "lucide-react";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { formatRupees } from "@/lib/booking-format";
import { REFUND_RULE } from "../../../supabase/functions/_shared/consultMoney";

interface PayDoctorSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "Dr Sen". */
  doctor: string;
  /** "Fri 26 Dec, 8 AM – 10 AM session". */
  when: string;
  fee: number;
  platformFee: number;
  /** No payment company is connected yet: the payment succeeds and no money moves. */
  demo: boolean;
  paying: boolean;
  onPay: () => void;
}

/** Paying for a consultation: the amount, the refund rule, and one button. */
export function PayDoctorSheet({ open, onOpenChange, doctor, when, fee, platformFee, demo, paying, onPay }: PayDoctorSheetProps) {
  const total = fee + platformFee;
  return (
    <Drawer open={open} onOpenChange={(next) => !paying && onOpenChange(next)} dismissible={!paying}>
      <DrawerContent className="mx-auto max-w-[430px]">
        <div className="px-5 pb-6 pt-4">
          <DrawerHeader className="p-0 text-left">
            <DrawerTitle className="text-xl font-black">Pay for your consultation</DrawerTitle>
            <DrawerDescription>
              {doctor} · {when}
            </DrawerDescription>
          </DrawerHeader>

          {demo && (
            <p className="mt-4 rounded-2xl bg-amber-500/10 px-3.5 py-2.5 text-xs font-semibold leading-snug text-amber-800 dark:text-amber-300">
              Demo payment: no real money is taken.
            </p>
          )}

          <dl className="mt-4 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Consultation fee</dt>
              <dd className="font-semibold tabular-nums">{formatRupees(fee)}</dd>
            </div>
            {platformFee > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Platform fee</dt>
                <dd className="font-semibold tabular-nums">{formatRupees(platformFee)}</dd>
              </div>
            )}
            <div className="flex items-baseline justify-between border-t border-border pt-2">
              <dt className="font-bold">To pay</dt>
              <dd className="text-2xl font-black tabular-nums">{formatRupees(total)}</dd>
            </div>
          </dl>

          <Button className="mt-5 h-[52px] w-full rounded-2xl text-base font-bold" disabled={paying} onClick={onPay}>
            {paying ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> Paying and booking…
              </>
            ) : (
              <>
                <CreditCard className="mr-2 h-4 w-4" aria-hidden /> Pay {formatRupees(total)}
              </>
            )}
          </Button>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{REFUND_RULE}</p>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
