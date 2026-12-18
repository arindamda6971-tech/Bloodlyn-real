import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { indianMobile } from "../../supabase/functions/_shared/phone";

// A doctor consultation needs a number the doctor can phone if they can't reach the
// patient on Google Meet.

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  profileUpdate: vi.fn(),
  selfPhone: "",
  memberPhone: "",
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: h.invoke },
    from: () => ({
      update: (values: unknown) => ({
        eq: async (_column: string, id: string) => {
          h.profileUpdate(values, id);
          return { error: null };
        },
      }),
    }),
  },
}));
vi.mock("@/hooks/usePlatformFee", () => ({ usePlatformFeeFlat: () => 0 }));
vi.mock("@/hooks/useMyReports", () => ({ useMyReports: () => ({ data: [] }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "patient-1" } }) }));
vi.mock("@/components/layout/MobileLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/hooks/useSelfPatient", () => ({ useSelfPatient: () => ({ name: "Ar", age: "30", gender: "Male", phone: h.selfPhone }) }));
vi.mock("@/hooks/useFamilyMembers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useFamilyMembers")>()),
  useFamilyMembers: () => ({
    members: [{ id: "fm-1", fullName: "Rina", age: "60", gender: "Female", phone: h.memberPhone, relationship: "Mother" }],
    addMember: vi.fn(),
  }),
}));

import BookDoctorScreen, { type BookDoctorState } from "@/pages/BookDoctorScreen";

const booking: BookDoctorState = {
  doctor: {
    id: "3fdc95ff-7f47-4823-a115-c6abcf905041",
    name: "Dr Ar Das",
    specialty: "General Physician",
    experience: 5,
    rating: 0,
    reviews: 0,
    available: true,
    nextSlot: "",
    videoCallFee: 400,
    audioCallFee: 400,
    qualification: "MBBS",
  },
  type: "video",
  specialty: "general",
};

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[{ pathname: "/book-doctor", state: booking }]}>
        <Routes>
          <Route path="/book-doctor" element={<BookDoctorScreen />} />
          <Route path="/appointment/:id" element={<p>appointment page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const phoneBox = () => screen.getByLabelText("Phone number for the doctor") as HTMLInputElement;
const sentBody = () => h.invoke.mock.calls.find(([name]) => name === "create-order")![1].body;

beforeEach(() => {
  h.invoke.mockReset();
  // The doctor has an open morning session every day; a booking picks it.
  h.invoke.mockImplementation(async (name: string) =>
    name.startsWith("doctor-directory?")
      ? { data: { sessions: [{ label: "8:00 AM - 10:00 AM", starts: "8:00 AM", ends: "10:00 AM", capacity: 12, left: 5, open: true }] }, error: null }
      : { data: { orderId: "order-9" }, error: null },
  );
  h.profileUpdate.mockReset();
  h.selfPhone = "";
  h.memberPhone = "";
});

describe("the phone number for the doctor", () => {
  it("is required: without one, nothing is booked", async () => {
    open();
    expect(phoneBox().value).toBe("");
    fireEvent.click(await screen.findByRole("radio", { name: /Morning/ }));
    fireEvent.click(screen.getByText("Confirm booking"));
    expect(await screen.findByText("Enter a 10-digit mobile number.")).toBeInTheDocument();
    expect(h.invoke.mock.calls.filter(([name]) => name === "create-order")).toHaveLength(0);
  });

  it("books with the number typed, and keeps it on the profile for next time", async () => {
    open();
    fireEvent.change(phoneBox(), { target: { value: "+91 98765 43210" } });
    fireEvent.click(await screen.findByRole("radio", { name: /Morning/ }));
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().patientPhone).toBe("9876543210");
    await waitFor(() => expect(h.profileUpdate).toHaveBeenCalledWith({ phone: "9876543210" }, "patient-1"));
  });

  it("is filled in from the profile, and not saved again", async () => {
    h.selfPhone = "9000000000";
    open();
    expect(phoneBox().value).toBe("9000000000");
    fireEvent.click(await screen.findByRole("radio", { name: /Morning/ }));
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().patientPhone).toBe("9000000000");
    expect(h.profileUpdate).not.toHaveBeenCalled();
  });

  it("uses the account holder's number for a family member who has none", async () => {
    h.selfPhone = "9000000000";
    open();
    fireEvent.click(screen.getByRole("button", { name: /Rina/ }));
    expect(phoneBox().value).toBe("9000000000");
    fireEvent.click(await screen.findByRole("radio", { name: /Morning/ }));
    fireEvent.click(screen.getByText("Confirm booking"));
    await screen.findByText("appointment page");
    expect(sentBody().patientName).toBe("Rina");
    expect(sentBody().patientPhone).toBe("9000000000");
  });

  it("uses the family member's own number when they have one", () => {
    h.selfPhone = "9000000000";
    h.memberPhone = "9111111111";
    open();
    fireEvent.click(screen.getByRole("button", { name: /Rina/ }));
    expect(phoneBox().value).toBe("9111111111");
  });
});

describe("what counts as a mobile number", () => {
  it("accepts the ways people type one", () => {
    expect(indianMobile("9876543210")).toBe("9876543210");
    expect(indianMobile("+91 98765 43210")).toBe("9876543210");
    expect(indianMobile("098765-43210")).toBe("9876543210");
  });

  it("refuses what isn't a mobile number", () => {
    expect(indianMobile("")).toBeNull();
    expect(indianMobile("12345")).toBeNull();
    expect(indianMobile("0332 4567890")).toBeNull(); // a landline
    expect(indianMobile("5876543210")).toBeNull();
    expect(indianMobile(null)).toBeNull();
  });
});

it("create-order refuses a doctor booking without a mobile number", () => {
  const source = readFileSync(resolve(__dirname, "../../supabase/functions/create-order/index.ts"), "utf8");
  expect(source).toContain('import { indianMobile } from "../_shared/phone.ts"');
  expect(source).toMatch(/if \(doctorItem\) \{\s*\/\/[^\n]*\n[^\n]*\n\s*if \(!indianMobile\(patientPhone\)\)/);
  expect(source).toContain('code: "phone_required"');
});
