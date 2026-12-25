import { format } from "date-fns";
import type { Order } from "@/hooks/useOrders";
import { consultStatus, isDoctorOrder, type ConsultStatus } from "@/lib/doctor-orders";

/** One of the patient's own bookings, as the Help & Support order step shows it. */
export type SupportOrderChoice = {
  id: string;
  orderNumber: string;
  tests: string;
  lab: string;
  date: string;
  status: string;
  /** A doctor consultation, not lab tests. */
  doctor: boolean;
};

const STATUS_WORDS: Record<string, string> = {
  pending: "Waiting for lab",
  confirmed: "Sent to lab",
  accepted: "Accepted",
  processing: "Collector assigned",
  partner_assigned: "Collector assigned",
  collection_pending: "Collection pending",
  sample_collected: "Sample collected",
  lab_processing: "Lab processing",
  report_ready: "Report ready",
  report_delivered: "Report ready",
  completed: "Completed",
  cancelled: "Cancelled",
  missed: "Missed",
};

/** A doctor booking never goes to a lab. */
const CONSULT_WORDS: Record<ConsultStatus, string> = {
  upcoming: "Booked with the doctor",
  completed: "Completed",
  cancelled: "Cancelled",
  missed: "Missed",
};

export function supportStatusWord(status: string | null | undefined): string {
  if (!status) return "Booking placed";
  return STATUS_WORDS[status] ?? status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

/** The patient's latest bookings (newest first), never sample data. */
export function supportOrderChoices(orders: Order[] | null | undefined, limit = 10): SupportOrderChoice[] {
  if (!Array.isArray(orders)) return [];
  return [...orders]
    .filter((o) => o && o.id)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, limit)
    .map((o) => {
      const when = o.created_at ? new Date(o.created_at) : null;
      const doctor = isDoctorOrder(o);
      return {
        id: String(o.id),
        orderNumber: o.order_number || `#${String(o.id).slice(0, 8)}`,
        tests: (o.test_name || "Lab test").split(",").map((t) => t.trim()).filter(Boolean).join(", "),
        lab: o.lab_name || "Lab",
        date: when && !isNaN(when.getTime()) ? format(when, "dd MMM yyyy") : "",
        status: doctor ? CONSULT_WORDS[consultStatus(o.status, o.scheduled_date, undefined, o.call_status)] : supportStatusWord(o.status),
        doctor,
      };
    });
}

/** The lines a support ticket carries about the chosen booking. */
export function supportOrderLines(order: SupportOrderChoice | null): string[] {
  if (!order) return [];
  return [
    `Booking: ${order.orderNumber} (ID ${order.id})`,
    `${order.doctor ? "Consultation" : "Tests"}: ${order.tests} at ${order.lab}`,
    `Status when reported: ${order.status}`,
  ];
}
