import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { parseServiceAccount } from "../_shared/push-alerts.ts";
import { pushToUser } from "../_shared/consult-push.ts";
import { pushInboxAlert, sameSecret } from "../_shared/inbox-push.ts";

/**
 * Sends a new patient_notifications row to the patient's phones through Firebase, so a
 * booking update reaches them with BloodLyn closed. Called only by the database trigger
 * push_patient_notification, with the watchdog's secret (Vault booking_watchdog_secret,
 * WATCHDOG_SECRET here). The rules are in _shared/inbox-push.ts.
 */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const secret = Deno.env.get("WATCHDOG_SECRET");
  if (!secret || !sameSecret(req.headers.get("x-watchdog-secret") ?? "", secret)) return json({ error: "Unauthorized" }, 401);

  let id = "";
  try {
    id = String((await req.json())?.id ?? "");
  } catch {
    // Checked below.
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Bad request" }, 400);

  const account = parseServiceAccount(Deno.env.get("FCM_SERVICE_ACCOUNT"));
  if (!account) return json({ sent: 0, skipped: "no_firebase_key" });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  try {
    return json(await pushInboxAlert(db, id, (userId, alert) => pushToUser(db, userId, alert, account)));
  } catch (e) {
    console.error("inbox-push failed:", e instanceof Error ? e.message : e);
    return json({ error: "Couldn't send" }, 500);
  }
});
