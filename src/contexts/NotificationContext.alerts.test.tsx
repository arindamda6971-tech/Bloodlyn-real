import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";

// Every kind of alert reaches the bell, and on the phone it is one real notification, never
// a pop-up inside the app. A switch left stuck off used to drop report alerts.
const toastSpy = vi.hoisted(() => vi.fn());
const phone = vi.hoisted(() => ({ native: true, alert: vi.fn(async () => {}) }));
vi.mock("sonner", () => ({ toast: toastSpy }));
vi.mock("@/lib/phone-alert", () => ({ showPhoneAlert: phone.alert }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "patient-1" } }) }));
vi.mock("@/lib/patient-inbox", async () => ({
  ...(await vi.importActual<object>("@/lib/patient-inbox")),
  fetchInbox: async () => [],
  markInboxRead: async () => {},
  subscribeInbox: () => () => {},
}));
vi.mock("@/lib/userLive", () => ({ subscribeUserLive: () => () => {} }));
vi.mock("@/lib/app-announcements", () => ({
  ANNOUNCEMENTS_CACHE_MS: 300_000,
  fetchAnnouncements: async () => [],
  recordAnnouncements: () => ({ fresh: [], all: [] }),
}));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => phone.native } }));
vi.mock("@capacitor/local-notifications", () => ({
  LocalNotifications: { requestPermissions: vi.fn(), checkPermissions: vi.fn(), schedule: vi.fn() },
}));

import { NotificationProvider, useNotifications } from "./NotificationContext";

let add: ReturnType<typeof useNotifications>["addNotification"];
function Bell() {
  const ctx = useNotifications();
  add = ctx.addNotification;
  return (
    <ul>
      {ctx.notifications.map((n) => (
        <li key={n.id}>{n.type}: {n.title}</li>
      ))}
    </ul>
  );
}

describe("patient alerts", () => {
  beforeEach(() => {
    sessionStorage.clear();
    toastSpy.mockReset();
    phone.alert.mockClear();
    phone.native = true;
  });

  it("keeps a report alert instead of dropping it", async () => {
    render(<NotificationProvider><Bell /></NotificationProvider>);
    await act(async () => {
      await add({ title: "Your report is ready", message: "Tap to view", type: "report" });
    });
    expect(screen.getByText("report: Your report is ready")).toBeInTheDocument();
  });

  it("shows an order alert once as a phone notification, with no pop-up in the app", async () => {
    render(<NotificationProvider><Bell /></NotificationProvider>);
    await act(async () => {
      await add({ title: "Lab accepted your booking", message: "A sample collector will be assigned soon.", type: "order" });
    });
    expect(phone.alert).toHaveBeenCalledTimes(1);
    expect(phone.alert).toHaveBeenCalledWith("Lab accepted your booking", "A sample collector will be assigned soon.", expect.objectContaining({ notificationId: expect.any(String) }));
    expect(toastSpy).not.toHaveBeenCalled();
  });

  it("in a browser puts the alert in the bell without a pop-up", async () => {
    phone.native = false;
    render(<NotificationProvider><Bell /></NotificationProvider>);
    await act(async () => {
      await add({ title: "Lab accepted your booking", message: "A sample collector will be assigned soon.", type: "order" });
    });
    expect(screen.getByText("order: Lab accepted your booking")).toBeInTheDocument();
    expect(toastSpy).not.toHaveBeenCalled();
    expect(phone.alert).not.toHaveBeenCalled();
  });
});
