import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

// What the patient meets when the app opens on Home: no wait behind placeholders on a phone
// that has already been told this is a patient account, and the check still runs.

const server = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  roles: [] as { role: string }[],
  answer: null as null | (() => void),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: server.user, loading: false }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () =>
          new Promise((done) => {
            server.answer = () => done({ data: server.roles, error: null });
          }),
      }),
    }),
  },
}));

const open = async () => {
  vi.resetModules(); // a fresh launch: nothing in memory, only what the phone saved
  server.answer = null;
  const { MemoryRouter, Route, Routes } = await import("react-router-dom");
  const { default: ProtectedRoute } = await import("@/components/ProtectedRoute");
  return render(
    <MemoryRouter initialEntries={["/home"]}>
      <Routes>
        <Route path="/home" element={<ProtectedRoute><p>Home</p></ProtectedRoute>} />
        <Route path="/unauthorized" element={<p>Not for this account</p>} />
      </Routes>
    </MemoryRouter>
  );
};

describe("opening the app on Home", () => {
  beforeEach(() => {
    localStorage.clear();
    server.user = { id: "user-1" };
    server.roles = [{ role: "customer" }];
    localStorage.setItem("location_checked_user-1", "true");
  });

  it("waits for the account check only the first time", async () => {
    const first = await open();
    expect(screen.queryByText("Home")).not.toBeInTheDocument();
    server.answer!();
    await screen.findByText("Home");
    first.unmount();

    await open();
    expect(screen.getByText("Home")).toBeInTheDocument(); // before the server has answered
    expect(server.answer).not.toBeNull(); // and it was still asked
  });

  it("still sends an account that has become a lab away, and forgets the old answer", async () => {
    localStorage.setItem("bloodlyn_patient_ok_user-1", "1");
    server.roles = [{ role: "vendor" }];
    await open();
    server.answer!();
    await waitFor(() => expect(screen.getByText("Not for this account")).toBeInTheDocument());
    expect(localStorage.getItem("bloodlyn_patient_ok_user-1")).toBeNull();
  });

  it("doesn't trust another account's answer", async () => {
    localStorage.setItem("bloodlyn_patient_ok_user-2", "1");
    await open();
    expect(screen.queryByText("Home")).not.toBeInTheDocument();
  });
});
