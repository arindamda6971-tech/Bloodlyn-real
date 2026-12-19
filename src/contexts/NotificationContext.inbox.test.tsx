import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";

// Updates that happened while the app was closed are waiting in the bell, with one ring.
const h = vi.hoisted(() => ({
  rows: [] as any[],
  fail: false,
  toast: vi.fn(),
  alert: vi.fn(async () => {}),
  read: [] as string[][],
  live: null as null | ((payload: any) => void),
}));
vi.mock("sonner", () => ({ toast: h.toast }));
// The ring is the phone's own notification (none of these may pop up inside the app).
vi.mock("@/lib/phone-alert", () => ({ showPhoneAlert: h.alert }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "patient-1" } }) }));
vi.mock("@/lib/userLive", () => ({
  subscribeUserLive: (_t: string, _u: string, listener: (p: any) => void) => {
    h.live = listener;
    return () => {};
  },
}));
vi.mock("@/lib/app-announcements", () => ({
  ANNOUNCEMENTS_CACHE_MS: 300_000,
  fetchAnnouncements: async () => [],
  recordAnnouncements: () => ({ fresh: [], all: [] }),
}));
vi.mock("@/lib/patient-inbox", async () => {
  const actual = await vi.importActual<typeof import("@/lib/patient-inbox")>("@/lib/patient-inbox");
  return {
    ...actual,
    fetchInbox: async () => {
      if (h.fail) throw new Error("offline");
      return h.rows;
    },
    markInboxRead: async (ids: string[]) => {
      h.read.push(ids);
    },
    subscribeInbox: () => () => {},
  };
});
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor/local-notifications", () => ({
  LocalNotifications: { requestPermissions: vi.fn(), checkPermissions: vi.fn(), schedule: vi.fn() },
}));

import { NotificationProvider, useNotifications } from "./NotificationContext";

const ORDER = "3f2b1c4d-5e6f-4a1b-9c8d-7e6f5a4b3c2d";
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const row = (over: Record<string, unknown>) => ({
  id: "r1",
  order_id: ORDER,
  kind: "status",
  status: "accepted",
  data: { order_number: "BL1001", lab_name: "Good Lab" },
  dedupe_key: `${ORDER}:accepted`,
  read_at: null,
  created_at: minutesAgo(30),
  ...over,
});

let ctx: ReturnType<typeof useNotifications>;
function Bell() {
  ctx = useNotifications();
  return (
    <ul>
      {ctx.notifications.map((n) => (
        <li key={n.id}>
          {n.read ? "read" : "unread"}: {n.title}
        </li>
      ))}
    </ul>
  );
}
const open = () => render(<NotificationProvider><Bell /></NotificationProvider>);

describe("the patient's inbox", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    h.rows = [];
    h.fail = false;
    h.toast.mockReset();
    h.alert.mockClear();
    h.read = [];
  });

  it("shows what happened while the app was closed, with one ring for several", async () => {
    h.rows = [
      row({ id: "r2", status: "partner_assigned", dedupe_key: `${ORDER}:partner_assigned`, data: { collector: "aniket karan" }, created_at: minutesAgo(5) }),
      row({}),
    ];
    open();
    expect(await screen.findByText("unread: Sample collector assigned 🩺")).toBeInTheDocument();
    expect(screen.getByText("unread: Lab accepted your booking ✅")).toBeInTheDocument();
    expect(h.alert).toHaveBeenCalledTimes(1);
    expect(h.alert).toHaveBeenCalledWith("2 updates on your bookings", expect.anything(), expect.anything());
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("doesn't ring again for an update already heard live, and keeps one copy of it", async () => {
    open();
    await act(async () => {
      h.live!({ eventType: "UPDATE", new: { id: ORDER, order_number: "BL1001", status: "accepted", lab_name: "Good Lab" } });
    });
    expect(h.alert).toHaveBeenCalledTimes(1); // the live alert
    h.rows = [row({})];
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise((r) => setTimeout(r, 700));
    });
    await waitFor(() => expect(ctx.notifications.map((n) => n.id)).toEqual(["inbox-r1"]));
    expect(h.alert).toHaveBeenCalledTimes(1);
  });

  it("keeps alerts read on another phone read, and doesn't ring for them", async () => {
    h.rows = [row({ read_at: minutesAgo(10) })];
    open();
    expect(await screen.findByText("read: Lab accepted your booking ✅")).toBeInTheDocument();
    expect(h.alert).not.toHaveBeenCalled();
  });

  it("puts older updates in the bell without ringing", async () => {
    h.rows = [row({ created_at: minutesAgo(26 * 60) })];
    open();
    expect(await screen.findByText("unread: Lab accepted your booking ✅")).toBeInTheDocument();
    expect(h.alert).not.toHaveBeenCalled();
  });

  it("keeps what the bell shows when the inbox can't be read", async () => {
    h.fail = true;
    open();
    await act(async () => {
      await ctx.addNotification({ title: "Kept", message: "still here", type: "order" });
    });
    expect(screen.getByText("unread: Kept")).toBeInTheDocument();
  });

  it("marks an alert read on the server when it is read here", async () => {
    h.rows = [row({})];
    open();
    await screen.findByText("unread: Lab accepted your booking ✅");
    act(() => ctx.markAsRead("inbox-r1"));
    expect(h.read).toContainEqual(["r1"]);
  });

  it("keeps cleared alerts cleared", async () => {
    h.rows = [row({})];
    open();
    await screen.findByText("unread: Lab accepted your booking ✅");
    act(() => ctx.clearNotifications());
    expect(ctx.notifications).toEqual([]);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise((r) => setTimeout(r, 700));
    });
    expect(ctx.notifications).toEqual([]);
  });
});
