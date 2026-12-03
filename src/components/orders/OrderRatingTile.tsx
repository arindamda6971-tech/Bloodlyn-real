import { useState } from "react";
import { Loader2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

interface OrderRatingTileProps {
  orderId: string;
  userId: string;
  /** What the patient gave earlier, once the app has it. */
  existing?: { rating: number; review: string | null } | null;
  onSaved: (rating: number, review: string | null) => void;
}

/**
 * Stars and an optional comment for a visit that is over. Shown as the last tile on the
 * order page, and only there: a visit still running has nothing to judge yet.
 */
const OrderRatingTile = ({ orderId, userId, existing, onSaved }: OrderRatingTileProps) => {
  const [stars, setStars] = useState(0);
  const [review, setReview] = useState("");
  const [saving, setSaving] = useState(false);

  const rated = existing?.rating ?? null;

  const submit = async () => {
    if (!stars || saving) return;
    setSaving(true);
    const comment = review.trim() ? review.trim().slice(0, 500) : null;
    // Not in the generated types yet.
    const table = supabase.from("order_service_ratings" as never) as unknown as {
      insert: (row: Record<string, unknown>) => Promise<{ error: { code?: string } | null }>;
    };
    const { error } = await table.insert({
      order_id: orderId,
      user_id: userId,
      rating: stars,
      review: comment,
    });
    setSaving(false);
    if (error) {
      // A second row for the same order: it was rated from somewhere else already.
      toast.error(error.code === "23505" ? "You've already rated this order" : "Couldn't save your rating. Please try again.");
      return;
    }
    toast.success("Thanks for your feedback");
    onSaved(stars, comment);
  };

  if (rated) {
    return (
      <section className="rounded-2xl border border-border/60 bg-card shadow-sm p-4">
        <p className="text-sm font-bold text-foreground">Your rating</p>
        <div className="mt-2 flex items-center gap-1" aria-label={`You rated ${rated} out of 5`}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Star key={n} className={`h-6 w-6 ${n <= rated ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"}`} />
          ))}
        </div>
        {existing?.review && <p className="mt-2 text-sm leading-snug text-muted-foreground">{existing.review}</p>}
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-border/60 bg-card shadow-sm p-4">
      <h3 className="text-sm font-bold text-foreground">Share your feedback</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">How was the service?</p>
      <div className="mt-3 flex items-center gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-label={`${n} star${n > 1 ? "s" : ""}`}
            aria-pressed={stars === n}
            onClick={() => setStars(n)}
            className="p-1 transition-transform active:scale-90"
          >
            <Star className={`h-8 w-8 ${n <= stars ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40"}`} />
          </button>
        ))}
      </div>
      {stars > 0 && (
        <>
          <Textarea
            value={review}
            onChange={(e) => setReview(e.target.value.slice(0, 500))}
            placeholder="Tell us more (optional)"
            className="mt-3 min-h-[72px] rounded-2xl text-sm"
          />
          <Button className="mt-3 h-11 w-full rounded-xl" disabled={saving} onClick={submit}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send"}
          </Button>
        </>
      )}
    </section>
  );
};

export default OrderRatingTile;
