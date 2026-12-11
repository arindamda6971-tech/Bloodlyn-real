import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { subscribeUserLive } from "@/lib/userLive";
import { isPaidStatus } from "../../supabase/functions/_shared/payment-status";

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
      const oldData = payload.old as OrderUpdate;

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

      // Show toast for status changes
      if (oldData.status !== newData.status && newData.status) {
        const statusMessages: Record<string, string> = {
          pending: "Waiting for the lab to accept your booking",
          confirmed: "Your booking has reached the lab",
          accepted: "The lab accepted your booking 🎉",
          assigned: "Sample collector has been assigned",
          partner_assigned: "Sample collector has been assigned",
          out_for_collection: "Sample collector has been assigned",
          processing: "Sample collector has been assigned",
          collection_pending: "The lab has been notified that collection is pending",
          in_progress: "Sample collection is in progress",
          sample_collected: "Sample has been collected! 🧪",
          collection_complete: "Sample has been collected! 🧪",
          sample_received: "Your sample has reached the lab",
          lab_processing: "Your sample is being processed by the lab",
          report_ready: "Your report is ready! 📋",
          report_delivered: "Your report is ready! 📋",
          completed: "Your order has been completed! ✅",
          checked: "Your check has been completed! ✅",
          cancelled: "Sorry, your booking was cancelled",
        };

        const message = statusMessages[newData.status];
        if (message) {
          if (["completed", "report_ready", "report_delivered"].includes(newData.status)) {
            toast.success(message);
          } else if (newData.status === "cancelled") {
            toast.error(message);
          } else {
            toast.info(message);
          }
        }
      }

      // Notify payment status changes
      if (oldData.payment_status !== newData.payment_status) {
        if (isPaidStatus(newData.payment_status) && !isPaidStatus(oldData.payment_status)) {
          toast.success("Payment confirmed! ✅");
        } else if (newData.payment_status === "failed") {
          toast.error("Payment failed. Please try again.");
        }
      }
    });
  }, [user, orderId, queryClient]);

  return { latestStatus };
};
