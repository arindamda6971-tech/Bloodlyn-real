import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { subscribeUserLive } from "@/lib/userLive";

export interface Order {
  id: string;
  order_number: string | null;
  status: string | null;
  total: number;
  created_at: string;
  test_name: string | null;
  lab_name: string | null;
  scheduled_date: string | null;
  scheduled_time_slot: string | null;
  patient_name?: string | null;
  /** How many times the patient moved the visit (one is allowed). */
  reschedule_count?: number | null;
  /** Doctor consultations: the Google Meet the doctor opened. */
  meet_link?: string | null;
  /** Doctor consultations: "ended" once the doctor has seen the patient. */
  call_status?: string | null;
  family_members?: {
    full_name: string;
  } | null;
  /** For "Book this test from another lab" when the lab cancelled. */
  vendor_id?: string | null;
  family_member_id?: string | null;
  is_escalated?: boolean | null;
  cancellation_reason?: string | null;
}

export const useOrders = () => {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!user?.id) return;

    return subscribeUserLive("orders", user.id, () => {
      queryClient.invalidateQueries({ queryKey: ["orders", user.id] });
      queryClient.invalidateQueries({ queryKey: ["order-details"] });
    });
  }, [user?.id, queryClient]);

  return useQuery({
    queryKey: ["orders", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      // Read with an expired token and the row rules hide every booking: the answer
      // is an empty list, not an error, and the app would show "no bookings" to
      // someone who has plenty. Make sure the session is current, and fail loudly
      // if it isn't, so this is retried rather than believed.
      const { data: live } = await supabase.auth.getSession();
      if (!live.session) throw new Error("Your session has expired. Please sign in again.");

      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });
      // Same reason: a failed read must not be believed as "no bookings".
      if (error) throw new Error(error.message);
      return (data ?? []) as Order[];
    },
    staleTime: 1000 * 3, // 3s stale time for responsive sync
  });
};
