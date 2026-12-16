import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * A doctor's free consultation times on one day ("10:30 AM", ...), from the Partner
 * doctor-directory through BloodLyn's own: the doctor's Consultation Slots in 15-minute
 * times, none sooner than 30 minutes away and none already booked. create-order checks the
 * picked time again, so a time taken in between is refused there.
 */
export function useDoctorSlots(doctorId: string | undefined, date: string | null) {
  return useQuery<string[]>({
    queryKey: ["doctor-slots", doctorId, date],
    enabled: !!doctorId && !!date,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke(
        `doctor-directory?slots_for=${encodeURIComponent(doctorId!)}&date=${date}&_ts=${Date.now()}`,
        { method: "GET" },
      );
      if (error) throw error;
      const slots = (data as { slots?: unknown } | null)?.slots;
      return Array.isArray(slots) ? slots.filter((s): s is string => typeof s === "string") : [];
    },
    // Other patients take times while this screen is open.
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}
