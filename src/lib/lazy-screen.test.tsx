import { Component, Suspense, type ReactNode } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lazyScreen, shouldReloadForScreen } from "@/lib/lazy-screen";

const app = vi.hoisted(() => ({ native: false }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => app.native } }));

const gone = new TypeError("Failed to fetch dynamically imported module: https://bloodlyn.in/assets/CartScreen-a1.js");
const NOW = Date.parse("2026-12-24T06:00:00Z");
const base = { error: gone, native: false, online: true, lastReloadAt: null, now: NOW };

describe("a screen's file is missing", () => {
  it("loads the page again on the website, once a minute at most", () => {
    expect(shouldReloadForScreen(base)).toBe(true);
    expect(shouldReloadForScreen({ ...base, lastReloadAt: NOW - 59_000 })).toBe(false);
    expect(shouldReloadForScreen({ ...base, lastReloadAt: NOW - 60_000 })).toBe(true);
  });

  it("never in the Android app, or with no internet", () => {
    expect(shouldReloadForScreen({ ...base, native: true })).toBe(false);
    expect(shouldReloadForScreen({ ...base, online: false })).toBe(false);
  });

  it("knows the other browsers' words for it, and leaves other faults alone", () => {
    for (const message of ["error loading dynamically imported module", "Importing a module script failed.", "Unable to preload CSS for /assets/a.css"]) {
      expect(shouldReloadForScreen({ ...base, error: new Error(message) })).toBe(true);
    }
    expect(shouldReloadForScreen({ ...base, error: new Error("x is not a function") })).toBe(false);
  });
});

class Catch extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? <p>Something went wrong</p> : this.props.children;
  }
}

describe("lazyScreen", () => {
  const reload = vi.fn();
  const realLocation = window.location;
  const open = (Screen: ReturnType<typeof lazyScreen>) =>
    render(<Catch><Suspense fallback={<p>Loading</p>}><Screen /></Suspense></Catch>);

  beforeEach(() => {
    app.native = false;
    sessionStorage.clear();
    reload.mockClear();
    Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, reload } });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    Object.defineProperty(window, "location", { configurable: true, value: realLocation });
    vi.restoreAllMocks();
  });

  it("opens a screen as usual", async () => {
    open(lazyScreen(async () => ({ default: () => <p>Cart</p> })));
    expect(await screen.findByText("Cart")).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once when opened, then shows the usual error if that didn't help", async () => {
    open(lazyScreen(() => Promise.reject(gone)));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Something went wrong")).toBeNull();
    cleanup();

    open(lazyScreen(() => Promise.reject(gone)));
    expect(await screen.findByText("Something went wrong")).toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("doesn't reload for a preload in the background, or in the Android app", async () => {
    const Quiet = lazyScreen(() => Promise.reject(gone));
    await expect(Quiet.preload()).rejects.toBe(gone);
    expect(reload).not.toHaveBeenCalled();

    app.native = true;
    open(Quiet);
    expect(await screen.findByText("Something went wrong")).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });
});
