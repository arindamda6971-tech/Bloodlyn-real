/**
 * When the opening logo (index.html) may leave.
 *
 * The logo stays until the first *real* screen is on the page underneath it, so opening
 * the app is one still logo and then the finished screen. It used to leave as soon as the
 * app knew where to go: the patient saw logo, blank white, grey placeholders, then Home.
 *
 *  - `markAppReady()`: a route is on the page (BootReadySignal).
 *  - `holdAppReady()`: what's on the page is only a placeholder (RouteFallback).
 *  - `onAppReady()`: the shell, which removes the logo and the system splash.
 *
 * Purely a UI timing primitive: no data, no auth logic, no network.
 */

/** On a slow network the placeholders may show after this long, rather than a stuck logo. */
export const MAX_HOLD_MS = 2500;

let ready = false;
let routeShown = false;
const holds = new Set<symbol>();
const listeners = new Set<() => void>();

export const isAppReady = () => ready;

const finish = () => {
  if (ready) return;
  ready = true;
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      /* ignore listener errors */
    }
  });
  listeners.clear();
};

const finishIfSettled = () => {
  if (routeShown && holds.size === 0) finish();
};

export const markAppReady = () => {
  if (ready || routeShown) return;
  routeShown = true;
  finishIfSettled();
  if (!ready) setTimeout(finish, MAX_HOLD_MS);
};

/** Keeps the opening logo up while a placeholder is showing. Returns the release. */
export const holdAppReady = () => {
  const hold = Symbol("hold");
  holds.add(hold);
  return () => {
    if (!holds.delete(hold)) return;
    // Checked a moment later: one placeholder is often replaced by the next.
    setTimeout(finishIfSettled, 0);
  };
};

export const onAppReady = (fn: () => void) => {
  if (ready) {
    fn();
    return () => {};
  }
  listeners.add(fn);
  return () => listeners.delete(fn);
};
