import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { markAppReady } from "@/lib/boot";

/**
 * Marks the app "ready" (lets the opening logo leave) once a real screen is on the
 * page. "/" is not one: it is blank and only decides where to go, and the screen it
 * opens can take a few hundred ms to build on a phone.
 */
const BootReadySignal = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    if (pathname === "/") return;
    const id = requestAnimationFrame(() => requestAnimationFrame(markAppReady));
    // Fallback for WebViews that throttle animation frames during startup.
    const timer = setTimeout(markAppReady, 200);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(timer);
    };
  }, [pathname]);

  return null;
};

export default BootReadySignal;
