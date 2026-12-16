import { useState } from "react";
import { Building2, Loader2, Star, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { LOW_STARS, ratingNote, ratingReasons, STAR_WORDS, type RatingTarget } from "@/lib/order-ratings";

export interface SavedRating {
  lab_rating?: number | null;
  lab_rating_note?: string | null;
  collector_rating?: number | null;
  collector_rating_note?: string | null;
}

interface OrderRatingCardProps {
  orderId: string;
  labName: string | null;
  /** The collector who came; no collector row without one. */
  collectorName: string | null;
  isVitals: boolean;
  labRating: number | null | undefined;
  collectorRating: number | null | undefined;
  onSaved: (saved: SavedRating) => void;
}

/**
 * Two ratings once a booking is finished: the lab, then the person who came. A tap on
 * 3 to 5 stars sends at once; 1 or 2 stars first asks what went wrong (optional).
 */
const OrderRatingCard = ({ orderId, labName, collectorName, isVitals, labRating, collectorRating, onSaved }: OrderRatingCardProps) => {
  const collector = collectorName?.trim() || "";
  const partnerWord = isVitals ? "service partner" : "sample collector";

  const save = async (target: RatingTarget, stars: number, note: string | null) => {
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) throw new Error("Please sign in again to rate.");
    const patch = target === "lab" ? { lab_rating: stars, lab_rating_note: note } : { collector_rating: stars, collector_rating_note: note };
    const { data: saved, error } = await supabase
      .from("orders")
      .update(patch)
      .eq("id", orderId)
      .eq("user_id", auth.user.id)
      .select("id, lab_rating, lab_rating_note, collector_rating, collector_rating_note")
      .single();
    // A blocked or expired request can change no row without an error: only the saved
    // rating coming back counts.
    const got = target === "lab" ? saved?.lab_rating : saved?.collector_rating;
    if (error || !saved || got !== stars) {
      const refused = /can't be rated|rating_not_allowed/i.test(`${error?.message ?? ""} ${error?.details ?? ""}`);
      throw new Error(refused ? "This booking can't be rated." : "Couldn't save your rating. Please try again.");
    }
    onSaved(saved);
  };

  const allDone = !!labRating && (!collector || !!collectorRating);

  return (
    <section className="rounded-2xl border border-border/60 bg-card shadow-sm px-3.5 py-3" aria-labelledby={`rate-${orderId}`}>
      <h3 id={`rate-${orderId}`} className="text-sm font-bold text-foreground">
        {allDone ? "Thanks for your ratings" : "Rate your experience"}
      </h3>
      <p className="text-[11px] text-muted-foreground">
        {allDone ? "They help other patients choose, and help the lab do better." : "Your stars help other patients choose a lab."}
      </p>
      <div className="mt-2 divide-y divide-border/60">
        <RatingRow
          target="lab"
          icon={Building2}
          name={labName?.trim() || "the lab"}
          question={`How was ${labName?.trim() || "the lab"}?`}
          saved={labRating ?? null}
          reasons={ratingReasons("lab", isVitals)}
          onSave={save}
        />
        {collector && (
          <RatingRow
            target="collector"
            icon={UserCheck}
            name={collector}
            question={`How was ${collector}, your ${partnerWord}?`}
            saved={collectorRating ?? null}
            reasons={ratingReasons("collector", isVitals)}
            onSave={save}
          />
        )}
      </div>
    </section>
  );
};

function Stars({ value, size = "h-7 w-7" }: { value: number; size?: string }) {
  return (
    <span className="flex items-center gap-0.5" aria-hidden>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={`${size} ${n <= value ? "fill-warning text-warning" : "text-muted-foreground/30"}`} />
      ))}
    </span>
  );
}

function RatingRow({
  target,
  icon: Icon,
  name,
  question,
  saved,
  reasons,
  onSave,
}: {
  target: RatingTarget;
  icon: typeof Star;
  name: string;
  question: string;
  saved: number | null;
  reasons: string[];
  onSave: (target: RatingTarget, stars: number, note: string | null) => Promise<void>;
}) {
  const [picked, setPicked] = useState(0);
  const [chosen, setChosen] = useState<string[]>([]);
  const [otherOn, setOtherOn] = useState(false);
  const [other, setOther] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const send = async (stars: number, note: string | null) => {
    if (saving) return;
    setSaving(true);
    setProblem(null);
    try {
      await onSave(target, stars, note);
      toast.success(stars > LOW_STARS ? "Thanks for rating" : "Thanks. The lab will see what went wrong.");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Couldn't save your rating. Please try again.";
      setProblem(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const pick = (stars: number) => {
    if (saving) return;
    setPicked(stars);
    // 3 stars or more: sent at once. 1 or 2: the patient may say why first.
    if (stars > LOW_STARS) void send(stars, null);
  };

  if (saved) {
    return (
      <div className="flex items-center gap-2.5 py-2 first:pt-0 last:pb-0">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-success/10 text-success">
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-foreground">{name}</p>
          <p className="text-[11px] text-muted-foreground">You rated {saved} out of 5</p>
        </div>
        <span aria-label={`You rated ${name} ${saved} out of 5`}>
          <Stars value={saved} size="h-4 w-4" />
        </span>
      </div>
    );
  }

  const low = picked > 0 && picked <= LOW_STARS;
  const otherTooShort = otherOn && other.trim().length < 3;
  const toggle = (reason: string) => setChosen((list) => (list.includes(reason) ? list.filter((r) => r !== reason) : [...list, reason]));

  return (
    <div className="py-2 first:pt-0 last:pb-0">
      <p className="text-[13px] font-semibold text-foreground">{question}</p>
      <div className="mt-1 flex items-center gap-1" role="group" aria-label={question}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => pick(n)}
            disabled={saving}
            aria-label={`${name}: ${n} out of 5, ${STAR_WORDS[n]}`}
            aria-pressed={picked === n}
            className="rounded-full p-0.5 transition active:scale-90 disabled:opacity-60"
          >
            <Star className={`h-6 w-6 ${n <= picked ? "fill-warning text-warning" : "text-muted-foreground/35"}`} />
          </button>
        ))}
        {saving && !low && <Loader2 className="ml-1 h-4 w-4 animate-spin text-muted-foreground" aria-label="Saving" />}
        {picked > 0 && !saving && <span className="ml-1 text-xs font-semibold text-muted-foreground">{STAR_WORDS[picked]}</span>}
      </div>

      {low && (
        <div className="mt-3 rounded-xl bg-muted/50 p-3">
          <p className="text-xs font-semibold text-foreground">
            What went wrong? <span className="font-normal text-muted-foreground">(optional)</span>
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[...reasons, "Other"].map((reason) => {
              const on = reason === "Other" ? otherOn : chosen.includes(reason);
              return (
                <button
                  key={reason}
                  type="button"
                  aria-pressed={on}
                  disabled={saving}
                  onClick={() => (reason === "Other" ? setOtherOn((v) => !v) : toggle(reason))}
                  className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                    on ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-foreground"
                  }`}
                >
                  {reason}
                </button>
              );
            })}
          </div>
          {otherOn && (
            <Input
              value={other}
              onChange={(e) => setOther(e.target.value)}
              maxLength={200}
              disabled={saving}
              placeholder="Tell us what happened"
              aria-label="What went wrong, in your words"
              className="mt-2 h-10 rounded-xl bg-card"
            />
          )}
          <Button
            className="mt-3 h-10 w-full rounded-xl"
            disabled={saving || otherTooShort}
            onClick={() => void send(picked, ratingNote(chosen, otherOn ? other : null))}
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Send rating
          </Button>
        </div>
      )}
      {problem && !saving && <p role="alert" className="mt-2 text-xs text-destructive">{problem}</p>}
    </div>
  );
}

export default OrderRatingCard;
