import { describe, it, expect } from "vitest";
import { groupOf, inFilter, notificationLook, notificationTime, notificationTitle } from "@/lib/notification-look";
import type { Notification } from "@/contexts/NotificationContext";

const n = (title: string, type: Notification["type"] = "order", read = false): Notification =>
  ({ id: title, title, message: "", type, read, created_at: new Date().toISOString() });

describe("notification look", () => {
  it("colours each real alert by what it says", () => {
    expect(notificationLook(n("Sorry, your booking was cancelled")).tone).toBe("red");
    expect(notificationLook(n("Your report is ready 📄")).tone).toBe("green");
    expect(notificationLook(n("Lab accepted your booking ✅")).tone).toBe("green");
    expect(notificationLook(n("No sample collector assigned yet")).tone).toBe("amber");
    expect(notificationLook(n("Ravi is running a little late")).tone).toBe("amber");
    expect(notificationLook(n("The lab asks to move your visit")).tone).toBe("amber");
    expect(notificationLook(n("Sample collector assigned 🩺")).tone).toBe("blue");
    expect(notificationLook(n("Your sample collector has changed")).tone).toBe("blue");
    expect(notificationLook(n("New tests added", "announcement")).tone).toBe("violet");
  });

  it("does not read a collector's name as a late warning", () => {
    expect(notificationLook(n("Lateef Khan is on the way 🚗")).tone).toBe("blue");
  });

  it("drops a trailing emoji from the title only", () => {
    expect(notificationTitle("Sample collected 🧪")).toBe("Sample collected");
    expect(notificationTitle("Lab accepted your booking ✅")).toBe("Lab accepted your booking");
    expect(notificationTitle("Booking placed")).toBe("Booking placed");
    expect(notificationTitle("🩸")).toBe("🩸");
  });

  it("filters and groups", () => {
    expect(inFilter(n("Your report is ready 📄"), "reports")).toBe(true);
    expect(inFilter(n("Booking placed", "order", true), "unread")).toBe(false);
    expect(inFilter(n("Hello", "announcement"), "news")).toBe(true);
    const now = new Date(2026, 11, 19, 20, 0);
    expect(groupOf(new Date(2026, 11, 19, 9, 0).toISOString())).toBeTypeOf("string");
    expect(notificationTime(new Date(2026, 11, 14, 9, 0).toISOString(), now)).toBe("Mon");
    expect(notificationTime(new Date(2026, 11, 1, 9, 0).toISOString(), now)).toBe("1 Dec");
    expect(notificationTime("not a date", now)).toBe("");
  });
});
