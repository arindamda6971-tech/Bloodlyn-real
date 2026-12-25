import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isLabClosed } from "@/lib/lab-reliability";

const LAB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether the cart's lab is taking bookings: a lab switched off in Admin
 * (`diagnostic_centers.is_active = false`), or paused for 48 hours after 3 missed visits
 * (`paused_until`), or with its wallet under the minimum (`bookings_on_hold`), shows
 * "Closed" and can't be booked.
 *
 * Asked again every time the cart opens and when the app comes back to the front,
 * because a lab can close while its tests sit in the cart. create-order refuses a
 * closed lab too; this lets the cart say so before checkout. The same read brings the
 * lab's home visit fee rules for the bill. `ask: false` only looks at the cart's last answer.
 */
export function useLabOpen(labId: string | null | undefined, { ask = true }: { ask?: boolean } = {}) {
  const valid = !!labId && LAB_ID.test(labId);
  const query = useQuery({
    queryKey: ["lab-open", labId],
    enabled: valid && ask,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.from("diagnostic_centers").select("name, is_active, paused_until, bookings_on_hold, delivery_fee_rules").eq("id", labId!).maybeSingle();
      if (error) throw error;
      return data as { name: string | null; is_active: boolean | null; paused_until: string | null; bookings_on_hold: boolean | null; delivery_fee_rules?: unknown } | null;
    },
  });
  return {
    /** Known closed. Unknown (loading, offline) is not closed: the server has the last word. */
    isClosed: valid && !!query.data && isLabClosed(query.data),
    labName: query.data?.name ?? null,
    /** Undefined = not known (loading, failed, or saved by an older version); null = no fee. */
    feeRules: valid ? query.data?.delivery_fee_rules : undefined,
    feesLoading: valid && query.isFetching && query.data?.delivery_fee_rules === undefined,
  };
}
