import { describe, expect, it } from "vitest";
import { swipeRemoves, swipedFarEnough } from "./swipe-remove";

describe("swiping a card away", () => {
  it("removes past a third of the width, to either side", () => {
    expect(swipeRemoves(130, 340, 0)).toBe(true);
    expect(swipeRemoves(-130, 340, 0)).toBe(true);
    expect(swipeRemoves(110, 340, 0)).toBe(false);
    expect(swipedFarEnough(130, 0)).toBe(false);
  });

  it("removes on a quick flick, but not when the finger is on its way back", () => {
    expect(swipeRemoves(60, 340, 0.9)).toBe(true);
    expect(swipeRemoves(-60, 340, -0.9)).toBe(true);
    expect(swipeRemoves(60, 340, -0.9)).toBe(false);
    expect(swipeRemoves(20, 340, 2)).toBe(false);
  });
});
