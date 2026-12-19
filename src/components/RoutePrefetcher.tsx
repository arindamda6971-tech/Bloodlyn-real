import { useEffect } from "react";
import { PRELOAD_ORDER } from "@/lazy-screens";

/** After the first screen is up, how long to wait before loading the rest. */
const START_AFTER_MS = 700;

/**
 * Loads every screen that isn't part of the app's first load (lazy-screens.ts), one per
 * idle moment so scrolling and taps stay smooth meanwhile. Once loaded, a screen renders
 * directly and its page slide never shows a loading state.
 */
const RoutePrefetcher = () => {
  useEffect(() => {
    let stopped = false;
    const whenIdle = (run: () => void) => {
      if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 1500 });
      else setTimeout(run, 50);
    };
    const loadFrom = (i: number) => {
      if (stopped || i >= PRELOAD_ORDER.length) return;
      whenIdle(() => {
        if (stopped) return;
        PRELOAD_ORDER[i]
          .preload()
          .catch(() => undefined) // Offline on the website: it loads when opened instead.
          .finally(() => loadFrom(i + 1));
      });
    };
    const timer = setTimeout(() => loadFrom(0), START_AFTER_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  return null;
};

export default RoutePrefetcher;
