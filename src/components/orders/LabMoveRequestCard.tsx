import { useState } from "react";
import { CalendarClock, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { visitTimeLabel } from "@/lib/order-notifications";
import { labRequestQueryKey, type LabVisitRequest } from "@/hooks/useLabVisitRequest";

interface Props {
  request: LabVisitRequest;
  visitId: string;
  orderId: string;
  labName?: string | null;
  /** The booking was cancelled (the screen then offers the same tests at another lab). */
  onCancelled?: () => void;
}

/** The server's own words for a refused answer, e.g. "That time has just filled up…". */
async function refusal(error: unknown, data: unknown): Promise<string> {
  const fromData = (data as { error?: string } | null)?.error;
  if (fromData) return fromData;
  const response = (error as { context?: Response } | null)?.context;
  if (response && typeof response.json === "function") {
    const body = await response.json().catch(() => null);
    if (body?.error) return String(body.error);
  }
  return "Please check your connection and try again.";
}

/**
 * The lab accepted the booking but can't come at the booked time, and asks to move the
 * visit. The patient takes the new time (free, and it doesn't use their own one move) or
 * cancels the booking. Nothing changes until they answer.
 */
export default function LabMoveRequestCard({ request, visitId, orderId, labName, onCancelled }: Props) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<"accept" | "cancel" | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const lab = labName?.trim() || "The lab";
  const newTime = visitTimeLabel(request.to_date, request.to_slot);
  const bookedTime = visitTimeLabel(request.from_date, request.from_slot);

  const answer = async (accept: boolean) => {
    setBusy(accept ? "accept" : "cancel");
    const { data, error } = await supabase.functions.invoke("answer-lab-request", { body: { requestId: request.id, accept } });
    const failed = !!error || !!(data as { error?: string } | null)?.error;
    if (failed) {
      setBusy(null);
      toast.error(accept ? "Couldn't move your visit" : "Couldn't cancel", { description: await refusal(error, data) });
      void queryClient.invalidateQueries({ queryKey: labRequestQueryKey(visitId) });
      void queryClient.invalidateQueries({ queryKey: ["order", orderId] });
      return;
    }
    queryClient.setQueryData(labRequestQueryKey(visitId), null);
    void queryClient.invalidateQueries({ queryKey: ["order", orderId] });
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    setBusy(null);
    setConfirmCancel(false);
    if (accept) {
      toast.success("Visit moved", { description: `${newTime}. The lab will assign a sample collector for the new time.` });
    } else {
      toast.success("Booking cancelled", { description: "The lab has been told." });
      onCancelled?.();
    }
  };

  return (
    <section role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-500/40 dark:bg-amber-500/10">
      <div className="flex items-start gap-3">
        <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-bold text-amber-950 dark:text-amber-100">The lab asks to move your visit</p>
          <p className="mt-1 text-xs leading-relaxed text-amber-950/90 dark:text-amber-100/90">
            {lab} can't come {bookedTime ? `on ${bookedTime}` : "at your booked time"}. They can come on:
          </p>
          <p className="mt-2 text-base font-extrabold text-amber-950 dark:text-amber-50">{newTime}</p>
          <p className="mt-1 text-[11px] text-amber-900/80 dark:text-amber-200/80">It's free. Nothing changes until you answer.</p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="outline" className="h-11 rounded-xl border-amber-300 bg-transparent" disabled={!!busy} onClick={() => setConfirmCancel(true)}>
          Cancel booking
        </Button>
        <Button className="h-11 rounded-xl font-bold" disabled={!!busy} onClick={() => void answer(true)}>
          {busy === "accept" ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Saving" /> : "Accept new time"}
        </Button>
      </div>

      <AlertDialog open={confirmCancel} onOpenChange={(open) => !busy && setConfirmCancel(open)}>
        <AlertDialogContent className="max-w-sm rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this booking?</AlertDialogTitle>
            <AlertDialogDescription>
              The visit won't happen and the lab will be told. You can book the same tests from another lab afterwards.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!busy}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={!!busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void answer(false);
              }}
            >
              {busy === "cancel" ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Cancelling" /> : "Cancel booking"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
