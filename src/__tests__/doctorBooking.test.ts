import { describe, it, expect } from "vitest";
import { bookingDayText, bookingDays, fullOn, fullyBooked, nextBookableDay, sessionName, shortHours, slotMinutes } from "@/lib/doctor-booking";
import { pickedConsultAt, pickedSession, sharedReportsFrom } from "../../supabase/functions/_shared/consultBooking";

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

describe("when a doctor can next be booked", () => {
  const now = new Date("2026-12-25T06:00:00Z"); // Friday noon in India
  const next = (doctor: Parameters<typeof nextBookableDay>[0]) => nextBookableDay(doctor, now)?.date ?? null;

  it("skips the days that are full, not only today", () => {
    expect(next({ bookableDates: ["2026-12-26", "2026-12-29"] })).toBe("2026-12-26");
    expect(next({ bookableDates: ["2026-12-26", "2026-12-29"], fullDates: ["2026-12-26"] })).toBe("2026-12-29");
    expect(next({ bookableDates: ["2026-12-25", "2026-12-26"], fullToday: true })).toBe("2026-12-26");
    expect(fullOn({ fullDates: ["2026-12-26"] }, "2026-12-26", now)).toBe(true);
    expect(fullOn({ fullToday: true }, "2026-12-26", now)).toBe(false);
  });

  it("says fully booked only when the days are known and none is left", () => {
    expect(fullyBooked({ bookableDates: ["2026-12-26"], fullDates: ["2026-12-26"] }, now)).toBe(true);
    expect(fullyBooked({ bookableDates: ["2026-12-25"], fullToday: true }, now)).toBe(true);
    expect(fullyBooked({ bookableDates: ["2026-12-26"] }, now)).toBe(false);
    // The doctors' side didn't say which days: every day is offered, as before.
    expect(fullyBooked({ fullToday: true }, now)).toBe(false);
  });
});

describe("the doctor's free times", () => {
  it("reads the labels the Partner directory sends", () => {
    expect(slotMinutes("8:00 AM")).toBe(480);
    expect(slotMinutes("12:15 PM")).toBe(735);
    expect(slotMinutes("12:00 AM")).toBe(0);
    expect(slotMinutes("As soon as possible")).toBeNull();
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

describe("the doctor's online sessions", () => {
  it("reads the session a booking names, however it is spaced", () => {
    expect(pickedSession("8:00 AM - 10:00 AM")).toBe("8:00 AM - 10:00 AM");
    expect(pickedSession(" 7:00 pm–9:00 PM ")).toBe("7:00 PM - 9:00 PM");
    expect(pickedSession("10:30 AM")).toBeNull();
    expect(pickedSession("As soon as possible")).toBeNull();
    expect(pickedSession(null)).toBeNull();
    // A session is not a picked time: its token's time comes from the doctor's side.
    expect(pickedConsultAt("2026-12-18", "8:00 AM - 10:00 AM")).toBeNull();
  });

  it("names a session by when it starts, and shortens its hours", () => {
    expect(sessionName("8:00 AM")).toBe("Morning");
    expect(sessionName("2:00 PM")).toBe("Afternoon");
    expect(sessionName("6:30 PM")).toBe("Evening");
    expect(sessionName("junk")).toBe("Session");
    expect(shortHours("10:30 AM - 1:00 PM")).toBe("10:30 AM – 1 PM");
  });
});
