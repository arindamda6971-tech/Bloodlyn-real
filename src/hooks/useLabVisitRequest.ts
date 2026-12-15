import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * A lab's request to move a visit it accepted (public.lab_visit_requests), waiting for the
 * patient's answer. Read for the whole visit, since everyone on a family visit moves together.
 */
export interface LabVisitRequest {
  id: string;
  order_id: string;
  from_date: string | null;
  from_slot: string | null;
  to_date: string;
  to_slot: string;
  answer_by: string;
  created_at: string;
}

/** Statuses at which a lab can still ask to move the visit (until the sample is collected). */
const LAB_CAN_ASK = new Set(["accepted", "assigned", "partner_assigned", "phlebotomist_assigned", "out_for_collection", "collection_pending"]);

export const labRequestQueryKey = (visitId: string) => ["lab-visit-request", visitId] as const;

/**
 * Throws when it can't read (no live session, offline), so the screen keeps what it shows:
 * an expired session reads as "no request" under row-level security.
 */
export async function fetchWaitingLabRequest(visitId: string, userId: string): Promise<LabVisitRequest | null> {
  const { data: auth } = await supabase.auth.getSession();
  if (!auth.session || auth.session.user.id !== userId) throw new Error("No live session for this patient");
  const { data, error } = await (supabase as any)
    .from("lab_visit_requests")
    .select("id, order_id, from_date, from_slot, to_date, to_slot, answer_by, created_at")
    .eq("visit_id", visitId)
    .eq("status", "waiting")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message || "Couldn't read the lab's request");
  return (data as LabVisitRequest | null) ?? null;
}

export function useLabVisitRequest(
  order: { id: string; visit_group_id?: string | null; status?: string | null; is_escalated?: boolean | null } | null | undefined,
  userId: string | null | undefined,
) {
  const visitId = order ? order.visit_group_id || order.id : "";
  const open = !!order && !order.is_escalated && LAB_CAN_ASK.has(String(order.status ?? "").toLowerCase());
  return useQuery({
    queryKey: labRequestQueryKey(visitId),
    queryFn: () => fetchWaitingLabRequest(visitId, userId!),
    enabled: open && !!userId && !!visitId,
    staleTime: 0,
    // A request can arrive while the screen is open; tapping its alert opens the screen afresh.
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}
