import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The opening logo may leave only when a real screen is on the page, never over a blank page
// or grey placeholders.

const load = async () => {
  vi.resetModules();
  return import("./boot");
};

describe("when the opening logo may leave", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("leaves as soon as a screen is shown", async () => {
    const { markAppReady, onAppReady } = await load();
    const leave = vi.fn();
    onAppReady(leave);
    expect(leave).not.toHaveBeenCalled();
    markAppReady();
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("waits while the screen is only a placeholder", async () => {
    const { markAppReady, holdAppReady, onAppReady } = await load();
    const leave = vi.fn();
    onAppReady(leave);
    const release = holdAppReady();
    markAppReady();
    vi.advanceTimersByTime(1000);
    expect(leave).not.toHaveBeenCalled();
    release();
    vi.advanceTimersByTime(1);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("doesn't slip out when one placeholder is replaced by the next", async () => {
    const { markAppReady, holdAppReady, onAppReady } = await load();
    const leave = vi.fn();
    onAppReady(leave);
    const releaseFirst = holdAppReady();
    markAppReady();
    releaseFirst();
    const releaseSecond = holdAppReady();
    vi.advanceTimersByTime(500);
    expect(leave).not.toHaveBeenCalled();
    releaseSecond();
    vi.advanceTimersByTime(1);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("doesn't leave when a placeholder goes before any screen is shown", async () => {
    const { holdAppReady, onAppReady } = await load();
    const leave = vi.fn();
    onAppReady(leave);
    holdAppReady()();
    vi.advanceTimersByTime(5000);
    expect(leave).not.toHaveBeenCalled();
  });

  it("shows the placeholders after a while on a slow network, not a stuck logo", async () => {
    const { markAppReady, holdAppReady, onAppReady, MAX_HOLD_MS } = await load();
    const leave = vi.fn();
    onAppReady(leave);
    holdAppReady();
    markAppReady();
    vi.advanceTimersByTime(MAX_HOLD_MS);
    expect(leave).toHaveBeenCalledTimes(1);
  });
});
