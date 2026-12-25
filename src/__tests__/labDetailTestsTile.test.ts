import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("lab page Tests tile", () => {
  const source = readFileSync("src/pages/LabDetailScreen.tsx", "utf8");

  it("shows every test instead of filtering to a fixed category name", () => {
    // Labs name their own categories, so "Blood Tests" matched nothing and emptied the list.
    expect(source).not.toContain('setSelectedCategory("Blood Tests")');
  });

  it("ignores a category the current tab doesn't have", () => {
    expect(source).toContain("availableCategories.includes(selectedCategory)");
    expect(source).toContain("activeCategory ? test.category === activeCategory : true");
  });
});

describe("lab page, what can be booked", () => {
  const source = readFileSync("src/pages/LabDetailScreen.tsx", "utf8");

  it("names the cart's own lab in the cart bar, not the lab being looked at", () => {
    expect(source).toContain("{currentLabName || lab.name}");
  });

  it("stops BP and ECG too at a lab that is closed, not only at one out of the area", () => {
    expect(source).not.toContain("disabled={isOutOfArea}");
    expect(source.match(/disabled=\{cannotBook\}/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
