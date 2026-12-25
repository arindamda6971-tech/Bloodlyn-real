// The patient answers a lab's request to move their visit (lab_visit_requests):
// accept the new time, or cancel the booking. Accepting is checked against the lab's
// own number of visits for that slot, under the same lock as the patient's own move.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { normalizeCollectionSlot } from "../_shared/slot-capacity.ts";
import { fetchLabSchedule } from "../_shared/partner-schedule.ts";
import { slotCapacityOn } from "../_shared/lab-capacity.ts";
import { errorForLog } from "../_shared/log-error.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
    const { data: claims, error: claimsError } = await userClient.auth.getClaims(authHeader.slice(7));
    const userId = claims?.claims?.sub as string | undefined;
    if (claimsError || !userId) return json({ error: "Unauthorized" }, 401);

    const body = await req.json().catch(() => ({}));
    const requestId = typeof body.requestId === "string" ? body.requestId : "";
    const accept = body.accept === true;
    if (!/^[0-9a-f-]{36}$/i.test(requestId) || typeof body.accept !== "boolean") {
      return json({ error: "Invalid request" }, 400);
    }

    const admin = createClient(url, service);
    const { data: request } = await admin
      .from("lab_visit_requests")
      .select("id, vendor_id, to_date, to_slot, status")
      .eq("id", requestId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!request) return json({ error: "Request not found" }, 404);
    if (request.status !== "waiting") {
      return json({ error: "The lab has changed this booking since. Please refresh.", code: "request_closed" }, 409);
    }

    let capacity = 0;
    if (accept) {
      const slot = normalizeCollectionSlot(request.to_slot);
      const rows = await fetchLabSchedule(request.vendor_id);
      if (!rows) return json({ error: "Slot availability is temporarily unavailable. Please try again.", code: "capacity_unavailable" }, 503);
      capacity = slot ? slotCapacityOn(rows, request.to_date, slot.id) : 0;
    }

    const { data, error } = await admin.rpc("answer_lab_visit_request", {
      _request_id: requestId,
      _user_id: userId,
      _accept: accept,
      _slot_capacity: capacity,
    });
    if (error) {
      if (error.details === "slot_capacity_reached") {
        return json({ error: "That time has just filled up at the lab. You can cancel the booking, or wait for the lab to suggest another time.", code: "slot_capacity_reached" }, 409);
      }
      if (error.code === "P0002") return json({ error: "Request not found" }, 404);
      if (error.code === "22023") return json({ error: error.message, code: error.details || "not_changeable" }, 409);
      console.error("answer_lab_visit_request failed:", errorForLog(error));
      return json({ error: "Could not save your answer. Please try again." }, 500);
    }
    return json({ result: data });
  } catch (error) {
    console.error("Unexpected answer-lab-request error:", errorForLog(error));
    return json({ error: "Could not save your answer. Please try again." }, 500);
  }
});
