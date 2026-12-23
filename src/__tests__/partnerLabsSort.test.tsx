import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";

// The sort icon at the end of the Partner Labs search bar.
const mocks = vi.hoisted(() => ({ labs: [] as unknown[], pincode: "721424" as string | null, from: null as null | { latitude: number; longitude: number } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        order: async () => ({ data: mocks.labs, error: null }),
        eq: () => ({ in: async () => ({ data: [], error: null }) }),
      }),
      table,
    }),
    rpc: async () => ({ data: [], error: null }),
  },
}));
vi.mock("@/hooks/useUserPincode", async () => {
  const area = await import("../../supabase/functions/_shared/service-area");
  return { ...area, useUserPincode: () => ({ pincode: mocks.pincode, loading: false }) };
});
vi.mock("@/hooks/usePatientPoint", () => ({ usePatientPoint: () => mocks.from }));
vi.mock("@/hooks/useLabSlots", () => ({ useLabSlots: () => ({ data: undefined, isLoading: false }) }));
vi.mock("@/lib/haptics", () => ({ hapticSelection: vi.fn(), hapticLight: vi.fn(), hapticMedium: vi.fn() }));
vi.mock("@/components/layout/MobileLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/layout/ScreenHeader", () => ({ default: ({ title }: { title: string }) => <h1>{title}</h1> }));

import PartnerLabsScreen from "@/pages/PartnerLabsScreen";

const HOME = { latitude: 22.0801, longitude: 87.3301 };
const lab = (name: string, over: Record<string, unknown>) => ({
  id: name, vendor_id: `v-${name}`, name, address: "Main Road", city: "Belda", state: "West Bengal", pincode: "721424",
  service_pincodes: ["721424"], rating: 0, reviews_count: 0, is_active: true, home_collection_available: true, available_tests: [], ...over,
});

const Where = () => {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return <><p>{pathname + search}</p><button onClick={() => navigate(-1)}>Back</button></>;
};
const show = () =>
  render(
    <MemoryRouter initialEntries={["/partner-labs"]}>
      <Where />
      <Routes>
        <Route path="/partner-labs" element={<PartnerLabsScreen />} />
        <Route path="/lab/:id" element={<p>Lab page</p>} />
      </Routes>
    </MemoryRouter>,
  );
const names = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const openMenu = async () => {
  fireEvent.keyDown(screen.getByRole("button", { name: /^Sort labs/ }), { key: "Enter" });
  return await screen.findByRole("menu");
};
const pick = async (label: string) => fireEvent.click(within(await openMenu()).getByRole("menuitemradio", { name: new RegExp(label) }));

beforeEach(() => {
  mocks.pincode = "721424";
  mocks.from = HOME;
  mocks.labs = [
    lab("Star Lab", { city: "Jhargram", pincode: "721507", rating: 4.8, reviews_count: 12, latitude: 22.45, longitude: 86.99 }),
    lab("Far Lab", { city: "Jhargram", pincode: "721507" }),
    lab("Town Lab", {}),
    lab("Next Door Lab", { rating: 3, reviews_count: 2, latitude: 22.0811, longitude: 87.3301 }),
  ];
});

describe("Partner Labs: the sort icon in the search bar", () => {
  it("replaces the row of buttons; one tap opens the three choices, Recommended ticked", async () => {
    show();
    await screen.findByText("Town Lab");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByText("Top rated")).toBeNull();
    const menu = await openMenu();
    expect(within(menu).getAllByRole("menuitemradio").map((i) => i.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  });

  it("Nearest and Top rated each put the list in their own order, and say so", async () => {
    show();
    await screen.findByText("Town Lab");
    await pick("Nearest");
    await waitFor(() => expect(names()).toEqual(["Next Door Lab", "Town Lab", "Far Lab", "Star Lab"]));
    expect(screen.getByRole("status")).toHaveTextContent("Showing nearest labs first");
    await pick("Top rated");
    await waitFor(() => expect(names().slice(0, 2)).toEqual(["Star Lab", "Next Door Lab"]));
    expect(screen.getByRole("status")).toHaveTextContent("Showing top rated labs first");
    expect(screen.getByRole("button", { name: "Sort labs. Now: Top rated" })).toBeInTheDocument();
    await pick("Recommended");
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("keeps the order after opening a lab and coming back, and while searching", async () => {
    show();
    await screen.findByText("Town Lab");
    await pick("Top rated");
    fireEvent.click(await screen.findByText("Star Lab"));
    expect(await screen.findByText("Lab page")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Back"));
    await screen.findByText("Town Lab");
    expect(screen.getByText("/partner-labs?sort=rating")).toBeInTheDocument();
    expect(names()[0]).toBe("Star Lab");
    fireEvent.change(screen.getByPlaceholderText("Search labs by name or location..."), { target: { value: "belda" } });
    expect(names()).toEqual(["Next Door Lab", "Town Lab"]);
  });

  it("without an address, Nearest can't be picked and says why", async () => {
    mocks.pincode = null;
    mocks.from = null;
    show();
    await screen.findByText("Town Lab");
    const nearest = within(await openMenu()).getByRole("menuitemradio", { name: /Nearest/ });
    expect(nearest).toHaveAttribute("aria-disabled", "true");
    expect(nearest).toHaveTextContent("Add your address first");
  });
});
