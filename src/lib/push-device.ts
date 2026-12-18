/**
 * This phone's place on the list of phones BloodLyn alerts (push_devices, through
 * register_push_device / unregister_push_device), so alerts such as "It's your turn" reach
 * it even with the app closed and the screen off (the owner, 18 Dec 2026). Signed in, it
 * asks once for permission to show notifications and registers with Firebase; signing out
 * takes it off the list, so a shared phone never shows the last person's alerts. Only in
 * the phone app: the website has no Firebase.
 */
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { supabase } from "@/integrations/supabase/client";

const TOKEN_KEY = "bloodlyn-push-token";
/** The Android channel the server's booking alerts use (_shared/consult-push.ts). */
export const PUSH_CHANNEL = "updates";

let listening = false;

async function saveToken(token: string): Promise<void> {
  const { error } = await supabase.rpc("register_push_device", { _token: token, _platform: Capacitor.getPlatform() });
  if (error) {
    console.warn("Couldn't save this phone for alerts:", error.message);
    return;
  }
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Private mode: signing out can't take it off, but the next sign-in takes it over.
  }
}

/** Signed in on the phone app: ask once for notifications, then put this phone on the list. */
export async function registerPushDevice(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    let permission = await PushNotifications.checkPermissions();
    if (permission.receive === "prompt" || permission.receive === "prompt-with-rationale") {
      permission = await PushNotifications.requestPermissions();
    }
    if (permission.receive !== "granted") return;
    if (Capacitor.getPlatform() === "android") {
      // Sound, and shown on top of the screen: these are about the patient's turn.
      await PushNotifications.createChannel({
        id: PUSH_CHANNEL,
        name: "Booking updates",
        description: "Your turn with the doctor, and other updates on your bookings",
        importance: 4,
        visibility: 1,
        vibration: true,
      });
    }
    if (!listening) {
      listening = true;
      await PushNotifications.addListener("registration", ({ value }) => void saveToken(value));
      await PushNotifications.addListener("registrationError", (err) => console.warn("Firebase registration failed:", err?.error));
    }
    await PushNotifications.register();
  } catch (err) {
    console.warn("Couldn't set up phone alerts:", err);
  }
}

/** Signing out: this phone stops getting this person's alerts. Never blocks signing out for long. */
export async function forgetPushDevice(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  let token: string | null = null;
  try {
    token = localStorage.getItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    return;
  }
  if (!token) return;
  await Promise.race([
    supabase.rpc("unregister_push_device", { _token: token }).then(({ error }) => {
      if (error) console.warn("Couldn't take this phone off the alerts list:", error.message);
    }, () => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 3000)),
  ]);
}

/** Where a tapped alert opens: only a booking of the patient's, never a link from elsewhere. */
export function pushRoute(data: unknown): string | null {
  const route = (data as { route?: unknown } | null | undefined)?.route;
  return typeof route === "string" && /^\/(appointment|tracking)\/[0-9a-f-]{36}$/i.test(route) ? route : null;
}
