import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export interface ReportOrder {
  id: string;
  test_name: string | null;
  report_url: string | null;
  status: string | null;
  lab_name: string | null;
  updated_at: string;
  order_number: string | null;
  scheduled_date: string | null;
  scheduled_time_slot?: string | null;
  total?: number;
  payment_method?: string | null;
  family_member_id?: string | null;
  family_members?: { full_name: string } | null;
}

/**
 * The signed-in person's lab reports (orders the lab has sent a report for), newest
 * first, with whose report each is. My Reports lists them; a doctor booking offers them
 * to share with the doctor; a doctor booking's page names the ones shared (`enabled`
 * false skips the read where none were).
 */
export function useMyReports(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["reports", user?.id],
    queryFn: async () => {
      if (!user) return [];
      // Ask with an expired token and the row rules simply hide every report: the
      // answer is an empty list, not an error, and "No reports yet" is a lie that
      // then sits in the cache. Make sure the session is current first, and fail
      // loudly if it isn't, so this is retried instead of remembered.
      const { data: live } = await supabase.auth.getSession();
      if (!live.session) throw new Error("Your session has expired. Please sign in again.");
      const { data, error } = await supabase
        .from("orders")
        .select("id, test_name, report_url, status, lab_name, updated_at, order_number, scheduled_date, scheduled_time_slot, total, payment_method, family_member_id, special_instructions")
        .eq("user_id", user.id)
        .in("status", ["report_ready", "report_delivered", "completed"])
        .not("report_url", "is", null)
        .order("updated_at", { ascending: false });

      // Same reason: a failed read must not be saved as "you have nothing".
      if (error) {
        console.error("Reports fetch error:", error);
        throw error;
      }

      const { data: familyMembers, error: membersError } = await supabase
        .from("family_members")
        .select("id, full_name")
        .eq("user_id", user.id);
      // Without the names, a family member's report could show under the patient's own name.
      if (membersError) throw membersError;

      const membersMap = new Map((familyMembers || []).map(m => [m.id, m.full_name]));

      const parsePatientName = (instructions?: string | null): string | null => {
        if (!instructions) return null;
        const m = instructions.match(/Patient:\s*([^(]+?)\s*\(/);
        return m ? m[1].trim() : null;
      };

      return (data || []).map((o: any) => {
        const memberName = o.family_member_id && membersMap.has(o.family_member_id)
          ? membersMap.get(o.family_member_id)
          : parsePatientName(o.special_instructions);
        return {
          ...o,
          family_members: memberName ? { full_name: memberName } : null,
        };
      }) as ReportOrder[];
    },
    enabled: !!user && enabled,
    // Your own reports are small and must be right: check with the server every time
    // this page opens, rather than trusting what was saved on the last visit.
    staleTime: 0,
    refetchOnMount: "always",
  });
}
