import { supabase } from "@/integrations/supabase/client";
import { tellDoctor } from "@/lib/callSignal";
import { openMeet } from "@/lib/meet";

/**
 * The patient joins the doctor's Google Meet from their booking: Meet opens and the
 * doctor's portal shows "Patient joined".
 */
export async function joinConsultation(orderId: string, link: string) {
  openMeet(link);
  void tellDoctor(orderId, "patient-joined");
  // call_status isn't in the generated types yet.
  const { error } = await supabase.from("orders").update({ call_status: "in_progress" } as never).eq("id", orderId);
  if (error) console.error("Couldn't mark the consultation joined", error);
}
