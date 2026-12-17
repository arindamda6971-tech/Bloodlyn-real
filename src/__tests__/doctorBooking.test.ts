import { describe, it, expect } from "vitest";
import { bookingDayText, bookingDays, slotGroups, slotMinutes } from "@/lib/doctor-booking";
import { pickedConsultAt, sharedReportsFrom } from "../../supabase/functions/_shared/consultBooking";

describe("doctor booking days", () => {
  it("offers today and the next six days, in India time", () => {
    // 2026-11-11 20:00 UTC is 1:30 AM on Nov 12 in India.
    const days = bookingDays(new Date("2026-11-11T20:00:00Z"));
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({ date: "2026-11-12", top: "Today", day: "12", month: "Nov" });
    expect(days[1].top).toBe("Tomorrow");
    expect(days[2]).toMatchObject({ date: "2026-11-14", top: "Sat" });
    expect(days[6].date).toBe("2026-11-18");
    expect(bookingDayText(days[0])).toBe("Today");
    expect(bookingDayText(days[2])).toBe("Sat, 14 Nov");
  });
});

describe("the doctor's free times", () => {
  it("reads the labels the Partner directory sends", () => {
    expect(slotMinutes("8:00 AM")).toBe(480);
    expect(slotMinutes("12:15 PM")).toBe(735);
    expect(slotMinutes("12:00 AM")).toBe(0);
    expect(slotMinutes("As soon as possible")).toBeNull();
  });

  it("splits them into morning, afternoon and evening", () => {
    expect(slotGroups(["8:00 AM", "11:45 AM", "12:00 PM", "3:45 PM", "4:00 PM", "7:45 PM", "junk"])).toEqual({
      morning: ["8:00 AM", "11:45 AM"],
      afternoon: ["12:00 PM", "3:45 PM"],
      evening: ["4:00 PM", "7:45 PM"],
    });
  });
});

describe("a picked consultation time (create-order)", () => {
  it("is that time on that day in India", () => {
    expect(pickedConsultAt("2026-12-18", "10:30 AM")).toBe("2026-12-18T10:30:00+05:30");
    expect(pickedConsultAt("2026-12-18", "12:00 PM")).toBe("2026-12-18T12:00:00+05:30");
    expect(pickedConsultAt("2026-12-18", "12:15 AM")).toBe("2026-12-18T00:15:00+05:30");
    expect(pickedConsultAt("2026-12-18", "7:45 PM")).toBe("2026-12-18T19:45:00+05:30");
  });

  it("is no time for as soon as possible, older wording or nonsense", () => {
    expect(pickedConsultAt("2026-12-18", "As soon as possible")).toBeNull();
    expect(pickedConsultAt("2026-12-18", "Any time that day")).toBeNull();
    expect(pickedConsultAt("2026-12-18", "Morning (6 AM - 8 AM)")).toBeNull();
    expect(pickedConsultAt("2026-12-18", "13:30 PM")).toBeNull();
    expect(pickedConsultAt("18-12-2026", "10:30 AM")).toBeNull();
    expect(pickedConsultAt(null, "10:30 AM")).toBeNull();
  });
});

describe("reports shared with the doctor (create-order)", () => {
  const rows = [
    { id: "a", test_name: "CBC", lab_name: "City Lab", updated_at: "2026-12-10T05:00:00Z", report_url: "https://x.supabase.co/storage/v1/object/sign/lab-reports/a.pdf?token=t" },
    { id: "b", test_name: null, lab_name: null, updated_at: null, report_url: "https://files.example.com/b.pdf" },
    { id: "c", test_name: "Lipid", lab_name: "City Lab", updated_at: null, report_url: "http://insecure/c.pdf" },
  ];

  it("keeps the patient's own reports with a file, in the order picked", () => {
    expect(sharedReportsFrom(rows, ["b", "a", "a", "someone-else"])).toEqual([
      { id: "b", title: "Lab report", lab: null, date: null, url: "https://files.example.com/b.pdf" },
      { id: "a", title: "CBC", lab: "City Lab", date: "2026-12-10T05:00:00Z", url: rows[0].report_url },
    ]);
  });

  it("drops a link that isn't https, and sends at most five", () => {
    expect(sharedReportsFrom(rows, ["c"])).toEqual([]);
    const many = Array.from({ length: 7 }, (_, i) => ({ id: String(i), report_url: `https://r/${i}.pdf` }));
    expect(sharedReportsFrom(many, many.map((r) => r.id))).toHaveLength(5);
  });
});

describe("the doctor's times under their own hours", () => {
  it("groups free times under the hours the doctor set, leaving out hours with none free", async () => {
    const { timeGroups, shortHours } = await import("@/lib/doctor-booking");
    const slots = ["12:00 PM", "12:15 PM", "3:45 PM", "5:00 PM", "9:00 PM"];
    expect(timeGroups(slots, ["12:00 PM - 4:00 PM", "5:00 PM - 8:00 PM", "8:00 AM - 9:00 AM"])).toEqual([
      { key: "12:00 PM - 4:00 PM", label: "12 PM – 4 PM", slots: ["12:00 PM", "12:15 PM", "3:45 PM"] },
      { key: "5:00 PM - 8:00 PM", label: "5 PM – 8 PM", slots: ["5:00 PM"] },
    ]);
    expect(shortHours("10:30 AM - 1:00 PM")).toBe("10:30 AM – 1 PM");
  });

  it("falls back to morning, afternoon and evening when the hours aren't known", async () => {
    const { timeGroups } = await import("@/lib/doctor-booking");
    expect(timeGroups(["9:00 AM", "5:00 PM"], []).map((g) => [g.label, g.slots])).toEqual([
      ["Morning", ["9:00 AM"]],
      ["Evening", ["5:00 PM"]],
    ]);
  });
});
