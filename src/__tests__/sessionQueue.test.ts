import { describe, expect, it } from "vitest";
import { liveTimeOf, queueFrom, queueLine } from "@/lib/session-queue";

const waiting = (extra: object = {}) => queueFrom({ state: "waiting", token: 31, nowSeeing: 22, ahead: 8, likelyAt: "2026-12-18T05:10:00Z", notStarted: false, ...extra });

describe("where a patient stands in the doctor's session", () => {
  it("reads the doctor's side's answer, and nothing else", () => {
    expect(waiting()).toEqual({ state: "waiting", token: 31, nowSeeing: 22, ahead: 8, likelyAt: Date.parse("2026-12-18T05:10:00Z"), notStarted: false });
    expect(queueFrom(null)).toBeNull();
    expect(queueFrom({ state: "lost" })).toBeNull();
    expect(queueFrom({ state: "waiting", nowSeeing: 0, ahead: -2, likelyAt: "soon" })).toMatchObject({ nowSeeing: null, ahead: 0, likelyAt: null });
  });

  it("says who the doctor is seeing and how many are before the patient", () => {
    expect(queueLine(waiting())).toBe("Now seeing token 22. 8 patients before you.");
    expect(queueLine(waiting({ ahead: 1 }))).toBe("Now seeing token 22. 1 patient before you. Keep the app open.");
    expect(queueLine(waiting({ ahead: 0 }))).toBe("Now seeing token 22. You're next. Keep the app open.");
    expect(queueLine(waiting({ nowSeeing: null, notStarted: true }))).toBe("The doctor hasn't started yet. 8 patients before you.");
  });

  it("tells a patient who missed their turn, or whose turn it is", () => {
    expect(queueLine(queueFrom({ state: "not_here", ahead: 3 }))).toMatch(/^You missed your turn\./);
    expect(queueLine(queueFrom({ state: "your_turn" }))).toBe("It's your turn. The Meet link is on its way.");
    expect(queueLine(queueFrom({ state: "done" }))).toBeNull();
  });

  it("follows the live time only while the patient waits", () => {
    expect(liveTimeOf(waiting())).toBe(Date.parse("2026-12-18T05:10:00Z"));
    expect(liveTimeOf(queueFrom({ state: "your_turn", likelyAt: "2026-12-18T05:10:00Z" }))).toBeNull();
    expect(liveTimeOf(null)).toBeNull();
  });
});
