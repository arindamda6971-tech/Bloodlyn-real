import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";

// Every kind of alert reaches the bell, and in a browser it shows once on screen. A switch
// left stuck off used to drop report alerts and hide every pop-up in the app.
const toastSpy = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: toastSpy }));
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
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));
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
  });

  it("keeps a report alert instead of dropping it", async () => {
    render(<NotificationProvider><Bell /></NotificationProvider>);
    await act(async () => {
      await add({ title: "Your report is ready", message: "Tap to view", type: "report" });
    });
    expect(screen.getByText("report: Your report is ready")).toBeInTheDocument();
  });

  it("shows an order alert on screen once in a browser", async () => {
    render(<NotificationProvider><Bell /></NotificationProvider>);
    await act(async () => {
      await add({ title: "Lab accepted your booking", message: "A sample collector will be assigned soon.", type: "order" });
    });
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledWith("Lab accepted your booking", { description: "A sample collector will be assigned soon." });
  });
});
