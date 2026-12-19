import { lazy, useState, type ComponentType } from "react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyScreen = ComponentType<any>;

export type LazyScreen = AnyScreen & {
  /** Loads the screen's code now. Safe to call many times. */
  preload: () => Promise<unknown>;
};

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
  const Lazy = lazy(() => preload().then(() => ({ default: loaded as AnyScreen })));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Screen = (props: any) => {
    // Chosen once per mount: switching between the two later would remount the screen.
    const [Ready] = useState<AnyScreen | null>(() => loaded);
    return Ready ? <Ready {...props} /> : <Lazy {...props} />;
  };
  return Object.assign(Screen, { preload });
}
