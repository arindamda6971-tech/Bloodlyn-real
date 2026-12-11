import { describe, expect, it } from "vitest";
import { packageContentsLine, packageContentsOf } from "./package-contents";

describe("package contents line", () => {
  it("names two tests, then +N more", () => {
    expect(packageContentsLine(["CBC", "Lipid Profile", "TSH", "HbA1c"], 4)).toBe("Includes: CBC, Lipid Profile +2 more");
    expect(packageContentsLine(["CBC", "TSH"], 2)).toBe("Includes: CBC, TSH");
  });
  it("falls back to the count, or nothing", () => {
    expect(packageContentsLine([], 5)).toBe("5 tests included");
    expect(packageContentsLine([], null)).toBeNull();
  });
  it("reads a test_packages row", () => {
    expect(packageContentsOf({ included_tests: [{ name: " CBC " }, { name: "" }, null], tests_count: 3 })).toEqual({ names: ["CBC"], testsCount: 3 });
  });
});
