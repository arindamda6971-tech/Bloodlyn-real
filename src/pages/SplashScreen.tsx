import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { markAppReady } from "@/lib/boot";

const ONBOARDED_KEY = "bloodlyn-onboarded";
const LEGACY_LAST_ROUTE_KEY = "bloodlyn_last_route";
// A sign-in older than an hour is renewed online first, which with no internet goes on
// trying for half a minute. By then the logo has left, and the screen was blank white.
const SLOW_AFTER_MS = 4500;

/**
 * Silent Auth Gateway for Route "/".
 * Seamlessly resolves destination (/home, /login, or /onboarding)
 * in the background while the still opening logo (index.html) covers the screen. The
 * logo stays until that screen has painted (BootReadySignal), not just been chosen.
 */
const SplashScreen = () => {
  const navigate = useNavigate();
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const resolveDestination = async (): Promise<string> => {
      try {
        const { data } = await supabase.auth.getSession();
        if (data?.session?.user) {
          localStorage.setItem(ONBOARDED_KEY, "1");
          // A fresh launch always opens Home, never the screen left before the
          // app was closed. Older versions saved that screen; drop the leftover.
          localStorage.removeItem(LEGACY_LAST_ROUTE_KEY);
          return "/home";
        }
      } catch {
        /* ignore */
      }
      const onboarded = localStorage.getItem(ONBOARDED_KEY) === "1";
      return onboarded ? "/login" : "/onboarding";
    };

    resolveDestination().then((dest) => {
      if (cancelled) return;
      navigate(dest, { replace: true });
    });

    return () => {
      cancelled = true;
    };
  }, [navigate]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSlow(true);
      markAppReady();
    }, SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="min-h-screen bg-white flex flex-col items-center justify-center w-full md:max-w-[430px] mx-auto select-none">
      {slow && (
        <div role="status" className="px-8 text-center space-y-1.5">
          <p className="text-lg font-semibold text-foreground">This is taking longer than usual</p>
          <p className="text-sm text-muted-foreground">Check your internet connection.</p>
        </div>
      )}
    </div>
  );
};

export default SplashScreen;
