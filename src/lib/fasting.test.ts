import { describe, expect, it } from "vitest";
import { fastingAdvice, fastingNeeds, needsFasting, needsNightFast, packageFasting, suitsFasting } from "./fasting";
import { FIXED_COLLECTION_SLOTS } from "./lab-slots";

describe("needsFasting", () => {
  it("follows the lab's own setting, whatever the test is called", () => {
    expect(needsFasting({ name: "HAEMOGRAM", fastingRequired: true })).toBe(true);
    expect(needsFasting({ name: "Lipid Profile", fastingRequired: false })).toBe(false);
    expect(needsFasting({ name: "Random Blood Sugar", fastingRequired: false })).toBe(false);
  });

  it("trusts a name that says fasting itself", () => {
    expect(needsFasting({ name: "Glucose Fasting, Fluoride Plasma", fastingRequired: false })).toBe(true);
    expect(needsFasting({ name: "FBS" })).toBe(true);
    expect(needsFasting({ name: "Lipid Profile Maxi (Non-Fasting)" })).toBe(false);
    expect(needsFasting({ name: "Lipid Profile - 3 (Screening : Non - fasting), Serum" })).toBe(false);
  });

  it("guesses only for cholesterol tests, and only while the lab's setting isn't known", () => {
    expect(needsFasting({ name: "Lipid Profile" })).toBe(true);
    expect(needsFasting({ name: "Random Blood Sugar" })).toBe(false);
    expect(needsFasting({ name: "Complete Blood Count" })).toBe(false);
  });
});

describe("fasting words and times", () => {
  it("names the tests", () => {
    const need = (name: string) => ({ name, fastingRequired: true });
    expect(fastingNeeds([need("HAEMOGRAM"), { name: "CBC" }])).toBe("HAEMOGRAM needs an empty stomach");
    expect(fastingNeeds([need("A"), need("B")])).toBe("A and B need an empty stomach");
    expect(fastingNeeds([need("A"), need("B"), need("C"), need("D")])).toBe("A, B and 2 more need an empty stomach");
  });

  it("gives a package's own hours, the longest when they differ, and 10-12 for tests", () => {
    const pack = (name: string, hours: number) => ({ name, ...packageFasting(hours) });
    expect(fastingAdvice([{ name: "FBS" }])).toBe("FBS needs an empty stomach: no food for 10-12 hours before the visit, only water.");
    expect(fastingAdvice([pack("Full Body", 14)])).toMatch(/no food for 14 hours/);
    for (const note of ["Fasting + PP 2 hrs", "No alcohol for 24 hours. Fasting needed.", "Fast 8-10 hrs, water allowed", "Fasting blood and 24 hrs urine"]) {
      const test = [{ name: "FBS", fastingInstruction: note }];
      expect(fastingAdvice(test)).toMatch(/no food for 10-12 hours/);
      expect(needsNightFast(test)).toBe(true);
    }
    expect(fastingAdvice([pack("A", 6), pack("B", 16)])).toMatch(/no food for 16 hours/);
    expect(needsFasting(pack("Heart Care", 0))).toBe(false);
  });

  it("asks for a morning only when the fast takes a night", () => {
    expect(needsNightFast([{ name: "Full Body", ...packageFasting(10) }])).toBe(true);
    expect(needsNightFast([{ name: "Quick Check", ...packageFasting(4) }])).toBe(false);
    expect(needsNightFast([{ name: "CBC" }])).toBe(false);
  });

  it("only takes the morning visits", () => {
    const times = FIXED_COLLECTION_SLOTS.filter(suitsFasting);
    expect(times.length).toBeGreaterThan(0);
    expect(times.length).toBeLessThan(FIXED_COLLECTION_SLOTS.length);
    expect(times.every((slot) => slot.startMinutes < 720)).toBe(true);
  });
});
