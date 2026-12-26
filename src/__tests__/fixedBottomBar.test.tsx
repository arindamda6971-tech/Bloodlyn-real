import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("a screen's fixed bottom bar", () => {
  it("stays on screen: the page around it never becomes what it is fixed to", () => {
    // The browser fixes a bar to the nearest box with one of these, not to the screen.
    // On the scrolling <main> that put "Confirm booking" at the end of a long page.
    const layout = readFileSync("src/components/layout/MobileLayout.tsx", "utf8");
    const main = layout.slice(layout.indexOf("<main"), layout.indexOf("{children}"));
    const styles = main.replace(/\/\/.*$/gm, "");
    expect(styles).not.toMatch(/contain:\s*['"][^'"]*(layout|paint|content|strict)/);
    expect(styles).not.toMatch(/\b(transform|filter|perspective|backdropFilter|willChange):/);
  });
});
