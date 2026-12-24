/** Which tests in the cart need an empty stomach, and which visit times suit them. */

export interface FastingItem {
  name: string;
  /** What the lab says for this test (or the package's fasting hours). Undefined = not known yet. */
  fastingRequired?: boolean | null;
  /** The lab's own words, such as "Fast 10-12 hours, water allowed". */
  fastingInstruction?: string | null;
}

/** Visits from noon on are too late for a night's fast: the slot screens call them "No fasting". */
export const FASTING_SLOTS_END_MINUTES = 12 * 60;

/**
 * The lab's own setting decides. The name only decides where it says so itself ("Glucose
 * Fasting", "FBS"), or, while the lab's setting isn't known, for the cholesterol tests
 * most labs want fasting for. "Lipid Profile (Non-Fasting)" never needs it.
 */
export function needsFasting(item: FastingItem): boolean {
  if (item.fastingRequired === true) return true;
  const name = item.name.toLowerCase();
  if (/non[\s-]*fasting/.test(name)) return false;
  if (/\bfasting\b|\bfbs\b/.test(name)) return true;
  return item.fastingRequired == null && /\blipid\b|\bcholesterol\b/.test(name);
}

export const fastingTests = <T extends FastingItem>(items: T[]): T[] => items.filter(needsFasting);

/** "HAEMOGRAM", "HAEMOGRAM and FBS", "HAEMOGRAM, FBS and 2 more", to start a sentence. */
export function fastingNames(items: FastingItem[]): string {
  const names = fastingTests(items).map((item) => item.name.trim());
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

export const fastingNeeds = (items: FastingItem[]) =>
  `${fastingNames(items)} ${fastingTests(items).length === 1 ? "needs" : "need"} an empty stomach`;

const packageNote = (hours: number) => `No food for ${hours} hours before the visit`;

/**
 * How long the longest fast in the cart is: a package's own hours, or the usual 10-12. A
 * lab's free note on a test isn't read for numbers: "Fasting + PP 2 hrs" isn't a 2-hour fast.
 */
export function fastingHours(items: FastingItem[]): { text: string; most: number } {
  const usual = { text: "10-12", most: 12 };
  const each = fastingTests(items).map(({ fastingInstruction }) => {
    const hours = Number(fastingInstruction?.match(/\d+/)?.[0]);
    return hours && fastingInstruction === packageNote(hours) ? { text: String(hours), most: hours } : usual;
  });
  return each.length === 0 ? usual : each.reduce((a, b) => (b.most > a.most ? b : a));
}

/** "HAEMOGRAM needs an empty stomach: no food for 10-12 hours before the visit, only water." */
export const fastingAdvice = (items: FastingItem[]) =>
  `${fastingNeeds(items)}: no food for ${fastingHours(items).text} hours before the visit, only water.`;

/** A fast this short fits into a day, so an afternoon visit is fine too. */
const SHORT_FAST_HOURS = 6;

export const needsNightFast = (items: FastingItem[]) => fastingTests(items).length > 0 && fastingHours(items).most > SHORT_FAST_HOURS;

export const suitsFasting = (slot: { startMinutes: number }) => slot.startMinutes < FASTING_SLOTS_END_MINUTES;

/** A package's fasting hours, the way the cart keeps them. */
export const packageFasting = (hours: number | null | undefined) => {
  const h = Number(hours) || 0;
  return { fastingRequired: h > 0, fastingInstruction: h > 0 ? packageNote(h) : undefined };
};
