import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const auth = vi.hoisted(() => ({ session: null as unknown, wait: null as null | Promise<void> }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: async () => {
    await auth.wait;
    return { data: { session: auth.session } };
  } } },
}));
vi.mock("@/lib/boot", () => ({ markAppReady: () => {} }));

import SplashScreen from "@/pages/SplashScreen";

const launch = () =>
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<SplashScreen />} />
        <Route path="/home" element={<p>Home</p>} />
        <Route path="/tracking/:id" element={<p>Tracking</p>} />
        <Route path="/login" element={<p>Login</p>} />
        <Route path="/onboarding" element={<p>Onboarding</p>} />
      </Routes>
    </MemoryRouter>
  );

describe("fresh app launch (after the app was closed or killed)", () => {
  beforeEach(() => {
    localStorage.clear();
    auth.wait = null;
  });

  it("opens Home for a signed-in user, not the screen they left", async () => {
    auth.session = { user: { id: "u1" } };
    localStorage.setItem("bloodlyn_last_route", "/tracking/abc"); // left by older versions
    launch();
    await waitFor(() => expect(screen.getByText("Home")).toBeInTheDocument());
    expect(screen.queryByText("Tracking")).not.toBeInTheDocument();
    expect(localStorage.getItem("bloodlyn_last_route")).toBeNull();
  });

  it("still sends signed-out users to login or onboarding", async () => {
    auth.session = null;
    localStorage.setItem("bloodlyn-onboarded", "1");
    launch();
    await waitFor(() => expect(screen.getByText("Login")).toBeInTheDocument());
  });

  it("says so instead of a blank white screen when the sign-in can't be renewed, then opens", async () => {
    let backOnline = () => {};
    auth.wait = new Promise((done) => (backOnline = done));
    auth.session = { user: { id: "u1" } };
    vi.useFakeTimers();
    try {
      launch();
      act(() => void vi.advanceTimersByTime(4000));
      expect(screen.queryByText("Check your internet connection.")).not.toBeInTheDocument();
      act(() => void vi.advanceTimersByTime(1000));
      expect(screen.getByText("Check your internet connection.")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
    backOnline();
    await waitFor(() => expect(screen.getByText("Home")).toBeInTheDocument());
  });

  it("forgets scroll positions from an earlier session", async () => {
    localStorage.setItem("bloodlyn_scroll_offsets", JSON.stringify({ default: 900 }));
    vi.resetModules();
    await import("@/components/ScrollToTop");
    expect(localStorage.getItem("bloodlyn_scroll_offsets")).toBeNull();
  });
});
