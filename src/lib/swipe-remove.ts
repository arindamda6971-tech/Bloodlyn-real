/**
 * When a sideways swipe on a card removes it: once the card has moved past a third of its
 * width, or on a quick flick. Shorter than that, it slides back.
 */
export const REMOVE_PART = 0.35;
const FLICK_PX = 40;
const FLICK_SPEED = 0.5; // px per ms

/** Past the point where letting go removes it (the red turns strong, the phone ticks). */
export const swipedFarEnough = (dx: number, width: number): boolean => width > 0 && Math.abs(dx) > width * REMOVE_PART;

/** Letting go here: `speed` is how fast the finger was moving, in the direction of its sign. */
export function swipeRemoves(dx: number, width: number, speed: number): boolean {
  if (swipedFarEnough(dx, width)) return true;
  // A flick counts only when it goes the way the card has moved, not on the way back.
  return Math.abs(dx) > FLICK_PX && Math.abs(speed) > FLICK_SPEED && Math.sign(speed) === Math.sign(dx);
}
