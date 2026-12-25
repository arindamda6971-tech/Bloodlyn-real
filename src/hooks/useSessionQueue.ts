import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { consultStatus, indiaToday } from "@/lib/doctor-orders";
import { callEnded } from "@/lib/meet";
import { directoryAnswer } from "@/lib/doctor-directory";
import { consultTokenOf } from "@/lib/consult-time";
import { queueFrom, type SessionQueue } from "@/lib/session-queue";

interface QueueOrder {
  id: string;
  status?: string | null;
  scheduled_date?: string | null;
  call_status?: string | null;
}

/**
 * Where the patient stands in their doctor's online session (lib/session-queue): only for a
 * token booking still to come on its own day, read every minute while the screen is open
 * (React Query stops while the app is in the background).
 */
export function useSessionQueue(order: QueueOrder | null | undefined) {
  const live =
    !!order?.id &&
    consultTokenOf(order) !== null &&
    consultStatus(order.status, order.scheduled_date) === "upcoming" &&
    !callEnded(order) &&
    String(order.scheduled_date ?? "").slice(0, 10) === indiaToday();
  return useQuery<SessionQueue | null>({
    queryKey: ["doctor-queue", order?.id],
    enabled: live,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke(
        `doctor-directory?queue_for=${encodeURIComponent(order!.id)}&_ts=${Date.now()}`,
        { method: "GET" },
      );
      if (error) throw error;
      return queueFrom((directoryAnswer(data) as { queue?: unknown } | null)?.queue);
    },
    refetchInterval: live ? 60_000 : false,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}
