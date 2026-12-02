import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Signing out, or the session running out, removes the patient's reports, bookings and
// addresses from the phone, and the next account to sign in never sees them.

type AuthCallback = (event: string, session: { user: Record<string, unknown> } | null) => unknown;
const h = vi.hoisted(() => ({
  cb: null as AuthCallback | null,
  signOutError: null as Error | null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: AuthCallback) => {
        h.cb = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      getSession: () => Promise.resolve({ data: { session: null }, error: null }),
      // Like supabase-js: offline it returns the error and keeps the session.
      signOut: vi.fn(async () => {
        if (h.signOutError) return { error: h.signOutError };
        await h.cb?.("SIGNED_OUT", null);
        return { error: null };
      }),
    },
  },
}));

import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { DATA_OWNER_KEY, resetSignedInDataForTests } from "@/lib/signed-in-data";

const emit = async (event: string, userId: string | null) => {
  await act(async () => {
    await h.cb?.(event, userId ? { user: { id: userId, updated_at: "2026-12-01T00:00:00Z" } } : null);
  });
};

let queryClient: QueryClient;
let seen: string[];

/** Records, on every screen it draws, who is signed in and whether reports are on hand. */
function Screen() {
  const { user, signOut } = useAuth();
  const hasReports = queryClient.getQueryData(["reports"]) !== undefined;
  seen.push(`${user?.id ?? "nobody"}:${hasReports ? "reports" : "none"}`);
  return (
    <div>
      <p data-testid="who">{user?.id ?? "nobody"}</p>
      <button onClick={() => void signOut()}>Sign out</button>
    </div>
  );
}

const open = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Screen />
      </AuthProvider>
    </QueryClientProvider>,
  );

async function signedInWithData(userId = "user-1") {
  open();
  await emit("SIGNED_IN", userId);
  queryClient.setQueryData(["reports"], [{ id: "r1", test: "HbA1c" }]);
  localStorage.setItem("addresses_fallback", JSON.stringify([{ address: "12 Station Road" }]));
  localStorage.setItem("bloodlyn-query-cache", '{"saved":"HbA1c"}');
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetSignedInDataForTests();
  h.signOutError = null;
  queryClient = new QueryClient();
  seen = [];
});

describe("signing out", () => {
  it("removes the patient's data from memory and from the phone", async () => {
    await signedInWithData();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(queryClient.getQueryData(["reports"])).toBeUndefined();
    expect(localStorage.getItem("addresses_fallback")).toBeNull();
    expect(localStorage.getItem("bloodlyn-query-cache")).toBeNull();
    expect(localStorage.getItem(DATA_OWNER_KEY)).toBe("signed-out");
  });

  it("still signs out on this phone, and forgets, when the server can't be reached", async () => {
    await signedInWithData();
    localStorage.setItem("sb-dmfqfswgnfpqeseqswhl-auth-token", '{"access_token":"…"}');
    h.signOutError = new Error("Failed to fetch");

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(localStorage.getItem("sb-dmfqfswgnfpqeseqswhl-auth-token")).toBeNull();
    expect(queryClient.getQueryData(["reports"])).toBeUndefined();
    expect(localStorage.getItem("addresses_fallback")).toBeNull();
  });
});

describe("the account on the phone changes without the sign-out button", () => {
  it("forgets when the session ran out while the app was closed", async () => {
    localStorage.setItem(DATA_OWNER_KEY, "user-1");
    localStorage.setItem("addresses_fallback", JSON.stringify([{ address: "12 Station Road" }]));
    queryClient.setQueryData(["reports"], [{ id: "r1", test: "HbA1c" }]); // put back from the saved cache
    open();

    await emit("INITIAL_SESSION", null);

    expect(queryClient.getQueryData(["reports"])).toBeUndefined();
    expect(localStorage.getItem("addresses_fallback")).toBeNull();
  });

  it("never shows another account the first one's reports, not even for one frame", async () => {
    await signedInWithData("user-1");
    await emit("SIGNED_IN", "user-2");

    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("user-2"));
    expect(seen.filter((s) => s.startsWith("user-2:"))).not.toContain("user-2:reports");
    expect(queryClient.getQueryData(["reports"])).toBeUndefined();
  });

  it("keeps everything when the same patient's session is refreshed", async () => {
    await signedInWithData("user-1");
    await emit("TOKEN_REFRESHED", "user-1");
    await emit("SIGNED_IN", "user-1"); // the app came back to the foreground

    expect(queryClient.getQueryData(["reports"])).toEqual([{ id: "r1", test: "HbA1c" }]);
    expect(localStorage.getItem("addresses_fallback")).not.toBeNull();
  });
});
