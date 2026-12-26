import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ConsultPayment, ConsultPayRules } from "../../supabase/functions/_shared/consultMoney";

// consult_pay_rules and consult_payments aren't in the generated types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export const CONSULT_PAY_RULES_KEY = ["consult-pay-rules"] as const;

/**
 * Whether doctors are paid online when booking (Admin's switch) and whether payments are
 * still a demo. One small read, kept for five minutes; the server checks the switch again
 * when booking. `data` is undefined until it is known: say nothing about paying before then.
 */
export function useConsultPayRules() {
  return useQuery({
    queryKey: CONSULT_PAY_RULES_KEY,
    queryFn: async (): Promise<ConsultPayRules> => {
      const { data, error } = await db.rpc("consult_pay_rules");
      // The rules aren't in the database yet: patients pay after the consultation, as before.
      if (error?.code === "PGRST202") return { on: false, demo: true };
      if (error) throw error;
      return { on: data?.on === true, demo: data?.demo !== false };
    },
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

interface PaidOrder {
  id: string;
  status?: string | null;
  call_status?: string | null;
  payment_status?: string | null;
  payment_method?: string | null;
}

/** The booking was paid online when it was made: it has a payment to show. */
export const paidAtBooking = (order: PaidOrder | null | undefined): boolean => order?.payment_method === "online";

/** The payment behind a consultation. Read again only when the booking itself changes. */
export function useConsultPayment(order: PaidOrder | null | undefined) {
  return useQuery({
    queryKey: ["consult-payment", order?.id, order?.status, order?.call_status, order?.payment_status],
    queryFn: async (): Promise<ConsultPayment | null> => {
      const { data, error } = await db
        .from("consult_payments")
        .select("id, fee, platform_fee, amount, demo, state, outcome, refund_amount, settled_at, created_at")
        .eq("order_id", order!.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return { ...data, fee: Number(data.fee), platform_fee: Number(data.platform_fee), amount: Number(data.amount), refund_amount: Number(data.refund_amount ?? 0) };
    },
    enabled: !!order?.id && paidAtBooking(order),
    // The last answer stays on screen while the new one loads.
    placeholderData: (previous: ConsultPayment | null | undefined) => (previous && order ? previous : undefined),
    staleTime: 60_000,
    retry: 1,
  });
}
