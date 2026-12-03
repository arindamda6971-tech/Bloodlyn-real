import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The screen shown while the app opens is a still logo: no zoom, heartbeat, glare or fade.
// It is plain HTML in index.html and main.tsx removes it at once when the first page is ready.

const indexHtml = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
const mainTsx = readFileSync(resolve(__dirname, "../main.tsx"), "utf8");

describe("the app's launch screen", () => {
  it("shows the logo and name without any animation", () => {
    expect(indexHtml).toContain('id="bl-opening"');
    expect(indexHtml).toContain('src="/logo.png"');
    expect(indexHtml).not.toMatch(/@keyframes/);
    expect(indexHtml).not.toMatch(/animation\s*:/);
    expect(indexHtml).not.toMatch(/transition\s*:/);
    expect(indexHtml).not.toMatch(/bl-open__shine/);
  });

  it("is removed at once, with no fade", () => {
    expect(mainTsx).toContain('document.getElementById("bl-opening")?.remove()');
    expect(mainTsx).not.toMatch(/opacity/);
  });
});
