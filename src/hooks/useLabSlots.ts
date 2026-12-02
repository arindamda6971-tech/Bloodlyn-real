import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface LabDaySchedule {
  is_open: boolean;
  slots: string[];
  slotCapacities: Record<string, number | null>;
}

export interface SlotCapacityAvailability {
  capacity: number | null;
  booked: number;
  remaining: number | null;
}

export type LabSlotsByDay = Record<number, LabDaySchedule>;

export interface LabSlotsResult {
  byDay: LabSlotsByDay;
  availabilityByDate: Record<string, Record<string, SlotCapacityAvailability>>;
  /** true when the Partner dashboard has a real schedule for this lab */
  hasSchedule: boolean;
}

/**
 * Reads the lab's real schedule (day_of_week / is_open / slots) straight from the
 * Partner project via the `lab-slots` edge function. No fabricated fallback slots:
 * if the Partner dashboard has no schedule for a day, that day is closed.
 */
export function useLabSlots(labUserId: string | null | undefined, days = 3) {
  return useQuery<LabSlotsResult>({
    queryKey: ["lab-slots", labUserId, days],
    enabled: !!labUserId,
    // Bookings consume places immediately. Never treat a previously viewed count
    // as fresh, including when the booking screen was kept mounted under checkout.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    queryFn: async () => {
      // Free places are counted for `days` days from today (booking 3, rescheduling 8).
      const { data, error } = await supabase.functions.invoke("lab-slots", {
        body: { lab_user_id: labUserId, days },
      });
      if (error) throw error;

      const rows: Array<{ day_of_week: number; is_open: boolean; slots: string[] | null; slot_capacities?: Record<string, number> | null }> =
        Array.isArray(data?.rows) ? data.rows : [];

      const byDay: LabSlotsByDay = {};
      rows.forEach((r) => {
        if (typeof r?.day_of_week !== "number") return;
        byDay[r.day_of_week] = {
          is_open: !!r.is_open,
          slots: Array.isArray(r.slots) ? r.slots.filter((s) => typeof s === "string") : [],
          slotCapacities: r.slot_capacities && typeof r.slot_capacities === "object" ? r.slot_capacities : {},
        };
      });

      const availabilityByDate = data?.availability_by_date && typeof data.availability_by_date === "object"
        ? data.availability_by_date as Record<string, Record<string, SlotCapacityAvailability>>
        : {};
      return { byDay, availabilityByDate, hasSchedule: rows.length > 0 };
    },
  });
}
