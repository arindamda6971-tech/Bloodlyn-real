import { useEffect, useRef, useState } from "react";
import { collectorName } from "@/lib/order-notifications";
import { AlertTriangle, ArrowLeft, Check, Clock, Flag, KeyRound, Loader2, Truck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { canReportMissedVisit, missedVisitReportOpensAt, MISSED_VISIT_GRACE_MINUTES } from "@/lib/lab-slots";

/** What the patient can pick when reporting the lab; the lab and Admin see it as written. */
export function missedVisitReasons(serviceType: "blood" | "vitals" = "blood"): string[] {
  return [
    "No one came",
    "Came too late",
    "Calls not answered",
    "Asked me to cancel or rebook",
    serviceType === "vitals" ? "Couldn't do the check" : "Couldn't take my sample",
  ];
}

/** Picked last, with the patient's own words required. */
export const OTHER_REASON = "Other";

/** "Came too late: waited the whole slot". For Other, the patient's words are the reason. */
export function missedVisitComment(reason: string, note: string): string {
  const words = note.trim();
  if (reason === OTHER_REASON) return `${OTHER_REASON}: ${words}`;
  return words ? `${reason}: ${words}` : reason;
}
import { Textarea } from "@/components/ui/textarea";
import { PartnerCallButton } from "@/components/orders/PartnerCallButton";

interface CollectionConfirmPromptProps {
  orderId: string;
  scheduledDate: string | null;
  scheduledTimeSlot: string | null;
  /** When the order was booked: "as soon as possible" bookings count from it. */
  createdAt?: string | null;
  /** The collector said he is running late: "arriving by" this time. */
  lateUntil?: string | null;
  /** The collector tapped Start in his app: he's on the way. */
  onTheWayAt?: string | null;
  /** The assigned partner; calling him goes through BloodLyn (never his number). */
  partnerName?: string | null;
  serviceType?: "blood" | "vitals";
  onConfirmed: (status: string) => void;
}

/** "2:30 PM" today, or "2:30 PM, 12 Dec" on another day (India time). */
function reportOpensText(at: number, now: Date): string {
  const time = new Date(at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
  const day = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
  return day(new Date(at)) === day(now) ? time : `${time}, ${day(new Date(at))}`;
}

const CollectionConfirmPrompt = ({
  orderId,
  scheduledDate,
  scheduledTimeSlot,
  createdAt,
  lateUntil,
  onTheWayAt,
  partnerName,
  serviceType = "blood",
  onConfirmed,
}: CollectionConfirmPromptProps) => {
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [missed, setMissed] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [reason, setReason] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const reportLock = useRef(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  // "No one came" opens 30 minutes after the slot ends (the collector may be a little
  // late), with no last moment.
  const canReportMissed = canReportMissedVisit(scheduledDate, scheduledTimeSlot, createdAt, now, lateUntil);
  const opensAt = missedVisitReportOpensAt(scheduledDate, scheduledTimeSlot, createdAt, lateUntil);
  const lateAt = lateUntil ? Date.parse(lateUntil) : NaN;
  const collectorSaidLate = !Number.isNaN(lateAt) && opensAt === lateAt;
  const opensAtText = opensAt === null ? "" : reportOpensText(opensAt, now);
  const hasPartner = !!partnerName?.trim();
  // A reason must be picked; "Other" needs the patient's own words (the server wants 3+ characters).
  const reasonReady = !!reason && (reason !== OTHER_REASON || comment.trim().length >= 3);

  // The collection code, made when the lab assigned the partner (blood collections only).
  // A new partner gets a new code, so it's read again when the partner changes.
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    if (serviceType !== "blood" || !hasPartner) return setCode(null);
    let cancelled = false;
    (async () => {
      try {
        // Not in the generated types yet.
        const table = supabase.from("collection_codes" as never) as unknown as {
          select: (columns: string) => { eq: (column: string, value: string) => { maybeSingle: () => Promise<{ data: unknown }> } };
        };
        const { data } = await table
          .select("code, used_at")
          .eq("order_id", orderId)
          .maybeSingle();
        const row = data as { code?: string; used_at?: string | null } | null;
        if (!cancelled) setCode(row?.code && !row.used_at ? row.code : null);
      } catch {
        if (!cancelled) setCode(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId, serviceType, hasPartner, partnerName]);

  const report = async () => {
    if (reportLock.current || !canReportMissed || !reasonReady) return;
    reportLock.current = true;
    setReporting(true);
    setErrorMessage("");
    try {
      const { data, error } = await supabase.functions.invoke("report-no-show", { body: { orderId, comment: missedVisitComment(reason!, comment) } });
      if (error || !data?.success) {
        let message = data?.error || "Could not report your order. Please try again.";
        const response = (error as unknown as { context?: Response })?.context;
        if (response) {
          const payload = await response.json().catch(() => null);
          message = payload?.error || message;
        }
        throw new Error(message);
      }
      toast.success(data.partner_synced ? "Order cancelled. Your report has been sent to the lab." : "Order cancelled and report saved. Lab notification is pending.");
      setReportOpen(false);
      onConfirmed("cancelled");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not report your order. Please try again.");
    } finally {
      setReporting(false);
      reportLock.current = false;
    }
  };

  const submit = async (action: "collected" | "not_collected") => {
    setSubmitting(true);
    setErrorMessage("");
    try {
      const newStatus = action === "collected"
        ? serviceType === "vitals" ? "completed" : "sample_collected"
        : "collection_pending";

      if (serviceType === "vitals" && action === "collected") {
        const { data, error } = await supabase.functions.invoke("confirm-vitals-service", {
          body: { orderId },
        });
        const payload = (data ?? {}) as { success?: boolean; status?: string; error?: string };
        if (error || !payload.success) {
          let message = payload.error || "Could not complete your service. Please try again.";
          const response = (error as unknown as { context?: Response })?.context;
          if (response) {
            const body = await response.json().catch(() => null);
            message = body?.error || message;
          }
          throw new Error(message);
        }
        toast.success("Thanks! Your service is complete.");
        onConfirmed(payload.status || "completed");
        return;
      }

      // Status changes go through the server: the orders table refuses them
      // from the app (guard_order_booking_fields). No PIN is asked for.
      const { data: funcData, error: funcError } = await supabase.functions.invoke("confirm-collection", {
        body: { orderId, action },
      });

      const payload = (funcData ?? {}) as { success?: boolean; status?: string; error?: string };

      if (funcError || !payload.success) {
        let message = payload.error || "Could not update your order. Please try again.";
        const ctx = (funcError as unknown as { context?: Response })?.context;
        if (ctx && typeof ctx.json === "function") {
          try {
            const body = await ctx.json();
            if (body?.error) message = body.error;
          } catch {
            // keep default
          }
        }
        setErrorMessage(message);
        toast.error(message);
        return;
      }

      toast.success(
        action === "collected"
          ? "Thanks! Your sample collection is confirmed."
          : "We've told the lab your sample wasn't collected yet."
      );
      onConfirmed(payload.status || newStatus);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not update your order. Please try again.";
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  // The collector's own name, never "he" or "she" (the owner's wish).
  const collector = collectorName({ delivery_partner_name: partnerName });
  const isVitals = serviceType === "vitals";
  const openMissed = () => {
    setErrorMessage("");
    setMissed(true);
  };

  return (
    <div className="mt-2.5 overflow-hidden rounded-2xl border border-primary/20 bg-primary/[0.04]">
      {onTheWayAt && !missed && !collectorSaidLate && (
        <p className="flex items-start gap-2 border-b border-primary/10 bg-success/10 px-3.5 py-2.5 text-[12.5px] font-semibold leading-snug text-success">
          <Truck className="mt-px h-4 w-4 shrink-0" aria-hidden />
          {collector ?? "Your sample collector"} is on the way and will reach you soon. Please be ready.
        </p>
      )}
      {missed ? (
        /* Partner didn't come: what the patient can do, one full-width step under another,
           so it fits the narrowest phone. */
        <div className="p-3.5" role="group" aria-labelledby={`missed-title-${orderId}`}>
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-600" aria-hidden>
              <AlertTriangle className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p id={`missed-title-${orderId}`} className="text-sm font-bold text-foreground">
                {isVitals ? "Service not done?" : "Sample collector didn't come?"}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {hasPartner
                  ? `Call ${collector} first, they may be on the way. If no one comes, report the lab: your order is cancelled and nothing is charged.`
                  : "The lab hasn't assigned a sample collector yet. You can report the lab: your order is cancelled and nothing is charged."}
              </p>
            </div>
          </div>

          {errorMessage && !reportOpen && (
            <p role="alert" className="mt-3 rounded-xl border border-destructive/20 bg-destructive/10 p-2.5 text-center text-xs font-medium text-destructive">
              {errorMessage}
            </p>
          )}

          <div className="mt-3.5 flex flex-col gap-2">
            {/* Through BloodLyn, so the partner's number is never shown or dialled. */}
            {hasPartner && (
              <PartnerCallButton
                orderId={orderId}
                partnerName={partnerName}
                variant="button"
                label={`Call ${collector ?? "sample collector"}`}
                className="h-11 w-full rounded-xl border-0 bg-success text-[14px] font-semibold text-white hover:bg-success/90 hover:text-white"
              />
            )}
            <Button
              variant="outline"
              className="h-11 w-full gap-2 rounded-xl border-destructive/40 bg-background text-[14px] font-semibold text-destructive hover:bg-destructive/5 hover:text-destructive"
              onClick={() => setReportOpen(true)}
            >
              <Flag className="h-4 w-4" aria-hidden />
              Report the lab
            </Button>
            <Button variant="ghost" className="h-10 w-full gap-1.5 rounded-xl text-[13px] text-muted-foreground" onClick={() => setMissed(false)}>
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Back
            </Button>
          </div>
        </div>
      ) : code ? (
        /* The partner confirms the collection by entering this code: no "Yes" for the patient. */
        <div className="p-3.5">
          <p className="flex items-center gap-1.5 text-sm font-bold text-foreground">
            <KeyRound className="h-4 w-4 text-primary" aria-hidden />
            Your collection code
          </p>
          <div className="mt-3 rounded-2xl bg-background px-3 py-3.5 ring-1 ring-primary/15">
            <div className="flex justify-center gap-2" aria-label={`Collection code ${code.split("").join(" ")}`} role="img">
              {code.split("").map((digit, i) => (
                <span
                  key={i}
                  aria-hidden
                  className="flex h-12 w-11 items-center justify-center rounded-xl bg-primary/8 text-2xl font-black tabular-nums text-primary ring-1 ring-primary/20"
                >
                  {digit}
                </span>
              ))}
            </div>
            <p className="mx-auto mt-3 max-w-[260px] text-center text-[11.5px] leading-snug text-muted-foreground">
              Give this code to your sample collector only <span className="font-semibold text-foreground">after</span> your sample
              is collected. {collector ?? "The collector"} enters it to confirm.
            </p>
          </div>

          <Button
            variant="outline"
            className="mt-2.5 h-10 w-full rounded-xl border-border/70 bg-background text-[13px] font-semibold text-foreground"
            disabled={!canReportMissed}
            onClick={openMissed}
          >
            {isVitals ? "Service partner didn't come?" : "Sample collector didn't come?"}
          </Button>
        </div>
      ) : !hasPartner ? (
        /* The lab accepted but hasn't assigned anyone: the patient can still report after the slot. */
        <div className="p-3.5">
          <p className="text-sm font-bold text-foreground">The lab hasn't assigned a sample collector yet</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            If no one comes, you can report the lab after your booked slot.
          </p>
          <Button
            variant="outline"
            className="mt-2.5 h-10 w-full rounded-xl border-border/70 bg-background text-[13px] font-semibold text-foreground"
            disabled={!canReportMissed}
            onClick={openMissed}
          >
            No one came?
          </Button>
        </div>
      ) : (
        <div className="p-3.5">
          <p className="text-sm font-bold text-foreground">
            {isVitals ? "Was your BP or ECG check completed by our partner?" : "Is your blood collected by our partner?"}
          </p>
          {errorMessage && (
            <p role="alert" className="mt-2 rounded-xl border border-destructive/20 bg-destructive/10 p-2.5 text-center text-xs font-medium text-destructive">
              {errorMessage}
            </p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button className="h-10 gap-1.5 rounded-xl" disabled={submitting} onClick={() => submit("collected")}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" strokeWidth={3} />}
              Yes
            </Button>
            <Button
              variant="outline"
              className="h-10 gap-1.5 rounded-xl bg-background"
              disabled={submitting || !canReportMissed}
              onClick={openMissed}
            >
              <X className="h-4 w-4" strokeWidth={3} />
              No
            </Button>
          </div>
        </div>
      )}

      {!canReportMissed && !missed && (
        <p className="flex items-start gap-1.5 border-t border-primary/10 bg-background/60 px-3.5 py-2.5 text-[11px] leading-snug text-muted-foreground">
          <Clock className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          {collectorSaidLate
            ? `${collector ?? "Your sample collector"} is on the way and will reach you by ${opensAtText}. If no one comes, you can report it after that.`
            : opensAtText
            ? `Your sample collector may be running a little late. If no one comes, you can report it from ${opensAtText}.`
            : `If no one comes, you can report it ${MISSED_VISIT_GRACE_MINUTES} minutes after your booked slot ends.`}
        </p>
      )}

      <Dialog open={reportOpen} onOpenChange={(open) => { if (!reporting) setReportOpen(open); }}>
        <DialogContent
          className="w-[calc(100%-2rem)] max-w-sm rounded-3xl"
          onEscapeKeyDown={(event) => { if (reporting) event.preventDefault(); }}
          onInteractOutside={(event) => { if (reporting) event.preventDefault(); }}
        >
          <DialogHeader className="text-left">
            <DialogTitle>Report the lab</DialogTitle>
            <DialogDescription>
              Your order is cancelled, nothing is charged, and the missed home visit is recorded against the lab.
            </DialogDescription>
          </DialogHeader>
          <div>
            <p id={`no-show-reason-${orderId}`} className="text-sm font-medium">What happened?</p>
            <div role="radiogroup" aria-labelledby={`no-show-reason-${orderId}`} className="mt-2 flex flex-wrap gap-1.5">
              {[...missedVisitReasons(serviceType), OTHER_REASON].map((r) => {
                const on = reason === r;
                return (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={reporting}
                    onClick={() => setReason(r)}
                    className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                      on ? "border-destructive bg-destructive/10 text-destructive" : "border-border bg-card text-foreground"
                    }`}
                  >
                    {on && <Check className="h-3.5 w-3.5" aria-hidden />}
                    {r}
                  </button>
                );
              })}
            </div>
          </div>
          <label htmlFor={`no-show-comment-${orderId}`} className="text-sm font-medium">
            {reason === OTHER_REASON ? (
              "Tell us what happened"
            ) : (
              <>
                Anything to add? <span className="font-normal text-muted-foreground">(optional)</span>
              </>
            )}
          </label>
          <Textarea
            id={`no-show-comment-${orderId}`}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            maxLength={900}
            disabled={reporting}
            placeholder={reason === OTHER_REASON ? "Write the reason here" : "For example: I waited at home the whole slot"}
            className="min-h-[80px] rounded-xl"
          />
          {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" className="h-11 rounded-xl sm:h-10" disabled={reporting} onClick={() => setReportOpen(false)}>
              Keep order
            </Button>
            <Button
              variant="destructive"
              className="h-11 rounded-xl sm:h-10"
              disabled={reporting || !canReportMissed || !reasonReady}
              onClick={report}
            >
              {reporting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Submit report
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default CollectionConfirmPrompt;
