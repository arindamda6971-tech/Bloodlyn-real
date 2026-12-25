import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorForLog } from "../_shared/log-error.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

/** All tries to hand a booking to the lab project, within create-order's 8 s wait. */
const FORWARD_BUDGET_MS = 6000;
/** One try's longest and shortest time limit. */
const MAX_TRY_MS = 4000;
const MIN_TRY_MS = 1000;

interface OrderWebhookPayload {
  type: "INSERT" | "UPDATE" | "DELETE";
  table: string;
  record: {
    id: string;
    order_number: string;
    user_id: string;
    vendor_id: string | null;
    lab_name: string | null;
    test_name: string | null;
    status: string;
    total: number;
    subtotal: number;
    discount: number;
    scheduled_date: string | null;
    scheduled_time_slot: string | null;
    address_id: string | null;
    payment_method: string | null;
    payment_status: string | null;
    special_instructions: string | null;
    created_at: string;
  };
  schema: string;
  old_record: null | Record<string, unknown>;
}

type ForwardResult = { status: number; body: string } | { error: string } | null;

/**
 * Keeps `partner_delivery_issues` up to date: a failed hand-off opens (or adds an
 * attempt to) the order's row, a successful one closes it. Errors are only logged.
 */
async function recordDelivery(
  // deno-lint-ignore no-explicit-any
  client: { from: (table: string) => any },
  order: { id: string; order_number?: string | null; vendor_id?: string | null; lab_name?: string | null },
  lineItems: unknown,
  delivered: boolean,
  result: ForwardResult,
) {
  const now = new Date().toISOString();
  const statusCode = result && "status" in result ? result.status : null;
  try {
    if (delivered) {
      const { error } = await client
        .from("partner_delivery_issues")
        .update({ status: "delivered", delivered_at: now, last_tried_at: now, updated_at: now, last_status_code: statusCode, last_error: null })
        .eq("order_id", order.id)
        .eq("status", "failed");
      if (error) console.error("Could not close the delivery issue:", error.message);
      return;
    }
    const { data: existing } = await client
      .from("partner_delivery_issues")
      .select("attempts")
      .eq("order_id", order.id)
      .maybeSingle();
    const reason = !result ? "No response" : "error" in result ? result.error : result.body || `HTTP ${result.status}`;
    const { error } = await client.from("partner_delivery_issues").upsert(
      {
        order_id: order.id,
        order_number: order.order_number ?? null,
        vendor_id: order.vendor_id ?? null,
        lab_name: order.lab_name ?? null,
        status: "failed",
        last_status_code: statusCode,
        last_error: String(reason).slice(0, 300),
        attempts: ((existing as { attempts?: number } | null)?.attempts ?? 0) + 1,
        // The tests as first sent; a resend reuses them.
        ...(existing ? {} : { line_items: lineItems }),
        last_tried_at: now,
        updated_at: now,
      },
      { onConflict: "order_id" },
    );
    if (error) console.error("Could not record the failed delivery:", error.message);
  } catch (e) {
    console.error("Could not record the delivery result:", errorForLog(e));
  }
}

Deno.serve(async (req) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Authenticate: this endpoint is only called by the DB trigger
  // `notify_partner_hub_on_order` which sends the service role key.
  const authHeader = req.headers.get("Authorization") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const expected = `Bearer ${serviceKey}`;
  if (!serviceKey || authHeader.length !== expected.length || authHeader !== expected) {
    return new Response(
      JSON.stringify({ error: "Unauthorized" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  try {
    const payload: OrderWebhookPayload = await req.json();
    
    // Order numbers only in the logs: the order holds the patient's name, phone and address.
    console.log("Partner Hub Webhook received:", payload.type, payload.record?.order_number ?? payload.record?.id);

    // Only process INSERT events
    if (payload.type !== "INSERT") {
      return new Response(
        JSON.stringify({ message: "Ignored non-INSERT event" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const order = payload.record;

    // Skip if no vendor assigned
    if (!order.vendor_id) {
      console.log("Order has no vendor_id, skipping vendor notification");
      return new Response(
        JSON.stringify({ message: "No vendor assigned to this order" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Initialize Supabase client with service role for admin operations
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // Fetch vendor's diagnostic center details
    const { data: vendorCenter, error: centerError } = await adminClient
      .from("diagnostic_centers")
      .select("id, name, email, phone")
      .eq("vendor_id", order.vendor_id)
      .single();

    if (centerError) {
      console.error("Error fetching vendor center:", errorForLog(centerError));
    }

    // Fetch address details if available
    let addressDetails: {
      address_line1?: string | null;
      address_line2?: string | null;
      city?: string | null;
      state?: string | null;
      pincode?: string | null;
      phone?: string | null;
      latitude?: number | null;
      longitude?: number | null;
    } | null = null;
    let formattedAddress: string | null = null;
    let addressPincode: string | null = null;
    // The patient's GPS pin of the collection address, when they shared one.
    let addressLatitude: number | null = null;
    let addressLongitude: number | null = null;
    // `addresses` has no phone column — the contact number lives on profiles.
    const ADDRESS_COLS = "address_line1, address_line2, city, state, pincode, latitude, longitude";

    let address: {
      address_line1?: string | null;
      address_line2?: string | null;
      city?: string | null;
      state?: string | null;
      pincode?: string | null;
      latitude?: number | string | null;
      longitude?: number | string | null;
    } | null = null;

    if (order.address_id) {
      const { data, error: addrError } = await adminClient
        .from("addresses")
        .select(ADDRESS_COLS)
        .eq("id", order.address_id)
        .maybeSingle();
      if (addrError) console.error("Error fetching order address:", errorForLog(addrError));
      address = data ?? null;
    }

    // Fallback: order placed without an address_id (service-only flows) —
    // use the customer's default/most-recent saved address so the partner
    // tile always shows a collection address.
    if (!address && order.user_id) {
      const { data } = await adminClient
        .from("addresses")
        .select(ADDRESS_COLS)
        .eq("user_id", order.user_id)
        .order("is_default", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(1);
      address = data?.[0] ?? null;
    }

    // Contact phone for the collection visit.
    let contactPhone: string | null = null;
    if (order.user_id) {
      const { data: profile } = await adminClient
        .from("profiles")
        .select("phone")
        .eq("id", order.user_id)
        .maybeSingle();
      contactPhone = profile?.phone ?? null;
    }

    if (address) {
      // De-duplicate repeated fragments (address_line2 often already
      // contains city/state/pincode from the geocoder).
      const lat = address.latitude == null ? NaN : Number(address.latitude);
      const lon = address.longitude == null ? NaN : Number(address.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        addressLatitude = lat;
        addressLongitude = lon;
      }
      const parts = [
        address.address_line1,
        address.address_line2,
        address.city,
        address.state,
        address.pincode,
      ]
        .map((p) => (p ? String(p).trim() : ""))
        .filter(Boolean);
      const seen = new Set<string>();
      const unique: string[] = [];
      for (const p of parts) {
        const key = p.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(p);
      }
      formattedAddress = unique.join(", ") || null;
      addressPincode = address.pincode ? String(address.pincode) : null;
      addressDetails = { ...address, latitude: addressLatitude, longitude: addressLongitude, phone: contactPhone };
    }




    // Parse structured patient fields out of special_instructions so the
    // Partner project can display the *selected family member* (not the
    // account holder's profile name). Format produced by create-order:
    //   "Patient: <Name> (Age: <n>, Gender: <g>, Phone: <p>) | Prescription: <url>"
    let patient: {
      name: string | null;
      age: string | null;
      gender: string | null;
      phone: string | null;
    } | null = null;
    let prescription_url: string | null = null;
    if (order.special_instructions) {
      const patientMatch = order.special_instructions.match(
        /Patient:\s*([^()|]+?)\s*\(([^)]*)\)/i,
      );
      if (patientMatch) {
        const name = patientMatch[1].trim();
        const meta = patientMatch[2];
        const ageM = meta.match(/Age:\s*([^,]+?)\s*(?:,|$)/i);
        const genderM = meta.match(/Gender:\s*([^,]+?)\s*(?:,|$)/i);
        const phoneM = meta.match(/Phone:\s*([^,]+?)\s*(?:,|$)/i);
        patient = {
          name,
          age: ageM ? ageM[1].trim() : null,
          gender: genderM ? genderM[1].trim() : null,
          phone: phoneM ? phoneM[1].trim() : null,
        };
      }
      const presM = order.special_instructions.match(/Prescription:\s*(\S+)/i);
      if (presM) prescription_url = presM[1];
    }

    // Classify the order so the Partner project routes it to the right queue.
    // A "bp_check" order is ONLY one where EVERY line item is a BP check.
    // If a BP check rides along with real lab tests, it is a normal lab order
    // (with a BP add-on) and must land on the blood-test booking page.
    //
    // Line items come from create-order as structured objects. Legacy/trigger
    // callers only have the aggregated `test_name`, which we split on "|"
    // (new format) or "," (legacy format).
    const providedLineItems = Array.isArray((payload as any).line_items)
      ? ((payload as any).line_items as Array<{ name?: string; price?: number; quantity?: number }>)
      : null;

    const splitNames = (raw: string): string[] => {
      const value = (raw || "").trim();
      if (!value) return [];
      const delimiter = value.includes("|") ? "|" : ",";
      return value.split(delimiter).map((s) => s.trim()).filter(Boolean);
    };

    const lineItems: Array<{ name: string; price: number | null; quantity: number }> =
      providedLineItems && providedLineItems.length > 0
        ? providedLineItems.map((i) => ({
            name: String(i.name || "Diagnostic Test").trim(),
            price: typeof i.price === "number" ? i.price : null,
            quantity: typeof i.quantity === "number" && i.quantity > 0 ? i.quantity : 1,
          }))
        : splitNames(order.test_name || "").map((name) => ({ name, price: null, quantity: 1 }));

    const lineItemNames = lineItems.map((i) => i.name);
    const BP_RE = /(home\s*bp|bp\s*check|blood\s*pressure)/i;
    const bpItems = lineItemNames.filter((n) => BP_RE.test(n));
    const testItems = lineItemNames.filter((n) => !BP_RE.test(n));
    const hasBpAddon = bpItems.length > 0 && testItems.length > 0;
    const orderType: "bp_check" | "lab_test" =
      bpItems.length > 0 && testItems.length === 0 ? "bp_check" : "lab_test";


    // Prepare the notification payload for the vendor
    const vendorNotification = {
      order_id: order.id,
      order_number: order.order_number,
      vendor_id: order.vendor_id,
      // Routing hints for the Partner hub UI.
      order_type: orderType,
      has_bp_addon: orderType === "lab_test" ? hasBpAddon : false,
      bp_addon_items: orderType === "lab_test" && hasBpAddon ? bpItems : [],
      test_items: orderType === "bp_check" ? [] : testItems,
      // One object per test: { name, price, quantity }
      items: lineItems,
      item_names: lineItemNames,

      diagnostic_center: vendorCenter ? {
        id: vendorCenter.id,
        name: vendorCenter.name,
        email: vendorCenter.email,
        phone: vendorCenter.phone,
      } : null,
      // Top-level patient block — Partner project should display these
      // fields instead of looking up the buyer's profile name.
      patient,
      prescription_url,

      order_details: {
        lab_name: order.lab_name,
        test_name: order.test_name,
        order_type: orderType,
        has_bp_addon: orderType === "lab_test" ? hasBpAddon : false,
        bp_addon_items: orderType === "lab_test" && hasBpAddon ? bpItems : [],
        test_items: orderType === "bp_check" ? [] : testItems,
        items: lineItems,


        total: order.total,
        subtotal: order.subtotal,
        discount: order.discount,
        scheduled_date: order.scheduled_date,
        scheduled_time_slot: order.scheduled_time_slot,
        payment_method: order.payment_method,
        payment_status: order.payment_status,
        special_instructions: order.special_instructions,
        // Duplicate inside order_details too for partner UIs that read here
        patient_name: patient?.name ?? null,
        patient_age: patient?.age ?? null,
        patient_gender: patient?.gender ?? null,
        patient_phone: patient?.phone ?? null,
        // Collection address (string) for partner UIs reading order_details
        customer_address: formattedAddress,
        delivery_address: formattedAddress,
        address_pincode: addressPincode,
        customer_pincode: addressPincode,
        address_phone: addressDetails?.phone ?? null,
        customer_latitude: addressLatitude,
        customer_longitude: addressLongitude,
      },
      // Collection / delivery address — string form first (what the partner
      // booking tile renders), structured form kept alongside.
      customer_address: formattedAddress,
      delivery_address: formattedAddress,
      address_line1: addressDetails?.address_line1 ?? null,
      address_line2: addressDetails?.address_line2 ?? null,
      city: addressDetails?.city ?? null,
      state: addressDetails?.state ?? null,
      pincode: addressPincode,
      customer_pincode: addressPincode,
      address_phone: addressDetails?.phone ?? null,
      // Exact GPS pin of the collection address (null when the patient skipped it).
      customer_latitude: addressLatitude,
      customer_longitude: addressLongitude,
      customer_address_details: addressDetails,
      created_at: order.created_at,
      // A home visit for several people: each person is an order of their own, and the
      // portal shows the orders sharing visit_group_id as one tile.
      visit_group_id: (order as any).visit_group_id ?? null,
      visit_size: Number((payload as any).record?.visit_size) || null,
      visit_people: Array.isArray((payload as any).record?.visit_people) ? (payload as any).record.visit_people : null,


    };

    // Forward to external partner-order-receiver (marketplace project)
    const receiverUrl =
      Deno.env.get("PARTNER_ORDER_RECEIVER_URL") ||
      "https://wkhwuzsiehrcvlxfeytf.supabase.co/functions/v1/partner-order-receiver";
    const webhookSecret = Deno.env.get("PARTNER_WEBHOOK_SECRET");

    let forwardResult: { status: number; body: string } | { error: string } | null = null;
    if (!webhookSecret) {
      console.error("PARTNER_WEBHOOK_SECRET not configured — skipping external forward");
      forwardResult = { error: "missing PARTNER_WEBHOOK_SECRET" };
    } else {
      try {
        const forwardPayload = {
          ...vendorNotification,
          vendor_id: order.vendor_id,
          record: order,
        };
        // Retry network errors and 5xx a few times so a brief outage doesn't leave
        // the lab without the order. The receiver is idempotent and never lets a
        // replayed order undo the lab's decision.
        // Every try has a time limit, and all of them fit in FORWARD_BUDGET_MS: create-order
        // stops waiting for this function after 8 s, and a hand-off still hanging then was
        // never written to partner_delivery_issues, so nobody heard the lab didn't get it.
        const backoffMs = [0, 600, 1800];
        const forwardStarted = Date.now();
        const timeLeft = () => FORWARD_BUDGET_MS - (Date.now() - forwardStarted);
        for (let attempt = 0; attempt < backoffMs.length; attempt++) {
          if (attempt > 0 && timeLeft() - backoffMs[attempt] < MIN_TRY_MS) break;
          if (backoffMs[attempt]) await new Promise((r) => setTimeout(r, backoffMs[attempt]));
          try {
            const resp = await fetch(receiverUrl, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-webhook-secret": webhookSecret,
              },
              body: JSON.stringify(forwardPayload),
              signal: AbortSignal.timeout(Math.min(MAX_TRY_MS, Math.max(MIN_TRY_MS, timeLeft()))),
            });
            const text = await resp.text();
            forwardResult = { status: resp.status, body: text.slice(0, 500) };
            console.log(`Forwarded ${order.order_number} to partner-order-receiver (attempt ${attempt + 1}):`, resp.status);
            if (resp.status < 500) break;
          } catch (e) {
            forwardResult = { error: String(e) };
            console.error(`Forward to partner-order-receiver failed (attempt ${attempt + 1}):`, errorForLog(e));
          }
        }
      } catch (e) {
        console.error("Forward to partner-order-receiver failed:", errorForLog(e));
        forwardResult = { error: String(e) };
      }
    }

    // Remember a booking that didn't reach the lab, so Admin sees it and can send
    // it again; a later success closes it. Never fatal for the booking.
    const delivered = !!forwardResult && "status" in forwardResult && forwardResult.status >= 200 && forwardResult.status < 300;
    await recordDelivery(adminClient, order, lineItems, delivered, forwardResult);

    return new Response(
      JSON.stringify({
        success: true,
        delivered,
        message: "Vendor notified of new order",
        notification: vendorNotification,
        forward: forwardResult,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Partner Hub Webhook error:", errorForLog(err));
    return new Response(
      JSON.stringify({ error: "Webhook processing failed", details: String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
