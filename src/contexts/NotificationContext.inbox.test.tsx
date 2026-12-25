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
import { inboxRemoved, rememberInboxRemoved } from "@/lib/patient-inbox";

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

  const comeBack = () =>
    act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise((r) => setTimeout(r, 700));
    });

  it("keeps one removed alert removed, leaves the others, and marks it read with the next read", async () => {
    h.rows = [row({}), row({ id: "r2", status: "partner_assigned", dedupe_key: `${ORDER}:partner_assigned`, data: { collector: "aniket karan" } })];
    open();
    await screen.findByText("unread: Lab accepted your booking ✅");
    act(() => ctx.removeNotification(ctx.notifications.find((n) => n.id === "inbox-r1")!));
    expect(ctx.notifications.map((n) => n.id)).toEqual(["inbox-r2"]);
    h.read = [];
    h.alert.mockClear();
    await comeBack();
    expect(ctx.notifications.map((n) => n.id)).toEqual(["inbox-r2"]);
    expect(h.read).toEqual([["r1"]]);
    expect(h.alert).not.toHaveBeenCalled();
  });

  it("brings a removed alert back with Undo, unread as it was", async () => {
    h.rows = [row({}), row({ id: "r2", status: "partner_assigned", dedupe_key: `${ORDER}:partner_assigned`, created_at: minutesAgo(5) })];
    open();
    await screen.findByText("unread: Lab accepted your booking ✅");
    const gone = ctx.notifications.find((n) => n.id === "inbox-r1")!;
    act(() => ctx.removeNotification(gone));
    act(() => ctx.restoreNotification(gone));
    expect(ctx.notifications.map((n) => n.id)).toEqual(["inbox-r2", "inbox-r1"]);
    await comeBack();
    expect(ctx.notifications.map((n) => [n.id, n.read])).toEqual([["inbox-r2", false], ["inbox-r1", false]]);
  });

  it("doesn't bring back from the server an alert that was removed right after it arrived live", async () => {
    open();
    await act(async () => {
      h.live!({ eventType: "UPDATE", new: { id: ORDER, order_number: "BL1001", status: "accepted", lab_name: "Good Lab" } });
    });
    act(() => ctx.removeNotification(ctx.notifications[0]));
    h.rows = [row({})];
    await comeBack();
    expect(ctx.notifications).toEqual([]);
  });

  const consult = { id: ORDER, order_number: "HS1001", test_name: "Video Call with Dr Sen (Rina)", status: "confirmed" };
  const live = (eventType: string, over: Record<string, unknown> = {}) => act(async () => h.live!({ eventType, new: { ...consult, ...over } }));

  it("tells of a doctor booking from the server only, never as an order sent to a lab", async () => {
    open();
    await live("INSERT");
    await live("UPDATE", { consult_token: 3 });
    expect(ctx.notifications).toEqual([]);
    expect(h.alert).not.toHaveBeenCalled();
    h.rows = [row({
      status: "booked",
      dedupe_key: `${ORDER}:booked`,
      data: { ...consult, scheduled_date: null, scheduled_time_slot: "8:00 AM - 8:00 PM", consult_token: 3 },
      created_at: minutesAgo(0),
    })];
    await comeBack();
    expect(ctx.notifications.map((n) => [n.title, n.message, n.data?.doctor])).toEqual([
      ["Doctor appointment booked 🩺", "Dr Sen, 8:00 AM - 8:00 PM. Your token is 3.", true],
    ]);
    expect(h.alert).toHaveBeenCalledTimes(1);
    await comeBack();
    expect(h.alert).toHaveBeenCalledTimes(1);
  });

  it("doesn't also say 'completed' live when the prescription's own alert is coming", async () => {
    open();
    await live("UPDATE", { status: "completed", prescription: { medicines: [] } });
    expect(ctx.notifications).toEqual([]);
  });

  it("still says a lab booking was sent to the lab", async () => {
    open();
    await live("INSERT", { test_name: "Thyroid Profile" });
    expect(ctx.notifications.map((n) => n.title)).toEqual(["Booking placed 🩸"]);
    expect(ctx.notifications[0].message).toContain("sent your booking to the lab");
  });

  it("forgets removed alerts once the bell no longer looks back that far", () => {
    const now = Date.now();
    rememberInboxRemoved("patient-1", "old", now - 9 * 24 * 3600_000);
    rememberInboxRemoved("patient-1", "new", now);
    expect(Object.keys(inboxRemoved("patient-1"))).toEqual(["new"]);
    expect(inboxRemoved("someone-else")).toEqual({});
  });
});
