import { describe, it, expect, vi } from "vitest";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock("@capacitor/local-notifications", () => ({ LocalNotifications: { addListener: vi.fn() } }));
vi.mock("@/contexts/NotificationContext", () => ({ useNotifications: () => ({ markAsRead: vi.fn() }) }));

import { tappedNotificationRoute } from "./NotificationTapHandler";

describe("where a tapped phone alert opens", () => {
  const orderId = "3f2b1c4d-5e6f-4a1b-9c8d-7e6f5a4b3c2d";

  it("opens the booking it is about", () => {
    expect(tappedNotificationRoute({ orderId, orderNumber: "BL-1", notificationId: "n1" })).toBe(`/tracking/${orderId}`);
  });

  it("opens a doctor booking's own page", () => {
    expect(tappedNotificationRoute({ orderId, doctor: true })).toBe(`/appointment/${orderId}`);
  });

  it("opens the notifications list for several updates at once", () => {
    expect(tappedNotificationRoute({ openList: true })).toBe("/notifications");
  });

  it("opens the notifications list for a team announcement", () => {
    expect(tappedNotificationRoute({ announcementId: "a1" })).toBe("/notifications");
  });

  it("leaves the collection-check reminder to its own handler", () => {
    expect(tappedNotificationRoute({ kind: "collection_check", orderId, route: `/tracking/${orderId}` })).toBeNull();
  });

  it("ignores alerts with nothing to open", () => {
    expect(tappedNotificationRoute(undefined)).toBeNull();
    expect(tappedNotificationRoute({ orderId: "not-an-id" })).toBeNull();
  });
});
