import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

// The sample collector rings while BloodLyn is open, or opened during the ring: the app
// rings on its own screen. (Doctors no longer ring: they set a time, 16 Dec 2026.)

const h = vi.hoisted(() => ({
  orders: [] as unknown[],
  calls: [] as unknown[],
  startRingtone: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "patient-1" } }) }));
vi.mock("@/integrations/supabase/client", () => {
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "order"]) q[m] = () => q;
    q.limit = async () => ({ data: table === "orders" ? h.orders : h.calls, error: null });
    q.update = () => ({ eq: async () => ({ error: null }) });
    return q;
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { from: query, channel: () => channel, removeChannel: () => {}, functions: { invoke: vi.fn() } } };
});
vi.mock("@/lib/ringtone", () => ({ startRingtone: h.startRingtone, stopRingtone: () => {} }));
vi.mock("@/lib/callSignal", () => ({ tellDoctor: vi.fn(async () => true) }));
vi.mock("@/lib/join-consultation", () => ({ joinConsultation: vi.fn(async () => {}) }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false, getPlatform: () => "web" } }));
vi.mock("@capacitor/local-notifications", () => ({ LocalNotifications: { schedule: vi.fn(async () => ({})) } }));

import { CollectionCallListener } from "@/components/CollectionCallListener";

describe("ringing while BloodLyn is open", () => {
  beforeEach(() => {
    h.orders = [];
    h.calls = [];
    h.startRingtone.mockClear();
  });

  it("rings for the sample collector's call", async () => {
    h.calls = [
      {
        id: "7d1c2b3a-0000-4000-8000-000000000001",
        status: "ringing",
        created_at: new Date().toISOString(),
        caller_name: "Ravi",
        lab_name: "Apex Lab",
        direction: "to_patient",
      },
    ];
    render(<CollectionCallListener />);
    expect(await screen.findByText("Your sample collector from Apex Lab is calling")).toBeInTheDocument();
    await waitFor(() => expect(h.startRingtone).toHaveBeenCalled());
  });
});
