import { describe, it, expect } from "vitest";
import { rankByReliability } from "./lab-reliability";

describe("Home lab ranking after the app is reopened", () => {
  const labs = [{ id: "a", name: "A", vendor_id: "v1" }, { id: "b", name: "B", vendor_id: "v2" }] as any[];
  it("does not crash when the saved data comes back as a plain {} instead of a Map", () => {
    // JSON turns a Map into {}: this is what the phone's saved copy gives back.
    const restored = JSON.parse(JSON.stringify(new Map([["v1", { missedVisits: 2 }]])));
    expect(() => rankByReliability(labs, restored)).not.toThrow();
    expect(rankByReliability(labs, restored).map((l) => l.id)).toEqual(["a", "b"]);
  });
  it("still ranks with a real Map", () => {
    const map = new Map([["v1", { missedVisits: 2 } as any]]);
    expect(rankByReliability(labs, map).map((l) => l.id)).toEqual(["b", "a"]);
  });
});
