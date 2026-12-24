import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";

// With no internet and nothing saved, screens used to say "you have none". They must say
// that loading failed, keep any earlier list, and say "none" only when the database did.
const net = vi.hoisted(() => ({
  mode: "down" as "up" | "down" | "slow",
  /** Rows per table, when up. */
  rows: {} as Record<string, unknown[]>,
  bridge: { success: true, categories: [], tests: [], tickets: [] } as Record<string, unknown>,
  reads: [] as string[],
  user: "user-1",
  /** The database's code for "no such row". */
  noRow: "PGRST116",
}));

vi.mock("@/integrations/supabase/client", () => {
  const never = new Promise<never>(() => undefined);
  const answer = async (table: string, kind: "list" | "one" | "count") => {
    net.reads.push(table);
    if (net.mode === "slow") return never;
    // What supabase-js resolves with when fetch throws; it never rejects.
    if (net.mode === "down") return { data: null, count: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" } };
    const rows = net.rows[table] ?? [];
    if (kind === "count") return { data: null, count: rows.length, error: null };
    if (kind === "list") return { data: rows, count: null, error: null };
    return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: "Cannot coerce the result", code: net.noRow } };
  };
  const from = (table: string) => {
    let kind: "list" | "one" | "count" = "list";
    const b: Record<string, unknown> = {};
    for (const step of ["eq", "in", "not", "is", "order", "limit"]) b[step] = () => b;
    b.select = (_columns: string, options?: { head?: boolean }) => { if (options?.head) kind = "count"; return b; };
    b.single = () => { kind = "one"; return b; };
    b.maybeSingle = b.single;
    b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => answer(table, kind).then(ok, bad);
    return b;
  };
  return {
    supabase: {
      from,
      rpc: async () => ({ data: [], error: null }),
      auth: { getSession: async () => ({ data: { session: { user: { id: net.user } } }, error: null }) },
      functions: {
        invoke: async () => {
          net.reads.push("bridge");
          if (net.mode === "slow") return never;
          if (net.mode === "down") return { data: null, error: { message: "Failed to send a request to the Edge Function" } };
          return { data: net.bridge, error: null };
        },
      },
    },
  };
});
vi.mock("@/hooks/useAuth", () => {
  const users: Record<string, unknown> = {};
  return { useAuth: () => ({ user: (users[net.user] ??= { id: net.user, email: "a@example.com" }), supabaseUserId: net.user, loading: false }) };
});
vi.mock("@/hooks/useRealtimeOrders", () => ({ useRealtimeOrders: () => ({ latestStatus: null }) }));
vi.mock("@/hooks/useLabVisitRequest", () => ({ useLabVisitRequest: () => ({ data: null }) }));
vi.mock("@/hooks/useSessionQueue", () => ({ useSessionQueue: () => ({ data: null }) }));
vi.mock("@/hooks/useLabSlots", () => ({ useLabSlots: () => ({ data: undefined, isLoading: false }) }));
vi.mock("@/lib/userLive", () => ({ subscribeUserLive: () => () => undefined }));
vi.mock("@/hooks/useUserPincode", async () => {
  const area = await import("../../supabase/functions/_shared/service-area");
  return { ...area, useUserPincode: () => ({ pincode: "721424", loading: false }) };
});
vi.mock("@/contexts/CartContext", () => ({ useCart: () => ({ items: [], replaceCart: vi.fn(), clearCart: vi.fn() }) }));
vi.mock("@/contexts/NotificationContext", () => ({ useNotifications: () => ({ unreadCount: 0 }) }));
vi.mock("@/components/layout/MobileLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/layout/ScreenHeader", () => ({ default: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/layout/ZomatoStyleHeader", () => ({ ZomatoStyleHeader: () => null }));
vi.mock("@/components/home/TakeChargeBanner", () => ({ default: () => null }));
vi.mock("@/components/home/OurServices", () => ({ default: () => null }));
vi.mock("@/components/home/HowItWorks", () => ({ default: () => null }));

import AppointmentDetailScreen from "@/pages/AppointmentDetailScreen";
import BookingsScreen from "@/pages/BookingsScreen";
import CategoriesScreen from "@/pages/CategoriesScreen";
import CategoryTestsScreen from "@/pages/CategoryTestsScreen";
import FamilyMembersScreen from "@/pages/FamilyMembersScreen";
import HomeScreen from "@/pages/HomeScreen";
import PackagesScreen from "@/pages/PackagesScreen";
import PartnerLabsScreen from "@/pages/PartnerLabsScreen";
import PrescriptionScreen from "@/pages/PrescriptionScreen";
import ProfileScreen from "@/pages/ProfileScreen";
import ReportsScreen from "@/pages/ReportsScreen";
import ReportViewerScreen from "@/pages/ReportViewerScreen";
import SavedAddressesScreen from "@/pages/SavedAddressesScreen";
import SavedLabsScreen from "@/pages/SavedLabsScreen";
import SupportScreen from "@/pages/SupportScreen";
import TicketDetailScreen from "@/pages/TicketDetailScreen";
import TicketHistoryScreen from "@/pages/TicketHistoryScreen";
import TrackingScreen from "@/pages/TrackingScreen";
import { PrescriptionList } from "@/components/prescriptions/PrescriptionList";
import { SearchScreen } from "@/components/search/SearchScreen";

let client: QueryClient;
const wrap = (ui: ReactElement, path = "/screen/order-1", route = "/screen/:orderId") => (
  <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={route} element={ui} />
        <Route path="*" element={<p>Another screen</p>} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>
);
const show = (ui: ReactElement, path?: string, route?: string) => render(wrap(ui, path, route));
/** Lets every read, retry and state change that is ready finish. */
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const tryAgain = () => fireEvent.click(screen.getByRole("button", { name: "Try again" }));

beforeEach(() => {
  // As in App.tsx, without the wait before the retry.
  client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0, staleTime: 5 * 60 * 1000 } } });
  net.mode = "down";
  net.rows = {};
  net.bridge = { success: true, categories: [], tests: [], tickets: [] };
  net.reads = [];
  net.user = "user-1";
  net.noRow = "PGRST116";
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  onlineManager.setOnline(true);
  client.clear();
  vi.restoreAllMocks();
});

const SCREENS: [name: string, ui: ReactElement, failed: string, none: RegExp][] = [
  ["Partner Labs", <PartnerLabsScreen />, "Couldn't load partner labs", /No labs in your area yet/],
  ["My Orders", <BookingsScreen />, "Couldn't load your orders", /Your Health Journey Starts Here/],
  ["My Reports", <ReportsScreen />, "Couldn't load your reports", /No reports yet/],
  ["Family Members", <FamilyMembersScreen />, "Couldn't load your family members", /No Family Members/],
  ["Saved Addresses", <SavedAddressesScreen />, "Couldn't load your addresses", /No saved addresses yet/],
  ["Saved Labs", <SavedLabsScreen />, "Couldn't load your saved labs", /No saved labs yet/],
  ["Categories", <CategoriesScreen />, "Couldn't load test categories", /No categories found/],
  ["Tracking", <TrackingScreen />, "Couldn't load this order", /Order not found/],
  ["Report", <ReportViewerScreen />, "Couldn't load your report", /Couldn't find this report/],
  ["Prescription", <PrescriptionScreen />, "Couldn't load your prescription", /Prescription not found/],
  ["Prescriptions tab", <PrescriptionList />, "Couldn't load your prescriptions", /No prescriptions yet/],
  ["Support history", <TicketHistoryScreen />, "Couldn't load your support tickets", /No Tickets Found/],
  ["Category tests", <CategoryTestsScreen />, "Couldn't load these tests", /No tests available in this category yet/],
];

describe.each(SCREENS)("%s", (_name, ui, failed, none) => {
  it("says loading failed with no internet, and Try again shows the real answer", async () => {
    show(ui);
    expect(await screen.findByText(failed)).toBeInTheDocument();
    expect(screen.getByText("Check your internet and try again.")).toBeInTheDocument();
    expect(screen.queryByText(none)).toBeNull();

    // The internet is back, and there really is nothing: now it may say so.
    net.mode = "up";
    tryAgain();
    expect(await screen.findByText(none)).toBeInTheDocument();
    expect(screen.queryByText(failed)).toBeNull();
  });

  it("says neither while the first load is only slow", async () => {
    net.mode = "slow";
    show(ui);
    await settle();
    expect(screen.queryByText(failed)).toBeNull();
    expect(screen.queryByText(none)).toBeNull();
  });
});

describe("the phone already knows it is offline", () => {
  // React Query then holds the read back: it is neither loading nor failed.
  it.each([SCREENS[1], SCREENS[2], SCREENS[7]])("%s says loading failed", async (_name, ui, failed, none) => {
    onlineManager.setOnline(false);
    show(ui);
    expect(await screen.findByText(failed)).toBeInTheDocument();
    expect(screen.queryByText(none)).toBeNull();
    expect(net.reads).toEqual([]);
  });
});

describe("numbers are never 0 only because the read failed", () => {
  const tiles = () => ["Bookings", "Reports", "Family", "Saved"].map((label) => screen.getByText(label).previousElementSibling?.textContent);
  const LeaveAndReturn = () => {
    const navigate = useNavigate();
    return <><button onClick={() => navigate("/profile")}>Open Profile again</button><ProfileScreen /></>;
  };

  it("Profile shows dashes, then the numbers when it is opened again", async () => {
    show(<LeaveAndReturn />, "/profile", "/profile");
    expect(tiles()).toEqual(["–", "–", "–", "–"]);
    await settle();
    expect(tiles()).toEqual(["–", "–", "–", "–"]);

    net.mode = "up";
    net.rows = { orders: [{}, {}, {}], family_members: [{ id: "f1", full_name: "Maa" }], favorite_labs: [] };
    fireEvent.click(screen.getByText("Open Profile again"));
    await waitFor(() => expect(tiles()).toEqual(["3", "3", "1", "0"]));
  });

  it("Profile reads each number once when nothing failed", async () => {
    net.mode = "up";
    show(<LeaveAndReturn />, "/profile", "/profile");
    await waitFor(() => expect(tiles()).toEqual(["0", "0", "0", "0"]));
    fireEvent.click(screen.getByText("Open Profile again"));
    await settle();
    expect(net.reads.filter((t) => t === "orders")).toHaveLength(2);
    expect(net.reads.filter((t) => t === "family_members")).toHaveLength(1);
  });

  it("Partner Labs, My Orders and Support history show a dash", async () => {
    const labs = show(<PartnerLabsScreen />);
    await screen.findByText("Couldn't load partner labs");
    for (const label of ["Partner Labs", "Cities", "Home Collection"]) {
      expect(screen.getAllByText(label).some((el) => el.previousElementSibling?.textContent === "–")).toBe(true);
    }
    labs.unmount();
    const orders = show(<BookingsScreen />);
    await screen.findByText("Couldn't load your orders");
    expect(screen.getByRole("button", { name: /Blood Tests/ })).toHaveTextContent("Blood Tests–");
    orders.unmount();
    show(<TicketHistoryScreen />);
    await screen.findByText("Couldn't load your support tickets");
    expect(screen.getByText("– Tickets")).toBeInTheDocument();
  });
});

describe("an earlier good answer stays on screen when a later read fails", () => {
  const order = { id: "order-1", user_id: "user-1", order_number: "HS1", test_name: "Lipid Profile", lab_name: "City Lab", status: "confirmed", total: 209, created_at: "2026-12-20T06:00:00Z" };

  it("My Orders keeps the list, and never asks for the table that doesn't exist", async () => {
    net.mode = "up";
    net.rows = { orders: [order] };
    show(<BookingsScreen />);
    expect(await screen.findByText("Lipid Profile")).toBeInTheDocument();
    expect(net.reads).toEqual(["orders"]);

    net.mode = "down";
    await act(async () => { await client.refetchQueries({ queryKey: ["orders"] }); });
    await settle();
    expect(client.getQueryState(["orders", "user-1"])?.status).toBe("error");
    expect(screen.getByText("Lipid Profile")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your orders")).toBeNull();
  });

  it("Tracking keeps the order", async () => {
    net.mode = "up";
    net.rows = { orders: [order] };
    show(<TrackingScreen />);
    expect(await screen.findByText("Waiting for the lab")).toBeInTheDocument();

    net.mode = "down";
    await act(async () => { await client.refetchQueries({ queryKey: ["order"] }); });
    await settle();
    expect(client.getQueryState(["order", "order-1", "user-1"])?.status).toBe("error");
    expect(screen.getByText("Waiting for the lab")).toBeInTheDocument();
    expect(screen.queryByText("Order not found")).toBeNull();
  });

  it("Partner Labs shows the labs Home already has for this PIN", async () => {
    client.setQueryData(["diagnostic-centers", "721424"], [{ id: "l1", name: "Town Lab", address: "Main Road", city: "Belda", state: "West Bengal", pincode: "721424", is_active: true }]);
    show(<PartnerLabsScreen />);
    expect(await screen.findByText("Town Lab")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load partner labs")).toBeNull();
  });

  it("but never another person's family", async () => {
    net.mode = "up";
    net.rows = { family_members: [{ id: "f1", full_name: "Maa Das", age: "60", gender: "Female", phone: "9000000000", relationship: "Mother" }] };
    const view = show(<FamilyMembersScreen />);
    expect(await screen.findByText("Maa Das")).toBeInTheDocument();
    net.mode = "down";
    net.user = "user-2";
    view.rerender(wrap(<FamilyMembersScreen />));
    expect(await screen.findByText("Couldn't load your family members")).toBeInTheDocument();
    expect(screen.queryByText("Maa Das")).toBeNull();
  });
});

describe("Home, search, appointment and Help & Support", () => {
  it("a link whose id isn't an order id is still \"Order not found\", not an internet problem", async () => {
    net.mode = "up";
    net.noRow = "22P02";
    show(<TrackingScreen />);
    expect(await screen.findByText("Order not found")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load this order")).toBeNull();
  });

  it("Home says the labs couldn't load instead of leaving them out", async () => {
    show(<HomeScreen />);
    expect(await screen.findByText("Couldn't load partner labs")).toBeInTheDocument();
    expect(await screen.findByText("Couldn't load health packages")).toBeInTheDocument();
    expect(screen.queryByText("No health packages yet")).toBeNull();
  });

  it("a search that failed isn't \"No tests found\"", async () => {
    show(<SearchScreen open query="sugar" onQueryChange={vi.fn()} onClose={vi.fn()} onOpenTest={vi.fn()} />);
    expect(await screen.findByText("Couldn't search tests")).toBeInTheDocument();
    expect(screen.queryByText("No tests found")).toBeNull();
    net.mode = "up";
    tryAgain();
    expect(await screen.findByText("No tests found")).toBeInTheDocument();
  });

  it("an appointment that couldn't load isn't \"not found\"", async () => {
    show(<AppointmentDetailScreen />, "/appointment/order-1", "/appointment/:id");
    expect(await screen.findByText("Couldn't load this appointment")).toBeInTheDocument();
    expect(screen.queryByText("Appointment not found")).toBeNull();
    net.mode = "up";
    tryAgain();
    expect(await screen.findByText("Appointment not found")).toBeInTheDocument();
  });

  it("a ticket that couldn't load isn't \"Ticket Not Found\"", async () => {
    show(<TicketDetailScreen />, "/ticket/t-1", "/ticket/:id");
    expect(await screen.findByText("Couldn't load this ticket")).toBeInTheDocument();
    expect(screen.queryByText("Ticket Not Found")).toBeNull();
    Object.assign(net, { mode: "up", bridge: { ticket: { id: "t-1", ticket_number: "T-100", status: "open", subject: "Late report" }, replies: [] } });
    tryAgain();
    expect((await screen.findAllByText(/T-100/)).length).toBeGreaterThan(0);
  });

  it("Health packages knows it is offline", async () => {
    onlineManager.setOnline(false);
    show(<PackagesScreen />);
    expect(await screen.findByText("Couldn't load health packages")).toBeInTheDocument();
    expect(screen.queryByText("No packages here yet")).toBeNull();
  });

  it("Help & Support doesn't say there are no bookings", async () => {
    show(<SupportScreen />);
    await settle();
    for (const button of screen.getAllByRole("button")) {
      if (screen.queryByText("Which order do you need help with?")) break;
      if (/order|booking|report|sample|collect/i.test(button.textContent ?? "")) { fireEvent.click(button); await settle(); }
    }
    expect(await screen.findByText("Couldn't load your bookings")).toBeInTheDocument();
    expect(screen.queryByText("You have no bookings yet.")).toBeNull();
    expect(screen.getByText("My booking is not listed here")).toBeInTheDocument();
  });
});
