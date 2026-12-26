import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Opening the app is one still logo, then the finished first screen. The logo is plain HTML in
// index.html; on Android the system splash shows the same logo at the same size before it.

const read = (file: string) => readFileSync(resolve(__dirname, "../..", file), "utf8");
const indexHtml = read("index.html");
const mainTsx = read("src/main.tsx");
const capacitorConfig = read("capacitor.config.ts");
const styles = read("android/app/src/main/res/values/styles.xml");

describe("the app's launch screen", () => {
  it("shows a logo that never moves: no zoom, heartbeat or glare", () => {
    expect(indexHtml).toContain('id="bl-opening"');
    expect(indexHtml).toContain('src="/src/assets/opening/logo.webp"');
    expect(indexHtml).not.toMatch(/@keyframes/);
    expect(indexHtml).not.toMatch(/animation\s*:/);
    expect(indexHtml).not.toMatch(/transition\s*:(?!\s*opacity)/);
  });

  it("has the name as a picture, so it can't change font while the app loads", () => {
    expect(indexHtml).toContain('src="/src/assets/opening/wordmark.webp"');
    expect(indexHtml).not.toMatch(/<h1/);
  });

  it("fades out once instead of being cut", () => {
    expect(mainTsx).toContain('classList.add("bl-open--leaving")');
    expect(indexHtml).toMatch(/\.bl-open--leaving\s*{[^}]*opacity: 0[^}]*transition: opacity/);
  });

  it("keeps Android's own splash up until the page has drawn the logo", () => {
    // With 0 the splash plugin does nothing at launch, and a white gap showed.
    expect(Number(capacitorConfig.match(/launchShowDuration:\s*(\d+)/)?.[1])).toBeGreaterThan(0);
    expect(capacitorConfig).toMatch(/launchAutoHide:\s*false/);
    expect(indexHtml).toContain('nativePromise("SplashScreen", "hide"');
  });

  it("gives Android's splash the logo rather than an empty picture", () => {
    expect(styles).toContain('name="windowSplashScreenAnimatedIcon">@drawable/splash_logo<');
    expect(existsSync(resolve(__dirname, "../../android/app/src/main/res/drawable-xxhdpi/splash_logo.png"))).toBe(true);
  });
});
