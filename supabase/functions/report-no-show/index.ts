import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2.110.0/cors";
import { z } from "https://esm.sh/zod@3.25.76";
import { deliverNoShow } from "../_shared/no-show-delivery.ts";

const schema = z.object({ orderId: z.string().uuid(), comment: z.string().trim().min(3).max(1000) }).strict();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anon || !key) return json({ error: "Reporting is temporarily unavailable" }, 503);
    const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return json({ error: "Unauthorized" }, 401);
    const userClient = createClient(url, anon);
    const { data: auth, error: authError } = await userClient.auth.getUser(token);
    if (authError || !auth.user) return json({ error: "Unauthorized" }, 401);
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: "Enter a comment of 3–1000 characters and a valid order" }, 400);
    const admin = createClient(url, key);
    const { data: order, error } = await admin.rpc("escalate_no_show", {
      _order_id: parsed.data.orderId, _user_id: auth.user.id, _comment: parsed.data.comment,
    }).single();
    if (error || !order) {
      const code = error?.code;
      // The database says "Your collector says he is on the way, arriving by 10:30 AM. …";
      // the patient reads the collector's name instead of "he".
      const late = code === "22023" ? error?.message?.match(/^Your collector says he is on the way, arriving by (.+?)\. You can report it after that\.$/) : null;
      if (late) {
        const { data: row } = await admin.from("orders").select("delivery_partner_name")
          .eq("id", parsed.data.orderId).eq("user_id", auth.user.id).maybeSingle();
        const collector = String(row?.delivery_partner_name ?? "").trim() || "Your sample collector";
        return json({ error: `${collector} is on the way, arriving by ${late[1]}. You can report a missed visit after that.` }, 409);
      }
      return json({ error: code === "P0002" ? "Order not found" : code === "22023" ? error?.message : "Could not report your order. Please try again." }, code === "P0002" ? 404 : code === "22023" ? 409 : 500);
    }
    // A dedicated event endpoint avoids the existing receiver's full-order upsert.
    // The durable queue is committed atomically with cancellation; retries reuse it.
    const { data: delivery } = await admin.from("no_show_deliveries").select("delivered_at").eq("order_id", order.id).maybeSingle();
    let partnerSynced = !!delivery?.delivered_at;
    if (!partnerSynced) {
      // Not delivered now? booking-watchdog keeps retrying from no_show_deliveries.
      const sent = await deliverNoShow(order, Deno.env.get("PARTNER_WEBHOOK_SECRET"));
      if (sent.ok) {
        const { error: queueError } = await admin.from("no_show_deliveries").update({ delivered_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("order_id", order.id);
        partnerSynced = !queueError;
      } else {
        console.warn("No-show Partner delivery remains pending:", sent.error);
      }
    }
    return json({ success: true, status: "cancelled", is_escalated: true, partner_synced: partnerSynced });
  } catch {
    return json({ error: "Could not report your order. Please try again." }, 500);
  }
});