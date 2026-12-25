import { supabase } from "@/integrations/supabase/client";
import { splitTestNames } from "@/lib/format-tests";
import { simplifyTestName, testNameKey } from "@/utils/simplify-test-name";

export interface BookingToCheck {
  userId: string;
  /** yyyy-mm-dd */
  date: string;
  timeSlot: string;
  patientName: string;
  tests: string[];
}

interface EarlierOrder {
  status?: string | null;
  test_name?: string | null;
  scheduled_time_slot?: string | null;
  special_instructions?: string | null;
}

/** A test's name to show and compare. Home BP and ECG have the lab's name or "(Add-on)" after them. */
const plainTest = (name: string) => {
  if (/^home bp check\b/i.test(name)) return "Home BP Check";
  if (/^(12-lead ecg test|home ecg check)\b/i.test(name)) return "ECG";
  return simplifyTestName(name);
};
const testKey = (name: string) => testNameKey(plainTest(name));

/** Who the order is for: create-order saves "Patient: Asha Roy (Age: 36, …)". */
const patientOf = (order: EarlierOrder) => order.special_instructions?.match(/Patient:\s*([^(|]+)/)?.[1] ?? null;
/** Cut at the same place as above, so "Asha (Mother)" still matches itself. */
const personKey = (name: string) => testNameKey(name.split(/[(|]/)[0]);

/** The tests this patient already has booked for the same time that day. */
export function alreadyBooked(orders: EarlierOrder[], booking: Pick<BookingToCheck, "timeSlot" | "patientName" | "tests">): string[] {
  const booked = new Set(
    orders
      .filter((order) => {
        const patient = patientOf(order);
        return String(order.status ?? "").toLowerCase() !== "cancelled"
          && testNameKey(order.scheduled_time_slot) === testNameKey(booking.timeSlot)
          && patient !== null && personKey(patient) === personKey(booking.patientName);
      })
      // Whole too: a single test's own name may hold a comma.
      .flatMap((order) => [order.test_name ?? "", ...splitTestNames(order.test_name)])
      .map(testKey),
  );
  return [...new Set(booking.tests.filter((test) => booked.has(testKey(test))).map(plainTest))];
}

const WAIT_MS = 4000;

/**
 * Reads the patient's own orders for that day and returns the tests booked twice. Only ever a
 * question: when the read fails or is slow the answer is none, and the booking goes on.
 */
export async function findRepeatBooking(booking: BookingToCheck): Promise<string[]> {
  try {
    const read = supabase
      .from("orders")
      .select("status, test_name, scheduled_time_slot, special_instructions")
      .eq("user_id", booking.userId)
      .eq("scheduled_date", booking.date)
      .then(({ data }) => alreadyBooked((data ?? []) as EarlierOrder[], booking));
    const tooSlow = new Promise<string[]>((done) => setTimeout(() => done([]), WAIT_MS));
    return await Promise.race([read, tooSlow]);
  } catch {
    return [];
  }
}
