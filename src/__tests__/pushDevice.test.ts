import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  native: true,
  receive: "prompt" as string,
  listeners: {} as Record<string, (arg: unknown) => void>,
  rpc: vi.fn(async () => ({ error: null })),
  register: vi.fn(async () => undefined),
  createChannel: vi.fn(async () => undefined),
  requestPermissions: vi.fn(async () => ({ receive: "granted" })),
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => h.native, getPlatform: () => (h.native ? "android" : "web") } }));
vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: {
    checkPermissions: async () => ({ receive: h.receive }),
    requestPermissions: h.requestPermissions,
    createChannel: h.createChannel,
    register: h.register,
    addListener: async (event: string, cb: (arg: unknown) => void) => {
      h.listeners[event] = cb;
      return { remove: async () => undefined };
    },
  },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: h.rpc } }));

import { forgetPushDevice, inboxAlertOnPhone, pushRoute, registerPushDevice } from "@/lib/push-device";

const ORDER = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";

describe("this phone on the alerts list", () => {
  beforeEach(() => {
    h.native = true;
    h.receive = "prompt";
    h.rpc.mockClear();
    h.register.mockClear();
    h.requestPermissions.mockClear();
    localStorage.clear();
  });

  it("asks once for notifications, then saves the phone for the person signed in", async () => {
    await registerPushDevice();
    expect(h.requestPermissions).toHaveBeenCalledTimes(1);
    expect(h.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: "updates", importance: 4 }));
    expect(h.register).toHaveBeenCalled();
    h.listeners.registration({ value: "fcm-token-123456789012345" });
    await vi.waitFor(() => expect(h.rpc).toHaveBeenCalledWith("register_push_device", { _token: "fcm-token-123456789012345", _platform: "android" }));
    await vi.waitFor(() => expect(localStorage.getItem("bloodlyn-push-token")).toBe("fcm-token-123456789012345"));
  });

  it("does nothing when notifications are refused, or on the website", async () => {
    h.receive = "denied";
    await registerPushDevice();
    expect(h.register).not.toHaveBeenCalled();
    h.native = false;
    h.receive = "prompt";
    await registerPushDevice();
    expect(h.requestPermissions).not.toHaveBeenCalled();
  });

  it("takes the phone off the list on signing out", async () => {
    localStorage.setItem("bloodlyn-push-token", "fcm-token-123456789012345");
    await forgetPushDevice();
    expect(h.rpc).toHaveBeenCalledWith("unregister_push_device", { _token: "fcm-token-123456789012345" });
    expect(localStorage.getItem("bloodlyn-push-token")).toBeNull();
  });

  it("opens only the patient's own booking from a tapped alert", () => {
    expect(pushRoute({ route: `/appointment/${ORDER}` })).toBe(`/appointment/${ORDER}`);
    expect(pushRoute({ route: "https://evil.example" })).toBeNull();
    expect(pushRoute({ route: "/appointment/../admin" })).toBeNull();
    expect(pushRoute(null)).toBeNull();
  });
});

describe("a booking update shows once on the phone", () => {
  const setHidden = (hidden: boolean) =>
    Object.defineProperty(document, "visibilityState", { value: hidden ? "hidden" : "visible", configurable: true });

  beforeEach(() => {
    h.native = true;
    localStorage.clear();
    localStorage.setItem("bloodlyn-push-token", "tok");
    setHidden(false);
  });

  it("stays quiet for an update Firebase showed while the app was closed", () => {
    expect(inboxAlertOnPhone({ kind: "status", pushed_at: new Date(Date.now() - 60_000).toISOString() })).toBe("shown");
  });

  it("waits while in the background, and shows it in the app when open", () => {
    setHidden(true);
    expect(inboxAlertOnPhone({ kind: "status", pushed_at: null })).toBe("later");
    setHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(inboxAlertOnPhone({ kind: "status", pushed_at: new Date(Date.now() + 1_000).toISOString() })).toBe("ring");
  });

  it("leaves the doctor's call to its own phone alert, and rings where there is none", () => {
    expect(inboxAlertOnPhone({ kind: "consult_time", status: "your_turn", pushed_at: null })).toBe("shown");
    localStorage.clear();
    expect(inboxAlertOnPhone({ kind: "consult_time", status: "your_turn", pushed_at: null })).toBe("ring");
  });

  it("shows it as before without Firebase, or for alerts Firebase doesn't send", () => {
    expect(inboxAlertOnPhone({ kind: "consult_time", pushed_at: new Date(Date.now() - 60_000).toISOString() })).toBe("ring");
    localStorage.clear();
    setHidden(true);
    expect(inboxAlertOnPhone({ kind: "status", pushed_at: null })).toBe("ring");
  });
});
