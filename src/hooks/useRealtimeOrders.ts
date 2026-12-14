import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { subscribeUserLive } from "@/lib/userLive";

type OrderStatus =
  | "pending"
  | "confirmed"
  | "accepted"
  | "assigned"
  | "partner_assigned"
  | "out_for_collection"
  | "collection_pending"
  | "processing"
  | "in_progress"
  | "sample_collected"
  | "collection_complete"
  | "sample_received"
  | "lab_processing"
  | "report_ready"
  | "report_delivered"
  | "completed"
  | "checked"
  | "cancelled";

interface OrderUpdate {
  id: string;
  status: OrderStatus | null;
  payment_status: string | null;
}

/**
 * Subscribe to real-time updates on the orders table for the current user.
 * Users will see their order status change live without page refresh.
 */
export const useRealtimeOrders = (orderId?: string) => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [latestStatus, setLatestStatus] = useState<OrderStatus | null>(null);

  useEffect(() => {
    if (!user) return;

    // Rides on the user's shared live channel (their own orders only); a tracking
    // screen just picks out its one order.
    return subscribeUserLive("orders", user.id, (payload) => {
      if (payload.eventType !== "UPDATE") return;
      if (orderId && (payload.new as OrderUpdate | undefined)?.id !== orderId) return;

      const newData = payload.new as OrderUpdate;

      // Update local state
      setLatestStatus(newData.status);

      // Update the exact detail cache immediately. The tracking query key
      // includes the authenticated user id, so updating ["order", id]
      // alone would create a separate cache entry and leave the UI stale.
      queryClient.setQueryData(
        ["order", newData.id, user.id],
        (current: { order?: OrderUpdate } | undefined) => current
          ? { ...current, order: { ...current.order, ...newData } }
          : current,
      );

      // Invalidate queries to refresh UI
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["order", newData.id] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });

      // No pop-up here: NotificationContext tells the patient once per order and status.
      // (Realtime sends no previous row, so comparing with payload.old repeated it on
      // every small update, and showed "Payment confirmed" again each time.)
    });
  }, [user, orderId, queryClient]);

  return { latestStatus };
};
