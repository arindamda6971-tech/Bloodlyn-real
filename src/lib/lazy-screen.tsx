import { lazy, useState, type ComponentType } from "react";
import { Capacitor } from "@capacitor/core";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyScreen = ComponentType<any>;

export type LazyScreen = AnyScreen & {
  /** Loads the screen's code now. Safe to call many times. */
  preload: () => Promise<unknown>;
};

const RELOADED_AT_KEY = "bl-screen-reloaded-at";
const RELOAD_GAP_MS = 60_000;

/** How browsers say that a screen's file couldn't be fetched. */
const isMissingFile = (error: unknown) =>
  /dynamically imported module|importing a module script failed|unable to preload css/i.test(
    error instanceof Error ? error.message : String(error),
  );

/**
 * Whether to load the page again for a screen that wouldn't open. On the website a new
 * version removes the old files, so a page left open asks for one that is gone. The
 * Android app has its files with it, and with no internet the page wouldn't come back.
 */
export function shouldReloadForScreen(input: {
  error: unknown;
  native: boolean;
  online: boolean;
  /** When the page last reloaded for this, or null. */
  lastReloadAt: number | null;
  now: number;
}): boolean {
  if (input.native || !input.online || !isMissingFile(input.error)) return false;
  return input.lastReloadAt === null || Math.abs(input.now - input.lastReloadAt) >= RELOAD_GAP_MS;
}

/** Reloads the page if that can help. False when it can't, and the error should show as usual. */
function reloadForScreen(error: unknown): boolean {
  try {
    const saved = Number(sessionStorage.getItem(RELOADED_AT_KEY));
    const now = Date.now();
    const reload = shouldReloadForScreen({
      error,
      native: Capacitor.isNativePlatform(),
      online: navigator.onLine !== false,
      lastReloadAt: saved > 0 ? saved : null,
      now,
    });
    if (!reload) return false;
    sessionStorage.setItem(RELOADED_AT_KEY, String(now));
  } catch {
    return false; // Can't note the time, so it could go round and round.
  }
  window.location.reload();
  return true;
}

/**
 * A screen whose code loads just after the app starts instead of with it, so the first
 * open is quicker. RoutePrefetcher preloads every such screen while the phone is idle;
 * once its code is here, the screen renders directly, exactly as an eagerly imported one
 * would, so a page slide never shows a loading state. Opened before that, the route
 * change waits for it (BrowserRouter's v7_startTransition), keeping the current screen
 * on view until the new one is ready to slide in.
 */
export function lazyScreen(load: () => Promise<{ default: AnyScreen }>): LazyScreen {
  let loaded: AnyScreen | null = null;
  let pending: Promise<unknown> | null = null;
  const preload = () =>
    (pending ??= load().then(
      (module) => {
        loaded = module.default;
        return module;
      },
      (error) => {
        pending = null; // A failed download can be tried again.
        throw error;
      },
    ));
  // Only here, where the screen is really opened: a preload that fails stays quiet.
  const Lazy = lazy(() =>
    preload().then(
      () => ({ default: loaded as AnyScreen }),
      (error) => {
        // Never settles: the page is on its way out, so no error screen flashes.
        if (reloadForScreen(error)) return new Promise<{ default: AnyScreen }>(() => {});
        throw error;
      },
    ),
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Screen = (props: any) => {
    // Chosen once per mount: switching between the two later would remount the screen.
    const [Ready] = useState<AnyScreen | null>(() => loaded);
    return Ready ? <Ready {...props} /> : <Lazy {...props} />;
  };
  return Object.assign(Screen, { preload });
}
