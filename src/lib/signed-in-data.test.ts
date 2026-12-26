import { describe, it, expect, beforeEach } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { persistQueryClient } from "@tanstack/react-query-persist-client";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import {
  DATA_OWNER_KEY,
  QUERY_CACHE_KEY,
  forgetSignedInData,
  forgotSignedInDataThisVisit,
  resetSignedInDataForTests,
  settleDataOwner,
} from "./signed-in-data";

// What the phone keeps about a signed-in patient must go when they sign out, and must never
// be shown to the next person who signs in on the same phone.

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const savedCache = () => localStorage.getItem(QUERY_CACHE_KEY) ?? "";

/** A query client saved to localStorage the way App.tsx saves it. */
async function savedLikeTheApp() {
  const queryClient = new QueryClient();
  const persister = createSyncStoragePersister({ storage: localStorage, key: QUERY_CACHE_KEY, throttleTime: 5 });
  const [unsubscribe, restored] = persistQueryClient({ queryClient: queryClient as unknown as Parameters<typeof persistQueryClient>[0]["queryClient"], persister, maxAge: 60_000, buster: "test" });
  await restored;
  return { queryClient, unsubscribe };
}

function fillThePhone(queryClient?: QueryClient) {
  queryClient?.setQueryData(["reports", "user-1"], [{ id: "r1", test: "HbA1c" }]);
  localStorage.setItem("addresses_fallback", JSON.stringify([{ address: "12 Station Road" }]));
  localStorage.setItem("BloodLyn_cart_items:user-1", JSON.stringify([{ name: "HIV 1 & 2 Antibody" }]));
  localStorage.setItem("bloodlyn_service_pincode_user-1", "721424");
  localStorage.setItem("location_checked_user-1", "true");
  localStorage.setItem("bloodlyn_patient_ok_user-1", "1");
  localStorage.setItem("bloodlyn_support_tickets", JSON.stringify([{ subject: "Report missing" }]));
  sessionStorage.setItem("bloodlyn-patient-details", JSON.stringify({ name: "Rina Das", phone: "9876543210" }));
  sessionStorage.setItem("bloodlyn-order-prescription", "rx-photo");
  // The phone's own settings, not the patient's.
  localStorage.setItem("bloodlyn-theme", "dark");
  localStorage.setItem("bloodlyn-onboarded", "true");
}

const personalLeft = () =>
  [
    "addresses_fallback",
    "BloodLyn_cart_items:user-1",
    "bloodlyn_service_pincode_user-1",
    "location_checked_user-1",
    "bloodlyn_patient_ok_user-1",
    "bloodlyn_support_tickets",
  ].filter((key) => localStorage.getItem(key) !== null);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetSignedInDataForTests();
});

describe("forgetting a signed-out patient", () => {
  it("deleting only the saved copy let the app write the reports straight back (the old sign-out)", async () => {
    const { queryClient, unsubscribe } = await savedLikeTheApp();
    queryClient.setQueryData(["reports", "user-1"], [{ id: "r1", test: "HbA1c" }]);
    await wait(30);
    expect(savedCache()).toContain("HbA1c");

    localStorage.removeItem(QUERY_CACHE_KEY);
    queryClient.setQueryData(["home-banners"], ["Winter offer"]); // anything at all changes
    await wait(30);
    expect(savedCache()).toContain("HbA1c");
    unsubscribe();
  });

  it("clears memory as well as the phone, so nothing is written back", async () => {
    const { queryClient, unsubscribe } = await savedLikeTheApp();
    fillThePhone(queryClient);
    await wait(30);

    forgetSignedInData(queryClient);
    queryClient.setQueryData(["home-banners"], ["Winter offer"]);
    await wait(30);

    expect(queryClient.getQueryData(["reports", "user-1"])).toBeUndefined();
    expect(savedCache()).not.toContain("HbA1c");
    expect(personalLeft()).toEqual([]);
    expect(sessionStorage.getItem("bloodlyn-patient-details")).toBeNull();
    expect(sessionStorage.getItem("bloodlyn-order-prescription")).toBeNull();
    unsubscribe();
  });

  it("keeps the phone's own settings", () => {
    fillThePhone();
    forgetSignedInData();
    expect(localStorage.getItem("bloodlyn-theme")).toBe("dark");
    expect(localStorage.getItem("bloodlyn-onboarded")).toBe("true");
  });
});

describe("whose data the phone holds", () => {
  const cases: Array<{ name: string; owner: string | null; now: string | null; forgets: boolean }> = [
    { name: "signed out", owner: "user-1", now: null, forgets: true },
    { name: "another account signs in", owner: "user-1", now: "user-2", forgets: true },
    { name: "the same account comes back (app opened, token refreshed)", owner: "user-1", now: "user-1", forgets: false },
    { name: "someone signs in after nobody was", owner: "signed-out", now: "user-1", forgets: false },
    { name: "nobody signed in, and the owner was never recorded (before this fix)", owner: null, now: null, forgets: true },
    { name: "someone signed in, and the owner was never recorded (before this fix)", owner: null, now: "user-1", forgets: false },
  ];

  for (const c of cases) {
    it(`${c.name}: ${c.forgets ? "forgets" : "keeps"} it`, () => {
      const queryClient = new QueryClient();
      fillThePhone(queryClient);
      if (c.owner) localStorage.setItem(DATA_OWNER_KEY, c.owner);

      expect(settleDataOwner(c.now, queryClient)).toBe(c.forgets);

      expect(localStorage.getItem(DATA_OWNER_KEY)).toBe(c.now ?? "signed-out");
      expect(personalLeft().length === 0).toBe(c.forgets);
      expect(queryClient.getQueryData(["reports", "user-1"]) === undefined).toBe(c.forgets);
      expect(forgotSignedInDataThisVisit()).toBe(c.forgets);
    });
  }
});
