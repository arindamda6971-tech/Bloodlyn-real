import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "https://esm.sh/zod@3.23.8";
import { normalizeCollectionSlot, parseSlotCapacities } from "../_shared/slot-capacity.ts";
import { labServesPincode, labTooFar, labTooFarMessage } from "../_shared/service-area.ts";
import { activeLabOffers, indiaToday, offerApplies, offerSavings } from "../_shared/lab-offers.ts";
import { deliverToDoctor } from "../_shared/doctor-partner.ts";
import { doctorIdOf, undelivered } from "../_shared/doctor-attempt.ts";
import { indianMobile } from "../_shared/phone.ts";
import { bookingCharges, homeVisitIncluded } from "../_shared/order-charges.ts";
import { HOME_SERVICE_COLUMNS, homeServiceAnswer, homeServiceLabId } from "../_shared/home-service-price.ts";
import { errorForLog } from "../_shared/log-error.ts";
import { PAYMENT_DUE, PAYMENT_PAID } from "../_shared/payment-status.ts";
import { MAX_VISIT_PEOPLE, splitVisitCharges } from "../_shared/visit.ts";
import { consultInfo } from "../_shared/patient-alert-words.ts";
import { slotNoticeProblem } from "../_shared/booking-window.ts";
import { isTaken, linkPayment, paymentProblem, prepaidSwitch, returnPayment, takePayment, type TakenPayment } from "../_shared/consultPay.ts";
import { consultBookedAlert, MAX_SHARED_REPORTS, pickedConsultAt, pickedSession, sharedReportsFrom, type SharedReport } from "../_shared/consultBooking.ts";

/** A cart item id that is a database row's own id (tests, test_packages, products), not a made-up one. */
const PLAIN_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the patient reads when the lab is paused for missed visits (the database's refuse_booking_while_paused). */
const LAB_PAUSED_TEXT = "This lab isn't taking new bookings right now. Please choose another lab.";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, idempotency-key, x-idempotency-key, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

interface OrderItemInput {
  id: string;
  name: string;
  price: number;
  quantity: number;
  familyMemberId?: string;
  packageId?: string;
  category?: string;
  labId?: string;
  labName?: string;
  vendorId?: string;
  patientKey?: string;
}

interface VisitPatient {
  key: string;
  familyMemberId?: string | null;
  name: string;
  age: number | string;
  gender: string;
  phone: string;
}

interface CreateOrderRequest {
  cartItems: OrderItemInput[];
  addressId: string | null;
  scheduledDate: string | null;
  scheduledTimeSlot: string | null;
  subtotal: number;
  discount: number;
  total: number;
  paymentMethod: string | null;
  /** No longer used: BloodLyn has no coupons. Still accepted so older app builds are not refused. */
  couponCode?: string | null;
  /** A lab offer the patient picked; checked and priced here, never trusted from the client. */
  offerId?: string | null;
  patientName?: string;
  patientAge?: number | string | null;
  patientGender?: string | null;
  patientPhone?: string | null;
  reason?: string;
  labId?: string | null;
  labName?: string | null;
  vendorId?: string | null;
  prescriptionUrl?: string | null;
  /** Doctor bookings: the patient's lab orders whose reports the doctor may see. */
  sharedReportIds?: string[];
  patients?: VisitPatient[];
  /** Doctor bookings paid online: the total the patient agreed to pay. */
  payment?: { amount: number };
}

const calculateDeliveryFee = (value: unknown, mrpTotal: number): number => {
  if (!Array.isArray(value) || !Number.isFinite(mrpTotal) || mrpTotal < 0) return 0;
  const matches = value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    const min = Number(row.min_mrp);
    const max = row.max_mrp == null ? null : Number(row.max_mrp);
    const fee = Number(row.fee);
    if (row.is_active === false || !Number.isFinite(min) || min < 0 || !Number.isFinite(fee) || fee < 0) return [];
    if (max !== null && (!Number.isFinite(max) || max < min)) return [];
    if (mrpTotal < min || (max !== null && mrpTotal > max)) return [];
    return [{ min, max, fee }];
  }).sort((a, b) => {
    const aWidth = a.max === null ? Number.POSITIVE_INFINITY : a.max - a.min;
    const bWidth = b.max === null ? Number.POSITIVE_INFINITY : b.max - b.min;
    return aWidth - bWidth || b.min - a.min;
  });
  return matches[0]?.fee ?? 0;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Authenticate user
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Validate user with anon client
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims) {
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const userId = claimsData.claims.sub as string;

    // ---------------- Zod validation ----------------
    // Items use one of: a UUID id (real test/package/product), OR a synthetic
    // prefixed id (ecg-, ai-, dc-, reorder-) for special flows.
    const SYNTHETIC_PREFIX = /^(ecg|ai|dc|reorder|pkg|bridge|lifecare|doc|physio|bp)-/i;
    const UUID = z.string().uuid();
    // Composite IDs like `{uuid}-{labSlug}` (used by PackageDetailScreen) start with a UUID.
    const UUID_PREFIXED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-.+)?$/i;
    const ItemIdSchema = z.string().min(1).max(120).refine(
      (v) => SYNTHETIC_PREFIX.test(v) || UUID.safeParse(v).success || UUID_PREFIXED.test(v),
      { message: "Item id must be a UUID or a recognized synthetic id" },
    );

    const CartItemSchema = z.object({
      id: ItemIdSchema,
      name: z.preprocess(
        (v) => (v == null || v === "" ? "Test" : v),
        z.string().trim().min(1).max(200),
      ),
      price: z.number().min(0).max(100_000),
      quantity: z.number().int().min(1).max(10),
      familyMemberId: z.string().uuid().nullable().optional(),
      packageId: z.string().uuid().nullable().optional(),
      category: z.string().max(50).nullable().optional(),
      labId: z.string().uuid().nullable().optional(),
      labName: z.string().max(200).nullable().optional(),
      vendorId: z.string().uuid().nullable().optional(),
      // A visit for several people: whose test this line is ("self" or a family member id).
      patientKey: z.string().trim().min(1).max(64).optional(),
    });

    // One person on a visit for several people. Their tests are the cart lines with their key.
    const VisitPatientSchema = z.object({
      key: z.string().trim().min(1).max(64),
      familyMemberId: z.string().uuid().nullable().optional(),
      name: z.string().trim().min(1).max(120),
      age: z.union([z.number().int().min(1).max(120), z.string().regex(/^\d{1,3}$/)]),
      gender: z.string().trim().min(1).max(20),
      phone: z.string().regex(/^\d{10}$/, "Phone must be 10 digits"),
    });

    const RequestSchema = z.object({
      cartItems: z.array(CartItemSchema).min(1).max(50),
      addressId: z.string().uuid().nullable().optional(),
      scheduledDate: z.string().max(40).nullable().optional(),
      scheduledTimeSlot: z.string().max(80).nullable().optional(),
      subtotal: z.number().min(0).max(1_000_000).optional(),
      discount: z.number().min(0).max(1_000_000).optional(),
      total: z.number().min(0).max(1_000_000).optional(),
      paymentMethod: z.enum(["cod", "upi", "card", "netbanking", "wallet", "online"]).nullable().optional(),
      couponCode: z.string().trim().max(30).nullable().optional(),
      offerId: z.string().trim().min(1).max(64).nullable().optional(),
      patientName: z.string().trim().max(120).optional(),
      patientAge: z.union([z.number().int().min(0).max(120), z.string().max(4)]).nullable().optional(),
      patientGender: z.string().max(20).nullable().optional(),
      patientPhone: z.string().regex(/^\d{10}$/, "Phone must be 10 digits").nullable().optional(),
      // Doctor bookings: what the patient wants to discuss.
      reason: z.string().trim().max(500).optional(),
      // Removed option: older app versions may still send it, so it is accepted and ignored.
      preferWomanCollector: z.boolean().optional(),
      labId: z.string().uuid().nullable().optional(),
      labName: z.string().max(200).nullable().optional(),
      vendorId: z.string().uuid().nullable().optional(),
      prescriptionUrl: z.string().url().max(2000).nullable().optional(),
      // Doctor bookings: the patient's own lab orders whose reports go to the doctor.
      sharedReportIds: z.array(z.string().uuid()).max(MAX_SHARED_REPORTS).optional(),
      // Two or more people on one home visit; absent for an ordinary one-person booking.
      patients: z.array(VisitPatientSchema).min(2).max(MAX_VISIT_PEOPLE).optional(),
      // Doctor bookings paid online: the total the patient agreed to pay.
      payment: z.object({ amount: z.number().positive().max(1_000_000) }).optional(),
    });

    const rawBody = await req.json();
    const parsed = RequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return new Response(
        JSON.stringify({ error: "Invalid request", fields: parsed.error.flatten().fieldErrors }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const body = parsed.data as CreateOrderRequest;
    const { cartItems, addressId, scheduledDate, scheduledTimeSlot, discount, paymentMethod, offerId, patientName, patientAge, patientGender, patientPhone, reason, labId, labName, vendorId, prescriptionUrl: clientPrescriptionUrl } = body;

    // Server-side price validation: fetch actual prices from DB
    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // ---------------- A visit for several people ----------------
    // Lab tests collected at one address in one slot; each person gets an order of their own.
    const visitPatients = body.patients ?? null;
    if (visitPatients) {
      const refuse = (error: string) => new Response(
        JSON.stringify({ error, code: "invalid_visit" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
      const keys = visitPatients.map((p) => p.key);
      if (new Set(keys).size !== keys.length) return refuse("The same person is on this booking twice.");
      const isLabTest = (id: string) => !/^(doc|physio|ecg|bp|ai)-/i.test(id);
      if (!cartItems.every((item) => isLabTest(item.id))) {
        return refuse("Only lab tests can be booked for several people together.");
      }
      if (!addressId || !scheduledDate || !scheduledTimeSlot) {
        return refuse("A booking for several people needs an address and a collection time.");
      }
      if (!cartItems.every((item) => item.patientKey && keys.includes(item.patientKey))) {
        return refuse("Every test must be for someone on this booking.");
      }
      if (!keys.every((key) => cartItems.some((item) => item.patientKey === key))) {
        return refuse("Everyone on this booking needs at least one test.");
      }
      const memberIds = visitPatients.map((p) => p.familyMemberId).filter((id): id is string => !!id);
      if (memberIds.length > 0) {
        const { data: owned, error: ownedError } = await adminClient
          .from("family_members")
          .select("id")
          .eq("user_id", userId)
          .in("id", memberIds);
        if (ownedError) {
          console.error("Family member check failed:", errorForLog(ownedError));
          return new Response(JSON.stringify({ error: "Could not check your family members. Please try again." }), {
            status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const ownedIds = new Set((owned ?? []).map((m) => m.id));
        if (!memberIds.every((id) => ownedIds.has(id))) return refuse("A family member on this booking wasn't found.");
      }
      // The line's family member always follows its person, whatever the app sent.
      for (const item of cartItems) {
        item.familyMemberId = visitPatients.find((p) => p.key === item.patientKey)?.familyMemberId ?? undefined;
      }
    }
    const idempotencyKey = req.headers.get("Idempotency-Key") ?? req.headers.get("idempotency-key");

    if (idempotencyKey) {
      const { data: existingAttempt } = await adminClient
        .from("subscription_purchase_attempts")
        .select("response")
        .eq("user_id", userId)
        .eq("idempotency_key", idempotencyKey)
        .not("response", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingAttempt?.response) {
        return new Response(JSON.stringify(existingAttempt.response), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // The collection address's PIN and pin on the map, for the area checks below.
    let addressPincode: string | null = null;
    // The pin saved with this address (the lab sees it on the order), for the lab's distance limit.
    let addressPoint: { latitude: unknown; longitude: unknown } | null = null;
    if (addressId) {
      const { data: addressRow } = await adminClient.from("addresses").select("*").eq("id", addressId).maybeSingle();
      if (addressRow) {
        const pin = String(addressRow.pincode ?? "").trim();
        addressPincode = /^\d{6}$/.test(pin) ? pin : null;
        addressPoint = { latitude: addressRow.latitude, longitude: addressRow.longitude };
      }
    }

    // Like a restaurant's delivery area: the lab must collect at this address's
    // PIN. The app checks first; this stops an old or modified app from booking
    // outside the area. Doctor and physio visits have no lab and skip it.
    const areaLabId = labId || cartItems.find((item) => item.labId)?.labId || null;
    const isLabVisit = cartItems.some((item) => !item.id.startsWith("doc-") && !item.id.startsWith("physio-"));

    // A lab switched off in Admin ("Closed"), or whose bookings are on hold (its BloodLyn
    // wallet is under the minimum), takes no bookings. The cart stops checkout first; this
    // is the rule itself, so an older or modified app can't book it.
    if (areaLabId && isLabVisit && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(areaLabId)) {
      const { data: openLab, error: openError } = await adminClient
        .from("diagnostic_centers")
        .select("name, is_active, bookings_on_hold")
        .eq("id", areaLabId)
        .maybeSingle();
      if (openError) {
        console.warn("Lab status lookup failed, allowing order:", openError.message);
      } else if (openLab && (openLab.is_active === false || openLab.bookings_on_hold === true)) {
        return new Response(
          JSON.stringify({
            error: `${openLab.name || "This lab"} isn't taking bookings right now. Please choose another lab.`,
            code: "lab_closed",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    if (areaLabId && addressPincode && isLabVisit) {
      const { data: areaLab, error: areaError } = await adminClient
        .from("diagnostic_centers")
        .select("*")
        .eq("id", areaLabId)
        .maybeSingle();
      if (areaError) {
        console.warn("Service area lookup failed, allowing order:", areaError.message);
      } else if (areaLab && !labServesPincode(areaLab, addressPincode)) {
        return new Response(
          JSON.stringify({
            error: `This lab does not collect samples at PIN ${addressPincode}. Please choose another lab.`,
            code: "lab_not_serviceable",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      // The lab's own distance limit, from this address's pin (both pins needed, else PINs decide).
      const tooFar = !areaError && areaLab ? labTooFar(areaLab, addressPoint) : null;
      if (tooFar) {
        return new Response(
          JSON.stringify({ error: labTooFarMessage(tooFar), code: "lab_too_far" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    const regularItemIds = cartItems
      .filter((i) => !i.id.startsWith("ecg-") && !i.id.startsWith("ai-") && !i.id.startsWith("dc-") && !i.id.startsWith("reorder-") && !i.id.startsWith("doc-") && !i.id.startsWith("physio-") && !i.id.startsWith("bp-"))
      .map((i) => i.id);

    const priceMap: Record<string, number> = {};
    const knownTestIds = new Set<string>();
    const knownPackageIds = new Set<string>();
    const productTestIdMap: Record<string, string | null> = {};

    if (regularItemIds.length > 0) {
      const { data: tests } = await adminClient
        .from("tests")
        .select("id, price")
        .in("id", regularItemIds);

      if (tests) {
        for (const t of tests) {
          knownTestIds.add(t.id);
          priceMap[t.id] = Number(t.price);
        }
      }

      // Only packages the lab still offers, as the app lists them; a switched-off one
      // stays unresolved and is refused below (item_unavailable).
      const { data: packages } = await adminClient
        .from("test_packages")
        .select("id, price")
        .in("id", regularItemIds)
        .eq("is_active", true);

      if (packages) {
        for (const p of packages) {
          knownPackageIds.add(p.id);
          priceMap[p.id] = Number(p.price);
        }
      }

      const unresolvedItemIds = regularItemIds.filter((id) => priceMap[id] === undefined);
      if (unresolvedItemIds.length > 0) {
        const { data: products } = await adminClient
          .from("products")
          .select("id, price, test_id")
          .in("id", unresolvedItemIds)
          .eq("availability", true);

        if (products) {
          for (const product of products) {
            priceMap[product.id] = Number(product.price);
            productTestIdMap[product.id] = product.test_id || null;
          }
        }
      }
    }

    // Home BP and ECG (bp-{labId}, ecg-{labId}, ecg-{labId}-addon): the lab's own price, and
    // a refusal when the lab has stopped offering it. When the lab can't be read nothing
    // changes (_shared/home-service-price.ts).
    const homeServiceLabIds = [
      ...new Set(cartItems.map((i) => homeServiceLabId(i.id)).filter((id): id is string => !!id)),
    ];
    if (homeServiceLabIds.length > 0) {
      const { data: homeServiceLabs } = await adminClient
        .from("diagnostic_centers")
        .select(HOME_SERVICE_COLUMNS)
        .in("id", homeServiceLabIds);
      for (const item of cartItems) {
        const answer = homeServiceAnswer(item.id, homeServiceLabs);
        if (!answer) continue;
        if ("refused" in answer) {
          return new Response(
            JSON.stringify({ error: answer.refused, code: "item_unavailable" }),
            { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
        priceMap[item.id] = answer.price;
      }
    }

    // Server-side pricing for diagnostic center tests (dc-{labId}-{index})
    const dcItems = cartItems.filter((i) => i.id.startsWith("dc-"));
    if (dcItems.length > 0) {
      // Extract unique lab IDs from dc items
      const dcLabIds = [...new Set(dcItems.map((i) => {
        const parts = i.id.replace("dc-", "").split("-");
        // Format: dc-{uuid}-{index}, reconstruct the UUID (5 parts)
        if (parts.length >= 5) {
          return parts.slice(0, 5).join("-");
        }
        return null;
      }).filter(Boolean))] as string[];

      if (dcLabIds.length > 0) {
        const { data: dcCenters } = await adminClient
          .from("diagnostic_centers")
          .select("id, pricing")
          .in("id", dcLabIds);

        if (dcCenters) {
          for (const center of dcCenters) {
            const pricing = center.pricing as Record<string, number> | null;
            if (pricing) {
              // Map dc items from this center to their prices
              for (const item of dcItems) {
                if (item.id.includes(center.id)) {
                  // Look up price by test name
                  const testPrice = pricing[item.name];
                  if (testPrice != null) {
                    priceMap[item.id] = Number(testPrice);
                  }
                }
              }
            }
          }
        }
      }
    }

    // Fallback pricing for persisted cart rows that lost synthetic IDs (e.g., dc-* IDs)
    const unresolvedLabItems = cartItems.filter((item) =>
      priceMap[item.id] === undefined &&
      !item.id.startsWith("ai-") &&
      !item.id.startsWith("ecg-") &&
      item.labId &&
      item.name
    );

    if (unresolvedLabItems.length > 0) {
      const unresolvedLabIds = [...new Set(unresolvedLabItems.map((item) => item.labId).filter(Boolean))] as string[];
      const { data: unresolvedCenters } = await adminClient
        .from("diagnostic_centers")
        .select("id, pricing")
        .in("id", unresolvedLabIds);

      if (unresolvedCenters) {
        for (const center of unresolvedCenters) {
          const pricing = center.pricing as Record<string, number> | null;
          if (!pricing) continue;

          for (const item of unresolvedLabItems) {
            if (item.labId === center.id) {
              const resolvedPrice = pricing[item.name];
              if (resolvedPrice != null) {
                priceMap[item.id] = Number(resolvedPrice);
              }
            }
          }
        }
      }
    }

    // Server-side pricing for AI-recommended tests (from prescription analysis)
    // These have fixed category-based pricing maintained server-side
    const AI_TEST_PRICES: Record<string, number> = {
      "Blood": 299, "Thyroid": 399, "Liver": 449, "Kidney": 499,
      "Diabetes": 199, "Heart": 599, "Vitamin": 549, "Urine": 149,
      "Imaging": 999, "Other": 399,
    };

    // Log received cart items for debugging, without names: a consultation's has the patient's in it.
    console.log("Cart items received:", JSON.stringify(cartItems.map((i: OrderItemInput) => ({ id: i.id, price: i.price, labId: i.labId }))));
    console.log("Price map resolved:", JSON.stringify(priceMap));

    // Validate and compute server-side subtotal
    let serverSubtotal = 0;
    for (const item of cartItems) {
      const serverPrice = priceMap[item.id];
      if (serverPrice !== undefined) {
        serverSubtotal += serverPrice * item.quantity;
      } else if (item.id.startsWith("ai-")) {
        // AI-recommended tests: look up price by category, ignoring client-supplied price
        const category = item.category || "Other";
        const validCategory = AI_TEST_PRICES[category] !== undefined ? category : "Other";
        const aiPrice = AI_TEST_PRICES[validCategory];
        serverSubtotal += aiPrice * item.quantity;
      } else if (item.id.startsWith("dc-") || item.id.startsWith("doc-") || item.id.startsWith("physio-") || item.id.startsWith("bp-") || item.id.startsWith("ecg-")) {
        // Service / DC / ECG item without server pricing: trust client price (validated by Zod max=100k)
        // For bp- and ecg- items we prefer the lab's server-side price when available.
        console.warn(`Service/DC/ECG item ${item.id} using client price: ${item.price}`);
        priceMap[item.id] = item.price;
        serverSubtotal += item.price * item.quantity;
      } else if (PLAIN_UUID.test(item.id)) {
        // A lab test or package added by its own id, now switched off or removed by the
        // lab: it used to be booked at the old cart's price, for a test the lab no longer does.
        return new Response(
          JSON.stringify({
            error: `"${item.name || "A test in your cart"}" is no longer offered by this lab. Please remove it from your cart.`,
            code: "item_unavailable",
          }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
 else if (item.labId && item.name) {
        // Item with labId but not resolved - likely a diagnostic center test with non-dc prefix
        // Fall back to client price with warning
        console.warn(`Unresolved lab item ${item.id} from lab ${item.labId}, using client price: ${item.price}`);
        priceMap[item.id] = item.price;
        serverSubtotal += item.price * item.quantity;
      } else {
        // Unknown item type - reject with details for debugging
        console.error(`Unknown item rejected: id=${item.id}, price=${item.price}, labId=${item.labId}`);
        return new Response(
          JSON.stringify({ error: `Unknown item in order: ${item.id}` }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // BloodLyn has no coupons: only a lab offer (checked below) lowers the price.
    let serverDiscount = 0;

    // Flat platform fee controlled by Admin Finance & Revenue. Invalid or
    // unavailable settings intentionally resolve to ₹0.
    let platformFee = 0;
    // The same flat platform fee is charged on doctor consultations as on lab tests; the
    // collection fee is for lab tests only (_shared/order-charges.ts).
    const isDoctorOnly = cartItems.length > 0 && cartItems.every((item) => item.id.startsWith("doc-"));
    // A doctor booking at a time the patient picked ("10:30 AM"); null for "as soon as possible".
    const pickedAt = isDoctorOnly ? pickedConsultAt(scheduledDate, scheduledTimeSlot) : null;
    // A doctor booking for one of the doctor's online sessions ("8:00 AM - 10:00 AM", since
    // 17 Dec 2026): the Partner side gives it the session's next token and a likely time.
    const pickedSessionLabel = isDoctorOnly ? pickedSession(scheduledTimeSlot) : null;
    // The app books one consultation at a time. Only one doctor's fee is checked and only one
    // doctor is told, so a request with more would be a booking nobody checked.
    const doctorItems = cartItems.filter((item) => item.id.startsWith("doc-"));
    if (doctorItems.length > 1 || doctorItems.some((item) => item.quantity !== 1)) {
      return new Response(
        JSON.stringify({ error: "Please book one consultation at a time.", code: "one_consultation" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    let consultToken: number | null = null;
    let consultAt: string | null = pickedAt;
    try {
      const adminKey = Deno.env.get("ADMIN_SUPABASE_PUBLISHABLE_KEY");
      if (adminKey) {
        const settingsRes = await fetch(
          "https://yhigcsypzwhbjvaqhhwq.supabase.co/functions/v1/bridge-settings",
          { headers: { apikey: adminKey, Authorization: `Bearer ${adminKey}` } },
        );
        if (settingsRes.ok) {
          const response = await settingsRes.json();
          const raw = response?.data?.lab_test_platform_fee_flat;
          const parsed = typeof raw === "number" || typeof raw === "string" ? Number(raw) : Number.NaN;
          if (Number.isFinite(parsed) && parsed >= 0) platformFee = parsed;
        }
      }
    } catch (e) {
      console.warn("Platform fee lookup failed, using ₹0:", String(e));
    }

    // The selected lab's Partner-managed MRP rule is authoritative. Calculate
    // against the server-validated MRP before discounts, and add it once. A home BP or ECG
    // visit on its own has none: its price includes the visit.
    let collectionFee = 0;
    const selectedLabId = labId || cartItems.find((item) => item.labId)?.labId || null;
    let labOffersRaw: unknown = null;
    if (selectedLabId && !isDoctorOnly) {
      // Offers are read only when one was picked, so orders without one never
      // depend on the offers column.
      const { data: feeCenter, error: feeError } = await adminClient
        .from("diagnostic_centers")
        .select(offerId ? "delivery_fee_rules, offers" : "delivery_fee_rules")
        .eq("id", selectedLabId)
        .maybeSingle();
      if (feeError) console.warn("Collection fee lookup failed, using ₹0:", feeError.message);
      if (!homeVisitIncluded(cartItems.map((item) => item.id))) {
        collectionFee = calculateDeliveryFee(feeCenter?.delivery_fee_rules, serverSubtotal);
      }
      labOffersRaw = (feeCenter as { offers?: unknown } | null)?.offers ?? null;
    }

    // A lab offer replaces the coupon. It must be one of this lab's offers running
    // today (India time) and the server-checked subtotal must reach its minimum;
    // the discount is worked out here, whatever the client showed.
    if (offerId) {
      const offer = selectedLabId
        ? activeLabOffers(labOffersRaw, indiaToday()).find((candidate) => candidate.id === offerId)
        : undefined;
      if (!offer || !offerApplies(offer, serverSubtotal)) {
        return new Response(
          JSON.stringify({
            error: "This offer isn't available for this order any more. Please go back and check your total.",
            code: "offer_unavailable",
          }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      const savings = offerSavings(offer, serverSubtotal);
      serverDiscount = savings.discount;
      if (savings.freeCollection) collectionFee = 0;
      console.log(`Lab offer ${offer.id} (${offer.type}): ₹${savings.discount} off, free collection ${savings.freeCollection}`);
    }

    const charges = bookingCharges({ isDoctorOnly, subtotal: serverSubtotal, discount: serverDiscount, collectionFee, platformFee });
    const netAmount = charges.net;
    const serverTotal = charges.total;
    console.log(`Collection fee: ₹${collectionFee}; flat platform fee: ₹${platformFee}; total ₹${serverTotal}`);

    // A lab is paid at home after the collection, and it's recorded then
    // (_shared/payment-status.ts). A doctor is paid online now, once Admin has switched that
    // on; the payment is taken just before the booking is saved, after every check below.
    let prepaid = false;
    if (isDoctorOnly) {
      const mode = await prepaidSwitch(adminClient as any);
      const problem = paymentProblem(mode, body.payment, { total: serverTotal, platformFee });
      if (problem) {
        return new Response(JSON.stringify(problem.body), {
          status: problem.status, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      prepaid = mode === "on";
    }
    const paymentStatus = prepaid ? PAYMENT_PAID : PAYMENT_DUE;
    const orderStatus = "confirmed";

    // Prescription attached to THIS order in the cart takes priority. It must be a
    // link to this project's own storage (no arbitrary external URLs) and must live
    // in the caller's own folder so one user cannot attach another user's file.
    let prescriptionUrl: string | null = null;
    if (clientPrescriptionUrl) {
      try {
        const parsed = new URL(clientPrescriptionUrl);
        const expectedHost = new URL(supabaseUrl).host;
        const ownsPath =
          parsed.pathname.includes("/order-prescriptions/") &&
          parsed.pathname.includes(`/${userId}/`);
        if (parsed.host === expectedHost && parsed.pathname.includes("/storage/v1/") && ownsPath) {
          prescriptionUrl = clientPrescriptionUrl;
        } else {
          console.warn("Rejected prescription URL (host/path mismatch):", parsed.host);
        }
      } catch {
        console.warn("Rejected malformed prescription URL");
      }
    }
    const hasAttachedPrescription = !!prescriptionUrl;

    // Fallback: most recent AI-analysed prescription for this user
    if (!prescriptionUrl) {
      const { data: prescriptionData } = await adminClient
        .from("user_prescriptions")
        .select("image_url")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (prescriptionData?.image_url) {
        prescriptionUrl = prescriptionData.image_url;
      }
    }

    // Build special instructions
    let specialInstructions: string | null = null;
    const parts: string[] = [];
    if (patientName) {
      parts.push(`Patient: ${patientName} (Age: ${patientAge ?? "N/A"}${patientGender ? `, Gender: ${patientGender}` : ""}${patientPhone ? `, Phone: ${patientPhone}` : ""})`);
    }
    if (prescriptionUrl) {
      parts.push(`Prescription: ${prescriptionUrl}`);
    }
    if (reason) {
      parts.push(`Reason: ${reason.replace(/\|/g, "/")}`);
    }
    if (parts.length > 0) {
      specialInstructions = parts.join(" | ");
    }

    // Extract vendor_id from cart items or request body
    // If a diagnostic center is selected, look up its vendor_id
    // A consultation belongs to the doctor it books, whatever vendorId the app sent: the
    // daily limit, the duplicate check and the doctor's ratings all go by it.
    let orderVendorId = isDoctorOnly ? doctorIdOf(cartItems[0].id) : vendorId || null;
    const firstLabId = labId || cartItems[0]?.labId;
    
    // Only query diagnostic_centers if firstLabId is a valid UUID
    // "doctor-service", "physio-service" etc will cause a Postgres UUID casting error otherwise
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    
    if (!orderVendorId && firstLabId && UUID_REGEX.test(firstLabId)) {
      const { data: centerData } = await adminClient
        .from("diagnostic_centers")
        .select("vendor_id")
        .eq("id", firstLabId)
        .single();
      
      if (centerData?.vendor_id) {
        orderVendorId = centerData.vendor_id;
      }
    }

    // A lab can require a prescription for a test. The app asks for it first;
    // this is the rule itself, so a stale or modified client can't skip it. Only
    // one attached to this order counts, not an older one from the user's history.
    if (orderVendorId && !hasAttachedPrescription) {
      const { data: rxProducts, error: rxError } = await adminClient
        .from("products")
        .select("name, product_name")
        .eq("vendor_id", orderVendorId)
        .eq("availability", true)
        .eq("prescription_required", true);
      if (rxError) {
        console.warn("Prescription rule check failed:", rxError.message);
      } else if (rxProducts && rxProducts.length > 0) {
        const normalizeName = (name?: string | null) => (name ?? "").trim().toLowerCase();
        const flagged = new Set(rxProducts.flatMap((p) => [normalizeName(p.name), normalizeName(p.product_name)]));
        const needsPrescription = cartItems
          .filter((item) => flagged.has(normalizeName(item.name)))
          .map((item) => item.name);
        if (needsPrescription.length > 0) {
          return new Response(
            JSON.stringify({
              error: `A prescription is required for ${needsPrescription.join(", ")}`,
              code: "prescription_required",
              tests: needsPrescription,
            }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      }
    }

    // ---------------- Server-side duplicate-order guard ----------------
    // For callers that send no Idempotency-Key: do not insert a second order
    // when an identical booking (same tests, address, lab, slot and total)
    // already exists from the last 60 seconds. Calls with a key are already
    // protected by it, and each checkout uses a fresh key — so a customer who
    // deliberately books again (another patient, or the same price with
    // different tests) gets a real new order instead of the earlier one back.
    if (!idempotencyKey && !visitPatients) try {
      const since = new Date(Date.now() - 60_000).toISOString();
      let dedupQuery = adminClient
        .from("orders")
        .select("id, order_number")
        .eq("user_id", userId)
        .eq("total", serverTotal)
        .eq("test_name", cartItems.map((item) => item.name).join(" | "))
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1);

      if (orderVendorId) dedupQuery = dedupQuery.eq("vendor_id", orderVendorId);
      if (scheduledDate) dedupQuery = dedupQuery.eq("scheduled_date", scheduledDate);
      if (scheduledTimeSlot) dedupQuery = dedupQuery.eq("scheduled_time_slot", scheduledTimeSlot);
      dedupQuery = addressId ? dedupQuery.eq("address_id", addressId) : dedupQuery.is("address_id", null);

      const { data: existingOrder } = await dedupQuery.maybeSingle();
      if (existingOrder?.id) {
        const dedupResponse = {
          orderId: existingOrder.id,
          orderNumber: existingOrder.order_number,
          total: serverTotal,
          platformFee,
          collectionFee,
          paymentStatus,
          status: orderStatus,
          deduplicated: true,
        };
        if (idempotencyKey) {
          await adminClient.from("subscription_purchase_attempts").insert({
            user_id: userId,
            idempotency_key: idempotencyKey,
            response: dedupResponse,
          });
        }
        return new Response(JSON.stringify(dedupResponse), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } catch (dedupErr) {
      // Never block a real order on the de-dup probe failing.
      console.warn("Duplicate-order probe failed (non-fatal):", dedupErr);
    }

    // An earlier try at this same booking that never reached the doctor, because the server
    // stopped halfway: the patient would be sent back to a consultation the doctor doesn't
    // know about. Close it on both sides, then book afresh below.
    if (pickedSessionLabel && orderVendorId && scheduledDate) {
      const { data: earlier, error: earlierError } = await adminClient
        .from("orders")
        .select("id, status, created_at, consult_token, meet_link, call_status, client_idempotency_key")
        .eq("user_id", userId)
        .eq("vendor_id", orderVendorId)
        .eq("scheduled_date", scheduledDate)
        .eq("test_name", cartItems.map((item) => item.name).join(" | "))
        .eq("status", "confirmed")
        .is("consult_token", null);
      if (earlierError) console.warn("Undelivered booking check failed (non-fatal):", errorForLog(earlierError));
      for (const order of earlier ?? []) {
        const state = undelivered(order);
        if (state === "sending") {
          return new Response(
            JSON.stringify({ error: "Your booking is still being confirmed. Please try again in a minute.", code: "booking_in_progress" }),
            { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
        if (state !== "lost") continue;
        const secret = Deno.env.get("DOCTOR_APPOINTMENT_WEBHOOK_SECRET");
        const told = secret
          ? await deliverToDoctor({ action: "cancel", external_booking_id: order.id, reason: "The booking could not be completed" }, secret, { attempts: 2 })
          : null;
        const { error: closeError } = told?.ok
          ? await adminClient
              .from("orders")
              .update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancellation_reason: "The booking could not reach the doctor", client_idempotency_key: null })
              .eq("id", order.id)
          : { error: null };
        if (!told?.ok || closeError) {
          if (closeError) console.error("Couldn't close an undelivered doctor booking:", errorForLog(closeError));
          return new Response(
            JSON.stringify({ error: "We couldn't reach the doctor just now, so nothing was booked. Please try again.", code: "doctor_unreachable" }),
            { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      }
    }

    // Doctor visibility gate — before we ever create an order for a doctor
    // consultation, re-verify against the partner's approved+active directory.
    // Prevents booking against a doctor that admin has just deleted / suspended
    // even if the client had a stale list cached.
    let doctorChecked = doctorItems.length === 0;
    try {
      const doctorItem = cartItems.find((i) =>
        /^doc-(video-|audio-)?[0-9a-zA-Z_-]+/.test(i.id)
      );
      if (doctorItem) {
        // The doctor phones this number if they can't reach the patient on Google Meet.
        // A consultation can't be booked without one.
        if (!indianMobile(patientPhone)) {
          return new Response(
            JSON.stringify({
              error: "Add a 10-digit mobile number so the doctor can call you.",
              code: "phone_required",
            }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
        const raw = doctorItem.id.replace(/^doc-/, "");
        let doctorIdRaw = raw;
        if (raw.startsWith("video-")) doctorIdRaw = raw.slice(6);
        else if (raw.startsWith("audio-")) doctorIdRaw = raw.slice(6);

        const partnerSecret = Deno.env.get("DOCTOR_APPOINTMENT_WEBHOOK_SECRET");
        if (partnerSecret) {
          const dirRes = await fetch(
            `https://wkhwuzsiehrcvlxfeytf.supabase.co/functions/v1/doctor-directory?status=approved&is_active=true&vendor_type=doctor&doctor_id=${encodeURIComponent(doctorIdRaw)}`,
            { headers: { "x-webhook-secret": partnerSecret }, signal: AbortSignal.timeout(8000) },
          );
          if (dirRes.ok) {
            const body = await dirRes.json().catch(() => null);
            const list = Array.isArray(body)
              ? body
              : Array.isArray(body?.doctors) ? body.doctors : [];
            const match = list.find((d: any) =>
              String(d.id ?? d.doctor_id ?? d.user_id) === String(doctorIdRaw),
            );
            const status = String(match?.verification_status ?? match?.status ?? "").toLowerCase();
            const active = match?.is_active !== false && match?.active !== false;
            const approved = match && (status === "approved" || status === "verified" || status === "");
            if (!match || !approved || !active) {
              return new Response(
                JSON.stringify({
                  error: "This doctor is no longer available for booking.",
                  code: "vendor_not_approved",
                  doctor_id: doctorIdRaw,
                }),
                { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
              );
            }

            const mode = raw.startsWith("video-") ? "video" : raw.startsWith("audio-") ? "audio" : "clinic";
            const realFee = Number(
              mode === "video" ? match.videoCallFee : mode === "audio" ? match.audioCallFee : match.physicalCallFee,
            );
            if (!(realFee > 0) || Number(doctorItem.price) !== realFee) {
              return new Response(
                JSON.stringify({
                  error: realFee > 0
                    ? "The doctor's fee has changed. Please go back and book again."
                    : "This doctor doesn't offer this kind of consultation.",
                  code: "fee_changed",
                }),
                { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
              );
            }

            doctorChecked = true;

            // The doctor switches "Accepting consultations" off when they've had enough
            // bookings; from then on nobody can book them until they switch it back on.
            if (match.available === false) {
              return new Response(
                JSON.stringify({
                  error: "This doctor isn't taking bookings right now. Please try another doctor.",
                  code: "doctor_not_accepting",
                }),
                { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
              );
            }

            // The doctor's daily limit: once that many consultations are booked for the
            // day (cancelled ones don't count), the doctor is full until tomorrow.
            const dailyLimit = Number(match.dailyLimit);
            if (Number.isInteger(dailyLimit) && dailyLimit > 0 && scheduledDate) {
              const { count: bookedThatDay, error: countError } = await adminClient
                .from("orders")
                .select("id", { count: "exact", head: true })
                .eq("vendor_id", doctorIdRaw)
                .eq("scheduled_date", scheduledDate)
                .neq("status", "cancelled");
              if (!countError && (bookedThatDay ?? 0) >= dailyLimit) {
                return new Response(
                  JSON.stringify({
                    error: scheduledDate === indiaToday()
                      ? "This doctor is fully booked for today. Please pick another day or another doctor."
                      : "This doctor is fully booked on that day. Please pick another day or another doctor.",
                    code: "doctor_fully_booked",
                  }),
                  { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
                );
              }
            }

            // A picked time must still be one of the doctor's free times: inside their
            // Consultation Slots, not too soon, and not taken since the screen showed it.
            // A time taken a moment later is refused by the Partner side as well.
            if (pickedAt && scheduledTimeSlot) {
              const slotRes = await fetch(
                `https://wkhwuzsiehrcvlxfeytf.supabase.co/functions/v1/doctor-directory?slots_for=${encodeURIComponent(doctorIdRaw)}&date=${encodeURIComponent(scheduledDate ?? "")}`,
                { headers: { "x-webhook-secret": partnerSecret } },
              );
              const free = slotRes.ok ? (await slotRes.json().catch(() => null))?.slots : null;
              if (Array.isArray(free) && !free.includes(scheduledTimeSlot.trim())) {
                return new Response(
                  JSON.stringify({
                    error: "That time has just been taken. Please pick another time.",
                    code: "slot_taken",
                  }),
                  { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
                );
              }
            }
            // A picked session must still be open with a token left. The Partner side gives
            // out the token itself, so a session that fills up a moment later is refused there.
            if (pickedSessionLabel) {
              const sessionRes = await fetch(
                `https://wkhwuzsiehrcvlxfeytf.supabase.co/functions/v1/doctor-directory?sessions_for=${encodeURIComponent(doctorIdRaw)}&date=${encodeURIComponent(scheduledDate ?? "")}`,
                { headers: { "x-webhook-secret": partnerSecret } },
              );
              const list = sessionRes.ok ? (await sessionRes.json().catch(() => null))?.sessions : null;
              if (Array.isArray(list)) {
                const found = list.find((s: { label?: string }) => s?.label === pickedSessionLabel) as { open?: boolean; reason?: string } | undefined;
                if (!found?.open) {
                  const full = found?.reason === "full";
                  return new Response(
                    JSON.stringify({
                      error: full ? "That session is full now. Please pick another session." : "That session can't be booked any more. Please pick another session.",
                      code: full ? "session_full" : "session_closed",
                    }),
                    { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
                  );
                }
              }
            }
          } else if (dirRes.status === 403) {
            // Partner explicitly rejected — surface uniformly to the client.
            return new Response(
              JSON.stringify({
                error: "This doctor is no longer available for booking.",
                code: "vendor_not_approved",
                doctor_id: doctorIdRaw,
              }),
              { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
            );
          }
        }
      }
    } catch (verifyErr) {
      console.error("Doctor pre-booking verification error:", verifyErr);
    }
    // The fee is the doctor's own, never the app's word for it: when the doctors' side didn't
    // answer, nothing is booked (it couldn't be told about the booking either).
    if (!doctorChecked) {
      return new Response(
        JSON.stringify({ error: "We couldn't reach the doctor just now, so nothing was booked. Please try again.", code: "doctor_unreachable" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // One open booking per patient, doctor, consultation type and day. Each booking
    // attempt sends its own Idempotency-Key, so a second family member (a different
    // name in test_name) or a booking made again after cancelling is a real new booking;
    // only the same person booked twice is sent back to the booking they already have.
    if (isDoctorOnly && orderVendorId && scheduledDate) {
      const { data: openBooking, error: openBookingError } = await adminClient
        .from("orders")
        .select("id, client_idempotency_key")
        .eq("user_id", userId)
        .eq("vendor_id", orderVendorId)
        .eq("scheduled_date", scheduledDate)
        .eq("test_name", cartItems.map((item) => item.name).join(" | "))
        .not("status", "in", "(cancelled,completed,report_ready,report_delivered)")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (openBookingError) console.warn("Doctor duplicate-booking probe failed (non-fatal):", errorForLog(openBookingError));
      // The same key means this very request is being retried: the insert below returns it.
      if (openBooking?.id && (!idempotencyKey || openBooking.client_idempotency_key !== idempotencyKey)) {
        return new Response(
          JSON.stringify({
            error: "You already have this booking with the doctor for that day.",
            code: "already_booked",
            orderId: openBooking.id,
          }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    // Re-read Partner capacity immediately before insertion. The frontend's
    // remaining count is informational only and is never trusted here.
    let slotCapacity: number | null = null;
    // Lab collection slots only: a doctor booking is for a day, with no collection slot.
    if (!isDoctorOnly && orderVendorId && scheduledDate && scheduledTimeSlot) {
      const normalizedSlot = normalizeCollectionSlot(scheduledTimeSlot);
      if (!normalizedSlot) {
        return new Response(JSON.stringify({ error: "Invalid collection time slot", code: "invalid_slot" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      // The app hides these times too; this stops an old screen or a slow checkout.
      const tooSoon = slotNoticeProblem(scheduledDate, normalizedSlot.normalized);
      if (tooSoon) {
        return new Response(JSON.stringify({ error: tooSoon, code: "slot_too_soon" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const partnerAnon = Deno.env.get("PARTNER_SUPABASE_ANON_KEY");
      if (!partnerAnon) {
        return new Response(JSON.stringify({ error: "Slot availability is temporarily unavailable. Please try again.", code: "capacity_unavailable" }), {
          status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const slotDate = new Date(`${scheduledDate.slice(0, 10)}T12:00:00+05:30`);
      const dayOfWeek = slotDate.getUTCDay();
      try {
        const capacityUrl = new URL("https://wkhwuzsiehrcvlxfeytf.supabase.co/rest/v1/lab_time_slots");
        capacityUrl.searchParams.set("select", "is_open,slot_capacities");
        capacityUrl.searchParams.set("lab_user_id", `eq.${orderVendorId}`);
        capacityUrl.searchParams.set("day_of_week", `eq.${dayOfWeek}`);
        capacityUrl.searchParams.set("limit", "1");
        const capacityResponse = await fetch(capacityUrl, {
          headers: { apikey: partnerAnon, Authorization: `Bearer ${partnerAnon}` },
          signal: AbortSignal.timeout(5000),
        });
        if (!capacityResponse.ok) throw new Error(`Partner capacity returned ${capacityResponse.status}`);
        const capacityRows = await capacityResponse.json();
        const capacityRow = Array.isArray(capacityRows) ? capacityRows[0] : null;
        const parsedCapacities = parseSlotCapacities(capacityRow?.slot_capacities);
        slotCapacity = capacityRow?.is_open === true ? parsedCapacities[normalizedSlot.id] : 0;
        if (slotCapacity === null) throw new Error("Partner capacity is missing for this slot");
      } catch (capacityError) {
        console.error("Partner slot capacity lookup failed:", capacityError);
        return new Response(JSON.stringify({ error: "Slot availability is temporarily unavailable. Please try again.", code: "capacity_unavailable" }), {
          status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // An order_items row with its server-checked price.
    const orderItemRow = (item: OrderItemInput, orderId: string) => {
      const isSpecialItem = item.id.startsWith("ecg-") || item.id.startsWith("ai-") || item.id.startsWith("dc-") || item.id.startsWith("reorder-") || item.id.startsWith("doc-") || item.id.startsWith("physio-") || item.id.startsWith("bp-");
      const isPackageItem = knownPackageIds.has(item.id);
      const mappedProductTestId = productTestIdMap[item.id];

      // Only set test_id if the ID actually exists in the tests table
      // mappedProductTestId comes from products.test_id but may reference a non-existent test
      const resolvedTestId = isSpecialItem
        ? null
        : (mappedProductTestId && knownTestIds.has(mappedProductTestId))
          ? mappedProductTestId
          : isPackageItem
            ? null
            : knownTestIds.has(item.id)
              ? item.id
              : null;

      const resolvedPackageId = isPackageItem
        ? (item.packageId || item.id)
        : (item.packageId || null);

      return {
        order_id: orderId,
        test_id: resolvedTestId,
        package_id: resolvedPackageId,
        quantity: item.quantity,
        price: unitPrice(item),
        family_member_id: item.familyMemberId || null,
      };
    };
    function unitPrice(item: OrderItemInput): number {
      if (priceMap[item.id] !== undefined) return priceMap[item.id];
      if (item.id.startsWith("ai-")) {
        return AI_TEST_PRICES[AI_TEST_PRICES[item.category || "Other"] !== undefined ? (item.category || "Other") : "Other"];
      }
      return item.price;
    }

    // Tell the Partner hub about a new lab order. Never fatal for the order.
    const notifyPartner = async (record: Record<string, unknown>, items: OrderItemInput[]) => {
      try {
        const resp = await fetch(`${supabaseUrl}/functions/v1/partner-hub-webhook`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${supabaseServiceKey}` },
          body: JSON.stringify({
            type: "INSERT",
            table: "orders",
            schema: "public",
            record,
            old_record: null,
            // Authoritative per-test line items (one object per test) so the
            // partner hub never has to split a concatenated test_name string.
            line_items: items.map((item) => ({
              name: item.name || "Diagnostic Test",
              price: unitPrice(item),
              quantity: item.quantity ?? 1,
            })),
          }),
          // Await (with timeout) so the isolate isn't torn down before the
          // partner hub receives the order.
          signal: AbortSignal.timeout(8000),
        });
        console.log("Partner hub webhook status:", resp.status);
      } catch (e) {
        console.error("Partner notification error (non-blocking):", e);
      }
    };

    if (visitPatients) {
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
        status, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
      const people = visitPatients.map((person) => ({
        person,
        items: cartItems.filter((item) => item.patientKey === person.key),
      }));
      const shares = splitVisitCharges({
        subtotals: people.map(({ items }) => items.reduce((sum, item) => sum + unitPrice(item) * item.quantity, 0)),
        discount: serverDiscount,
        collectionFee: charges.collectionFee,
        platformFee: charges.platformFee,
        labOffer: !!offerId,
      });
      const names = people.map(({ person }) => person.name);
      const visitNote = `Home visit for ${people.length} people, collect together: ${names.join(", ")}`;
      const sharedNotes = [
        prescriptionUrl ? `Prescription: ${prescriptionUrl}` : null,
      ].filter(Boolean) as string[];

      const visitRows = people.map(({ person, items }, index) => ({
        user_id: userId,
        address_id: addressId,
        scheduled_date: scheduledDate,
        scheduled_time_slot: scheduledTimeSlot,
        subtotal: shares[index].subtotal,
        discount: shares[index].discount,
        total: shares[index].total,
        payment_method: paymentMethod || null,
        status: orderStatus,
        payment_status: paymentStatus,
        special_instructions: [
          `Patient: ${person.name} (Age: ${person.age}, Gender: ${person.gender}, Phone: ${person.phone})`,
          visitNote,
          ...sharedNotes,
        ].join(" | "),
        vendor_id: orderVendorId,
        lab_name: labName || items[0]?.labName || null,
        test_name: items.map((item) => item.name).join(" | "),
        // One key per order (the column is unique per user); the first carries the checkout's own.
        client_idempotency_key: idempotencyKey ? (index === 0 ? idempotencyKey : `${idempotencyKey}#${index + 1}`) : null,
        family_member_id: person.familyMemberId || null,
        collection_fee: shares[index].collectionFee,
        platform_fee: shares[index].platformFee,
        lab_amount: shares[index].labAmount,
      }));

      // The answer for this visit, also sent back when the same checkout is retried.
      const visitResponse = (orders: Array<{ id: string; order_number?: string | null; total?: number | string | null; family_member_id?: string | null; test_name?: string | null; visit_group_id?: string | null }>) => {
        const lead = orders[0];
        return {
          orderId: lead.id,
          orderNumber: lead.order_number ?? null,
          total: charges.total,
          platformFee: charges.platformFee,
          collectionFee: charges.collectionFee,
          paymentStatus,
          status: orderStatus,
          visitGroupId: lead.visit_group_id ?? null,
          orders: orders.map((order, index) => ({
            orderId: order.id,
            orderNumber: order.order_number ?? null,
            patientName: people[index]?.person.name ?? "Patient",
            total: Number(order.total ?? 0),
            tests: String(order.test_name ?? "").split(" | ").filter(Boolean),
          })),
        };
      };

      const { data: created, error: visitError } = await adminClient.rpc("create_visit_orders_with_slot_capacity", {
        _orders: visitRows,
        _slot_capacity: slotCapacity,
      });

      if (visitError || !Array.isArray(created) || created.length !== people.length) {
        const slotFull = visitError?.details === "slot_capacity_reached" || !!visitError?.message?.includes("fully booked");
        // A retry whose first try took the slot's last places is refused as "full":
        // look for that first try's visit as for a duplicate.
        if (((visitError as { code?: string } | null)?.code === "23505" || slotFull) && idempotencyKey) {
          const { data: lead } = await adminClient
            .from("orders")
            .select("visit_group_id")
            .eq("user_id", userId)
            .eq("client_idempotency_key", idempotencyKey)
            .maybeSingle();
          if (lead?.visit_group_id) {
            const { data: existing } = await adminClient
              .from("orders")
              .select("id, order_number, total, family_member_id, test_name, visit_group_id, created_at")
              .eq("visit_group_id", lead.visit_group_id)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true });
            if (existing?.length) return json({ ...visitResponse(existing), deduplicated: true });
          }
        }
        if (slotFull) {
          return json({ error: "This collection slot has just filled up. Please choose another time.", code: "slot_capacity_reached" }, 409);
        }
        if (visitError?.details === "lab_paused") return json({ error: LAB_PAUSED_TEXT, code: "lab_paused" }, 409);
        console.error("Visit order creation error:", errorForLog(visitError));
        return json({ error: "Failed to create order" }, 500);
      }

      // The database returns the orders in the order they were sent.
      const orders = created as Array<Record<string, any>>;
      const itemRows = orders.flatMap((order, index) => people[index].items.map((item) => orderItemRow(item, order.id)));
      const { error: visitItemsError } = await adminClient.from("order_items").insert(itemRows);
      if (visitItemsError) {
        console.error("Visit order items error:", errorForLog(visitItemsError));
        await adminClient.from("orders").delete().in("id", orders.map((order) => order.id));
        return json({ error: "Failed to create order items" }, 500);
      }

      for (const [index, order] of orders.entries()) {
        await notifyPartner({ ...order, visit_size: people.length, visit_people: names }, people[index].items);
      }

      const response = visitResponse(orders as any);
      if (idempotencyKey) {
        await adminClient.from("subscription_purchase_attempts").insert({
          user_id: userId,
          idempotency_key: idempotencyKey,
          response,
        });
      }
      return json(response);
    }

    // The lab reports the patient chose to show the doctor: only their own, with a file.
    let sharedReports: SharedReport[] = [];
    if (isDoctorOnly && body.sharedReportIds?.length) {
      const { data: reportRows, error: reportError } = await adminClient
        .from("orders")
        .select("id, test_name, lab_name, updated_at, report_url")
        .eq("user_id", userId)
        .in("id", body.sharedReportIds.slice(0, MAX_SHARED_REPORTS))
        .not("report_url", "is", null);
      if (reportError) {
        console.error("Couldn't read the reports to share:", errorForLog(reportError));
        return new Response(
          JSON.stringify({ error: "Couldn't attach your reports just now. Please try again.", code: "reports_unavailable" }),
          { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      sharedReports = sharedReportsFrom(reportRows, body.sharedReportIds);
    }

    // The payment, now that everything has been checked: only a paid consultation is booked.
    // From here on, a booking that can't be made gives the money back.
    let payment: TakenPayment | null = null;
    if (prepaid) {
      const taken = await takePayment(adminClient as any, {
        userId,
        doctorId: String(orderVendorId),
        doctorName: consultInfo({ test_name: cartItems[0].name })?.doctorName ?? "Doctor",
        fee: netAmount,
        platformFee: charges.platformFee,
        key: idempotencyKey || crypto.randomUUID(),
      });
      if (!isTaken(taken)) {
        return new Response(JSON.stringify(taken.body), {
          status: taken.status, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      payment = taken;
    }

    // Create order through an advisory-lock transaction. Concurrent requests
    // for the same vendor/date/normalized slot are serialized in PostgreSQL.

    // The `client_idempotency_key` column has a partial UNIQUE index on
    // (user_id, client_idempotency_key) — if the same checkout retries
    // (double-tap, StrictMode, network retry), Postgres rejects the
    // duplicate with code 23505 and we return the existing order.
    const orderInsert = {
        user_id: userId,
        address_id: addressId || null,
        scheduled_date: scheduledDate || null,
        scheduled_time_slot: scheduledTimeSlot || null,
        subtotal: serverSubtotal,
        discount: serverDiscount,
        total: serverTotal,
        payment_method: prepaid ? "online" : paymentMethod || null,
        status: orderStatus,
        payment_status: paymentStatus,
        coupon_code: null,
        special_instructions: specialInstructions,
        vendor_id: orderVendorId,
        lab_name: labName || cartItems[0]?.labName || null,
        test_name: cartItems.map(item => item.name).join(" | "),
        client_idempotency_key: idempotencyKey || null,
        // A doctor booking at a picked time has its time from the start (only the server
        // may set it): the booking shows it and the phone reminds the patient.
        ...(pickedAt ? { consult_at: pickedAt } : {}),
        ...(sharedReports.length ? { shared_report_ids: sharedReports.map((r) => r.id) } : {}),
      };
    // Lab orders go through the collection-slot capacity check in the database. A doctor
    // booking has no collection slot ("As soon as possible" / "Any time that day"), so it
    // is inserted as is.
    const { data: orderData, error: orderError } = isDoctorOnly
      ? await adminClient.from("orders").insert(orderInsert).select().single()
      : await adminClient
          .rpc("create_order_with_slot_capacity", {
            _order: orderInsert,
            _slot_capacity: slotCapacity,
          })
          .single();

    if (orderError) {
      const slotFull = (orderError as { details?: string; message?: string }).details === "slot_capacity_reached" || orderError.message?.includes("fully booked");
      // Postgres unique-violation → another request with the same idempotency key
      // already created the order. Return that existing order instead of erroring.
      // A retry of a checkout whose first try took the slot's last place is refused
      // as "full" before the duplicate is noticed, so that is checked the same way.
      if (((orderError as { code?: string }).code === "23505" || slotFull) && idempotencyKey) {
        const { data: existing } = await adminClient
          .from("orders")
          .select("id, order_number, total, payment_status, status")
          .eq("user_id", userId)
          .eq("client_idempotency_key", idempotencyKey)
          .maybeSingle();
        if (existing?.id) {
          // The same attempt's payment belongs to the booking it already made. A new payment
          // for a booking since cancelled goes back.
          if (payment && (existing.status === "cancelled" || !(await linkPayment(adminClient as any, payment.id, existing.id)))) {
            await returnPayment(adminClient as any, payment);
          }
          return new Response(
            JSON.stringify({
              orderId: existing.id,
              orderNumber: existing.order_number,
              total: Number(existing.total),
              collectionFee,
              platformFee,
              paymentStatus: existing.payment_status,
              status: existing.status,
              deduplicated: true,
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      }
      if (slotFull) {
        return new Response(
          JSON.stringify({ error: "This collection slot has just filled up. Please choose another time.", code: "slot_capacity_reached" }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      if ((orderError as { details?: string }).details === "lab_paused") {
        return new Response(
          JSON.stringify({ error: LAB_PAUSED_TEXT, code: "lab_paused" }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      console.error("Order creation error:", errorForLog(orderError));
      const back = await returnPayment(adminClient as any, payment);
      return new Response(
        JSON.stringify({ error: payment ? `We couldn't make your booking just now.${back.note} Please try again.` : "Failed to create order", refunded: back.refunded }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // The payment is this booking's from now on.
    if (payment && !(await linkPayment(adminClient as any, payment.id, orderData.id))) {
      await adminClient.from("orders").delete().eq("id", orderData.id);
      const back = await returnPayment(adminClient as any, payment);
      return new Response(
        JSON.stringify({ error: `We couldn't make your booking just now.${back.note} Please try again.`, refunded: back.refunded }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // The lab's share, saved apart from BloodLyn's platform fee so the partner portal
    // can show labs their own amount only. A lab offer is the lab's own discount; a
    // coupon is BloodLyn's, so it doesn't reduce what the lab earns.
    if (!isDoctorOnly) {
      const labDiscount = offerId ? serverDiscount : 0;
      const moneySplit = {
        collection_fee: collectionFee,
        platform_fee: platformFee,
        lab_amount: Math.max(0, serverSubtotal - labDiscount) + collectionFee,
      };
      const { error: splitError } = await adminClient.from("orders").update(moneySplit).eq("id", orderData.id);
      if (splitError) console.error("Could not save the lab's amount on the order:", splitError.message);
      else Object.assign(orderData, moneySplit);
    }

    // Create order items with server-validated prices
    const orderItems = cartItems.map((item) => orderItemRow(item, orderData.id));

    const { error: itemsError } = await adminClient
      .from("order_items")
      .insert(orderItems);

    if (itemsError) {
      console.error("Order items error:", errorForLog(itemsError));
      // Cleanup: delete the order
      await adminClient.from("orders").delete().eq("id", orderData.id);
      const back = await returnPayment(adminClient as any, payment);
      return new Response(
        JSON.stringify({ error: payment ? `We couldn't make your booking just now.${back.note} Please try again.` : "Failed to create order items", refunded: back.refunded }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Notify partner hub (replaces pg_net trigger). A doctor-only booking is not a lab
    // order: it goes to the doctor's appointments (below), never into the labs' queue.
    if (!isDoctorOnly) await notifyPartner(orderData, cartItems);

    // Doctor-consultation webhook — send the booking to the doctor in the Partner
    // project. Detects cart items whose id matches doc-video-{doctorId},
    // doc-audio-{doctorId}, or doc-{doctorId}. A booking the doctor never receives is
    // worse than no booking, so if it can't be delivered the order is taken back and
    // the patient is asked to try again.
    let doctorDeliveryFailure: { refused: boolean; code: string | null } | null = null;
    try {
      const doctorItem = cartItems.find((i) =>
        /^doc-(video-|audio-)?[0-9a-zA-Z_-]+/.test(i.id)
      );
      const doctorWebhookSecret = Deno.env.get("DOCTOR_APPOINTMENT_WEBHOOK_SECRET");

      if (doctorItem && !doctorWebhookSecret) {
        console.error("DOCTOR_APPOINTMENT_WEBHOOK_SECRET is not set: the booking can't reach the doctor");
        doctorDeliveryFailure = { refused: false, code: null };
      }

      if (doctorItem && doctorWebhookSecret) {
        const raw = doctorItem.id.replace(/^doc-/, "");
        let mode: "video" | "audio" | "in_clinic" = "in_clinic";
        let doctorIdRaw = raw;
        if (raw.startsWith("video-")) { mode = "video"; doctorIdRaw = raw.slice(6); }
        else if (raw.startsWith("audio-")) { mode = "audio"; doctorIdRaw = raw.slice(6); }

        let formattedTime: string | null = null;
        if (scheduledTimeSlot) {
          // First time in the slot: "10:30 AM", or "6 AM" in "Morning (6 AM - 8 AM)".
          const match = scheduledTimeSlot.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i);
          if (match) {
            let hour = parseInt(match[1], 10);
            const minute = match[2] ?? "00";
            const ampm = match[3].toUpperCase();
            if (ampm === "PM" && hour < 12) hour += 12;
            if (ampm === "AM" && hour === 12) hour = 0;
            formattedTime = `${hour.toString().padStart(2, "0")}:${minute}`;
          }
        }
        const istToday = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
        const scheduledAt = formattedTime && scheduledDate
          ? `${scheduledDate}T${formattedTime}:00+05:30`
          : !scheduledDate || scheduledDate <= istToday
            ? new Date().toISOString()
            : `${scheduledDate}T00:00:00+05:30`;

        // Fetch patient email for the webhook
        let patientEmail: string | null = null;
        try {
          const { data: profile } = await adminClient
            .from("profiles")
            .select("email")
            .eq("id", userId)
            .maybeSingle();
          patientEmail = profile?.email ?? null;
        } catch (_) { /* non-fatal */ }

        const payload = {
          external_booking_id: orderData.id,
          doctor_id: doctorIdRaw,
          patient_user_id: userId,
          patient_name: patientName || "Patient",
          patient_phone: patientPhone ?? null,
          patient_email: patientEmail,
          patient_age: patientAge ?? null,
          patient_gender: patientGender ?? null,
          scheduled_at: scheduledAt,
          mode,
          // The doctor's own fee only: the platform fee is BloodLyn's and stays hidden
          // from doctors, as it does from labs.
          fee: charges.doctorFee,
          symptoms: reason || specialInstructions,
          // A picked time is the consultation's time from the start: the doctor only adds
          // the Google Meet link (and can still change the time).
          ...(pickedAt ? { consult_at: pickedAt } : {}),
          // A booked online session: the Partner side answers with the token and likely time.
          ...(pickedSessionLabel ? { session: pickedSessionLabel, session_date: scheduledDate } : {}),
          // Reports the patient chose to show the doctor for this consultation.
          ...(sharedReports.length ? { shared_reports: sharedReports } : {}),
        };

        // Awaited, and tried again on failure: Supabase ends a function once it has
        // answered, so a fire-and-forget fetch was cut off and the booking was lost.
        const delivery = await deliverToDoctor(payload, doctorWebhookSecret);
        if (delivery.ok && pickedSessionLabel) {
          // The session's token and the patient's likely time, as the doctor's side gave them.
          const appointment = (delivery.body as { appointment?: { token_no?: unknown; consult_at?: unknown } } | null)?.appointment;
          consultToken = Number.isInteger(appointment?.token_no) ? (appointment?.token_no as number) : null;
          const likely = typeof appointment?.consult_at === "string" ? appointment.consult_at : null;
          consultAt = likely;
          const { error: tokenError } = await adminClient
            .from("orders")
            .update({ consult_token: consultToken, ...(likely ? { consult_at: likely } : {}) })
            .eq("id", orderData.id);
          if (tokenError) console.error("Couldn't save the session token on the order:", errorForLog(tokenError));
        }
        if (!delivery.ok) {
          doctorDeliveryFailure = { refused: delivery.refused, code: delivery.code };
          // An attempt may have landed even though its answer didn't: take it back.
          if (!delivery.refused) {
            await deliverToDoctor(
              { action: "cancel", external_booking_id: orderData.id, reason: "The booking could not be completed" },
              doctorWebhookSecret,
              { attempts: 1, timeoutMs: 4000 },
            );
          }
        }
      }
    } catch (e) {
      console.error("Doctor webhook dispatch error:", errorForLog(e));
      if (isDoctorOnly) doctorDeliveryFailure = { refused: false, code: null };
    }

    if (doctorDeliveryFailure && isDoctorOnly) {
      await adminClient.from("order_items").delete().eq("order_id", orderData.id);
      const { error: undoError } = await adminClient.from("orders").delete().eq("id", orderData.id);
      if (undoError) {
        console.error("Couldn't remove the undelivered doctor booking; cancelling it instead:", errorForLog(undoError));
        await adminClient
          .from("orders")
          // Freeing the key lets the patient's retry place a fresh booking.
          .update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancellation_reason: "The booking could not reach the doctor", client_idempotency_key: null })
          .eq("id", orderData.id);
      }
      const back = await returnPayment(adminClient as any, payment);
      const notApproved = doctorDeliveryFailure.refused && doctorDeliveryFailure.code === "vendor_not_approved";
      // Another patient took the same time a moment earlier (the Partner side keeps one
      // booking per doctor and time).
      const slotTaken = doctorDeliveryFailure.refused && doctorDeliveryFailure.code === "slot_taken";
      // The session filled up or closed a moment earlier.
      const sessionClosed = doctorDeliveryFailure.refused && doctorDeliveryFailure.code === "session_closed";
      const sessionFull = doctorDeliveryFailure.refused && (doctorDeliveryFailure.code === "session_full" || (slotTaken && !!pickedSessionLabel));
      const why = notApproved
        ? { error: "This doctor is no longer available for booking.", code: "vendor_not_approved" }
        : sessionClosed
          ? { error: "That session can't be booked any more. Please pick another session.", code: "session_closed" }
          : sessionFull
            ? { error: "That session is full now. Please pick another session.", code: "session_full" }
            : slotTaken
              ? { error: "That time has just been taken. Please pick another time.", code: "slot_taken" }
              : { error: "We couldn't reach the doctor just now, so nothing was booked. Please try again.", code: "doctor_unreachable" };
      return new Response(
        JSON.stringify({ ...why, error: why.error + back.note, refunded: back.refunded }),
        { status: notApproved || slotTaken || sessionClosed || sessionFull ? 409 : 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // The doctor's side has the booking: tell the patient, in the bell and on their phone.
    // An alert that can't be written never undoes the booking; the appointment page shows it.
    if (isDoctorOnly) {
      const { error: alertError } = await adminClient
        .from("patient_notifications")
        .upsert(consultBookedAlert(orderData, userId, { token: consultToken, at: consultAt }), { onConflict: "user_id,dedupe_key", ignoreDuplicates: true });
      if (alertError) console.error("Couldn't add the booking to the patient's inbox:", errorForLog(alertError));
    }

    const responsePayload = {
      orderId: orderData.id,
      orderNumber: orderData.order_number,
      ...(consultToken ? { consultToken } : {}),
      ...(payment ? { paid: payment.amount, demoPayment: payment.demo } : {}),
      total: serverTotal,
      platformFee,
      collectionFee,
      paymentStatus,
      status: orderStatus,
    };

    if (idempotencyKey) {
      await adminClient.from("subscription_purchase_attempts").insert({
        user_id: userId,
        idempotency_key: idempotencyKey,
        response: responsePayload,
      });
    }

    return new Response(JSON.stringify(responsePayload), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("Unexpected error:", errorForLog(err));
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
