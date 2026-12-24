import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { splitTestNames } from "@/lib/format-tests";
import { useAuth } from "@/hooks/useAuth";
import { RowMissingError } from "@/lib/load-failed";

export interface OrderData {
  id: string;
  order_number: string | null;
  status: string | null;
  scheduled_date: string | null;
  scheduled_time_slot: string | null;
  /** Shared by the orders of one home visit (family bookings); null for a visit of its own. */
  visit_group_id?: string | null;
  total: number;
  subtotal: number;
  discount: number | null;
  /** BloodLyn's flat platform fee charged on this booking (₹0 on older ones). */
  platform_fee?: number | null;
  collection_fee?: number | null;
  created_at: string;
  /** When each step happened (stamped by the database: stamp_order_step_times). */
  accepted_at?: string | null;
  partner_assigned_at?: string | null;
  sample_collected_at?: string | null;
  report_ready_at?: string | null;
  /** The lab needed the sample again (free for the patient): how many times, and why. */
  repeat_sample_count?: number | null;
  repeat_sample_reason?: string | null;
  test_name: string | null;
  lab_name: string | null;
  lab_id?: string | null;
  payment_status: string | null;
  payment_method: string | null;
  report_url: string | null;
  delivery_partner_name: string | null;
  delivery_partner_phone: string | null;
  vendor_id?: string | null;
  phlebotomist_id?: string | null;
  is_escalated?: boolean | null;
  reschedule_count?: number | null;
  patient_name?: string | null;
  family_members?: {
    full_name: string;
  } | null;
  special_instructions?: string | null;
  /** Doctor consultations: the Google Meet the doctor opened. */
  meet_link?: string | null;
  /** Doctor consultations: where the call stands ("scheduled" once a time is set, "ended"). */
  call_status?: string | null;
  /** Doctor consultations: the time the doctor set (lib/consult-time). */
  consult_at?: string | null;
  /** Doctor bookings: the patient's lab orders whose reports the doctor may open. */
  shared_report_ids?: string[] | null;
  /** Doctor consultations: the digital prescription (see lib/prescription.ts). */
  prescription?: unknown;
  cancellation_reason?: string | null;
  family_member_id?: string | null;
  /** Doctor consultations: the patient's 1-5 rating once it is finished. */
  consult_rating?: number | null;
  consult_review?: string | null;
  /** Lab tests and BP/ECG: the patient's 1-5 stars for the lab and the collector, once finished. */
  lab_rating?: number | null;
  lab_rating_note?: string | null;
  collector_rating?: number | null;
  collector_rating_note?: string | null;
}

export interface OrderItem {
  id: string;
  test_id: string | null;
  package_id: string | null;
  price: number;
  quantity: number | null;
}

// What the database answers when it worked but there is no such order: no row, or a
// link whose id isn't an order id at all.
const NO_SUCH_ORDER = ["PGRST116", "22P02"];

export const useOrderDetails = (orderId?: string) => {
  const { user } = useAuth();

  return useQuery({
    queryKey: ["order", orderId, user?.id],
    queryFn: async () => {
      if (!orderId || !user?.id) throw new Error("Missing parameters");
      // An expired session hides the row too, which isn't "no such order" (see useOrders).
      const { data: live } = await supabase.auth.getSession();
      if (!live.session) throw new Error("Your session has expired. Please sign in again.");

      const [orderRes, itemsRes] = await Promise.all([
        supabase
          .from("orders")
          .select("*")
          .eq("id", orderId)
          .eq("user_id", user.id)
          .single(),
        supabase.from("order_items").select("*").eq("order_id", orderId),
      ]);

      // Only an answer from the database can say there is no such order.
      if (orderRes.error && !NO_SUCH_ORDER.includes(orderRes.error.code)) {
        throw new Error(orderRes.error.message);
      }
      if (orderRes.error || !orderRes.data) {
        throw new RowMissingError("Order not found");
      }
      
      if (itemsRes.error) {
        throw new Error("Failed to load order items");
      }

      const items = (itemsRes.data as OrderItem[]) || [];
      const testNames: string[] = [];

      if (items.length > 0) {
        const testIds = items.map((i) => i.test_id).filter((id): id is string => !!id);
        const packageIds = items.map((i) => i.package_id).filter((id): id is string => !!id);

        if (testIds.length > 0) {
          const { data: tests } = await supabase.from("tests").select("id, name").in("id", testIds);
          if (tests) tests.forEach((t) => testNames.push(t.name));
        }

        if (packageIds.length > 0) {
          const { data: packages } = await supabase.from("test_packages").select("id, name").in("id", packageIds);
          if (packages) packages.forEach((p) => testNames.push(p.name));
        }
      }

      // Fallback to order.test_name
      if (testNames.length === 0 && orderRes.data.test_name) {
        testNames.push(...splitTestNames(orderRes.data.test_name));
      }

      return {
        order: orderRes.data as OrderData,
        items,
        testNames,
      };
    },
    enabled: !!orderId && !!user?.id,
    staleTime: 1000 * 60 * 5, // Cache for 5 mins
  });
};
