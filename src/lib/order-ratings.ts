/**
 * Rating a finished booking: the lab, and the sample collector (service partner for
 * BP/ECG) who came. 1 to 5 stars, once each. For 1 or 2 stars the patient may say what
 * went wrong; the lab sees it as written. The database (guard_order_ratings) decides
 * who may rate what; this is only what the screen offers.
 */

export type RatingTarget = "lab" | "collector";

/** At or below this, the app asks what went wrong before sending. */
export const LOW_STARS = 2;

export const STAR_WORDS = ["", "Very poor", "Poor", "Okay", "Good", "Excellent"] as const;

/** What can go wrong, in the patient's words. "Other" is offered as well, with a box. */
export function ratingReasons(target: RatingTarget, isVitals: boolean): string[] {
  if (target === "lab") {
    return isVitals
      ? ["Visit was hard to book", "Billing or price problem", "Poor support", "Results were unclear"]
      : ["Report came late", "Report was hard to understand", "Billing or price problem", "Poor support"];
  }
  return isVitals
    ? ["Came late", "Rude or careless", "Rushed the check", "Not clean"]
    : ["Came late", "Rude or careless", "Painful collection", "Not clean"];
}

/** "Came late, Rude or careless, waited 2 hours": what the lab reads. null when nothing was said. */
export function ratingNote(chosen: string[], other: string | null | undefined): string | null {
  const parts = [...chosen, (other ?? "").trim()].map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts.join(", ").slice(0, 300) : null;
}

/** Statuses of a finished booking, as the database counts them for rating. */
const FINISHED = ["report_ready", "report_delivered", "completed", "checked"];

export const isFinishedForRating = (status: string | null | undefined) => FINISHED.includes(String(status ?? "").toLowerCase());
