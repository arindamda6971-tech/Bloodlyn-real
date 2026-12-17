import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface DoctorDay {
  /** Free times, "10:30 AM", ... */
  slots: string[];
  /** The doctor's own hours that day, "12:00 PM - 4:00 PM", ...: empty when they set none, null from an older directory that doesn't say. */
  hours: string[] | null;
}

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((s): s is string => typeof s === "string") : []);

/**
 * A doctor's free consultation times on one day, from the Partner doctor-directory through
 * BloodLyn's own: the doctor's Consultation Slots (their own hours) in 15-minute times, none
 * sooner than 30 minutes away and none already booked, with the hours they come from. A day
 * the doctor never set has none. create-order checks the picked time again, so a time taken
 * in between is refused there.
 */
export function useDoctorSlots(doctorId: string | undefined, date: string | null) {
  return useQuery<DoctorDay>({
    // Its own name since the hours came with the times: a list saved under the old name can't come back in the wrong shape.
    queryKey: ["doctor-times", doctorId, date],
    enabled: !!doctorId && !!date,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke(
        `doctor-directory?slots_for=${encodeURIComponent(doctorId!)}&date=${date}&_ts=${Date.now()}`,
        { method: "GET" },
      );
      if (error) throw error;
      const body = (data ?? {}) as { slots?: unknown; hours?: unknown };
      return { slots: strings(body.slots), hours: Array.isArray(body.hours) ? strings(body.hours) : null };
    },
    // Other patients take times while this screen is open.
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}
