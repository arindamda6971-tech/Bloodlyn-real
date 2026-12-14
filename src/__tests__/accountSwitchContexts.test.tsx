import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";

// The saved addresses and the notification list live in memory for the whole visit. When
// the patient signs out, or someone else signs in on the same phone, they must not carry over.

const h = vi.hoisted(() => ({
  auth: { user: { id: "user-1" } as { id: string } | null, supabaseUserId: "user-1" as string | null, loading: false },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => h.auth }));
vi.mock("@/lib/patient-inbox", async () => ({
  ...(await vi.importActual<object>("@/lib/patient-inbox")),
  fetchInbox: async () => [],
  markInboxRead: async () => {},
  subscribeInbox: () => () => {},
}));
vi.mock("@/lib/userLive", () => ({ subscribeUserLive: () => () => {} }));
vi.mock("@/lib/app-announcements", () => ({
  ANNOUNCEMENTS_CACHE_MS: 60_000,
  fetchAnnouncements: async () => [],
  recordAnnouncements: () => ({ fresh: [] }),
}));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock("@capacitor/local-notifications", () => ({
  LocalNotifications: { requestPermissions: vi.fn(), checkPermissions: vi.fn(), schedule: vi.fn() },
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      let owner = "";
      const query = {
        select: () => query,
        eq: (_column: string, value: string) => {
          owner = value;
          return query;
        },
        order: async () => ({
          data:
            owner === "user-1"
              ? [{ id: "a1", user_id: "user-1", address_line1: "12 Station Road", city: "Belda", state: "WB", pincode: "721424", is_default: true }]
              : [],
          error: null,
        }),
      };
      return query;
    },
  },
}));

import { AddressProvider, useAddresses } from "@/contexts/AddressContext";
import { NotificationProvider, useNotifications } from "@/contexts/NotificationContext";

function Addresses() {
  const { addresses, defaultAddressId, loading } = useAddresses();
  return (
    <div>
      <p data-testid="addresses">{loading ? "loading" : addresses.map((a) => a.address).join(" | ") || "none"}</p>
      <p data-testid="default">{defaultAddressId ?? "none"}</p>
    </div>
  );
}

function Bell() {
  const { notifications, addNotification } = useNotifications();
  return (
    <div>
      <p data-testid="notifications">{notifications.map((n) => n.title).join(" | ") || "none"}</p>
      <button onClick={() => addNotification({ title: "Booking BL-1042 confirmed", message: "Collection on Friday.", type: "order" })}>
        add
      </button>
    </div>
  );
}

const signInAs = (id: string | null) => {
  h.auth = { user: id ? { id } : null, supabaseUserId: id, loading: false };
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  signInAs("user-1");
});

describe("addresses follow whoever is signed in", () => {
  it("drops the first account's addresses when they sign out and someone else signs in", async () => {
    const view = render(
      <AddressProvider>
        <Addresses />
      </AddressProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("addresses")).toHaveTextContent("12 Station Road"));
    expect(screen.getByTestId("default")).toHaveTextContent("a1");

    signInAs(null);
    view.rerender(
      <AddressProvider>
        <Addresses />
      </AddressProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("addresses")).toHaveTextContent("none"));
    expect(screen.getByTestId("default")).toHaveTextContent("none");

    signInAs("user-2");
    view.rerender(
      <AddressProvider>
        <Addresses />
      </AddressProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("addresses")).toHaveTextContent("none"));
  });
});

describe("notifications follow whoever is signed in", () => {
  it("clears the list when the patient signs out", async () => {
    const view = render(
      <NotificationProvider>
        <Bell />
      </NotificationProvider>,
    );
    act(() => screen.getByRole("button", { name: "add" }).click());
    expect(screen.getByTestId("notifications")).toHaveTextContent("Booking BL-1042 confirmed");

    signInAs(null);
    view.rerender(
      <NotificationProvider>
        <Bell />
      </NotificationProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("notifications")).toHaveTextContent("none"));
  });

  it("keeps the list when the same patient's session is refreshed", async () => {
    const view = render(
      <NotificationProvider>
        <Bell />
      </NotificationProvider>,
    );
    act(() => screen.getByRole("button", { name: "add" }).click());

    signInAs("user-1"); // a fresh object for the same person
    view.rerender(
      <NotificationProvider>
        <Bell />
      </NotificationProvider>,
    );
    expect(screen.getByTestId("notifications")).toHaveTextContent("Booking BL-1042 confirmed");
  });
});
