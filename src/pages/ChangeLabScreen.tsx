import { useMemo, useState } from "react";
import { isLabClosed } from "@/lib/lab-reliability";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, FlaskConical, Home as HomeIcon, Loader2, MapPin, SearchX } from "lucide-react";
import { toast } from "sonner";
import MobileLayout from "@/components/layout/MobileLayout";
import ScreenHeader from "@/components/layout/ScreenHeader";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LabAvatar, LabOpenBadge, LabRating } from "@/components/labs/lab-display";
import { useCart } from "@/contexts/CartContext";
import { supabase } from "@/integrations/supabase/client";
import { useUserPincode, labServesPincode, labReachesPoint } from "@/hooks/useUserPincode";
import { usePatientPoint } from "@/hooks/usePatientPoint";
import { useSEO } from "@/hooks/useSEO";
import { testNameParts } from "@/utils/simplify-test-name";
import { labOffers, type LabOffer, type LabProduct, type SwitchLab } from "@/lib/lab-switch";
import type { RebookState } from "@/lib/rebook";

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** How a lab's price for these tests compares with the cart's now. */
function priceNote(total: number, current: number): { text: string; tone: string } | null {
  if (!current) return null;
  const diff = total - current;
  if (diff === 0) return { text: "Same price", tone: "text-muted-foreground" };
  if (diff < 0) return { text: `${rupees(-diff)} less`, tone: "text-emerald-600 dark:text-emerald-400" };
  return { text: `${rupees(diff)} more`, tone: "text-amber-600 dark:text-amber-400" };
}

/**
 * Choose another lab for the tests in the cart: only open labs that collect at the
 * patient's PIN and do every one of these tests, each with its own price. Choosing one
 * moves the cart there as that lab's own tests (lib/lab-switch), and the patient carries
 * on from the cart with their details as they were.
 */
const ChangeLabScreen = () => {
  useSEO({ title: "Choose another lab | BloodLyn", description: "Move your tests to another lab near you." });
  const navigate = useNavigate();
  const cart = useCart();
  const { items, replaceCart } = cart;
  // From a cancelled booking ("Book this test from another lab") rather than the cart.
  const rebook = (useLocation().state as { rebook?: RebookState } | null)?.rebook ?? null;
  const currentLabId = rebook ? null : cart.currentLabId;
  const currentLabName = rebook ? rebook.labName : cart.currentLabName;
  const subtotal = rebook ? rebook.subtotal : cart.subtotal;
  const cartHasOtherTests = !!rebook && items.length > 0;
  const { pincode } = useUserPincode();
  const patientAt = usePatientPoint(pincode);
  const [moving, setMoving] = useState<string | null>(null);

  const tests = useMemo(() => rebook?.tests ?? items.filter((item) => !!item.labId), [rebook, items]);
  const testKey = tests.map((t) => t.name).join("|");

  const { data: offers, isLoading, isError, refetch } = useQuery({
    queryKey: ["change-lab", testKey, pincode, currentLabId, rebook?.vendorId ?? null, patientAt?.latitude ?? null, patientAt?.longitude ?? null],
    enabled: tests.length > 0,
    staleTime: 60_000,
    queryFn: async (): Promise<LabOffer[]> => {
      const { data: labs, error } = await supabase.from("diagnostic_centers").select("*").order("rating", { ascending: false });
      if (error) throw error;
      const nearby = ((labs ?? []) as unknown as SwitchLab[]).filter(
        (lab) =>
          !isLabClosed(lab) &&
          lab.id !== currentLabId &&
          !(rebook?.vendorId && lab.vendor_id === rebook.vendorId) &&
          labServesPincode(lab as never, pincode) &&
          labReachesPoint(lab, patientAt),
      );
      const vendorIds = nearby.map((lab) => lab.vendor_id).filter((id): id is string => !!id);
      if (vendorIds.length === 0) return [];
      const { data: products, error: productsError } = await supabase
        .from("products")
        .select("*")
        .in("vendor_id", vendorIds)
        .eq("availability", true);
      if (productsError) throw productsError;
      return labOffers(tests, nearby, (products ?? []) as unknown as LabProduct[], currentLabId);
    },
  });

  const moveTo = (offer: LabOffer) => {
    if (moving) return;
    setMoving(offer.lab.id);
    // A cancelled booking starts a fresh cart with that lab's tests (one lab per cart).
    const others = rebook ? [] : items.filter((item) => !item.labId);
    replaceCart([...offer.items, ...others]);
    navigate("/cart", { replace: true });
  };

  return (
    <MobileLayout showNav={false}>
      <ScreenHeader title="Choose another lab" />

      <div className="space-y-4 px-4 pb-10 pt-2">
        {/* What's moving */}
        <section className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
            {rebook ? "Book again at another lab" : currentLabName ? `Moving from ${currentLabName}` : "Your tests"}
          </p>
          <ul className="mt-2.5 flex flex-wrap gap-1.5">
            {tests.map((t) => (
              <li key={t.id} className="inline-flex items-center gap-1.5 rounded-full bg-primary/8 px-2.5 py-1 text-xs font-semibold text-foreground ring-1 ring-primary/15">
                <FlaskConical className="h-3 w-3 text-primary" aria-hidden />
                {testNameParts(t.name).title}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs leading-snug text-muted-foreground">
            These labs collect at your address{pincode ? ` (PIN ${pincode})` : ""} and do {tests.length === 1 ? "this test" : `all ${tests.length} tests`}.
            {rebook ? " Each lab's own price is shown; check it before you book." : ""}
          </p>
          {cartHasOtherTests && (
            <p className="mt-2 text-xs font-semibold leading-snug text-amber-700 dark:text-amber-400">
              Choosing a lab replaces the tests now in your cart.
            </p>
          )}
        </section>

        {tests.length === 0 ? (
          <Empty
            title="Your cart has no lab tests"
            text="Add tests from a lab near you."
            primary={{ label: "Browse labs", to: "/partner-labs" }}
            navigate={navigate}
          />
        ) : isLoading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Finding labs">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex gap-3 rounded-2xl border border-border/60 bg-card p-4">
                <Skeleton className="h-14 w-14 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                  <Skeleton className="h-9 w-full rounded-xl" />
                </div>
              </div>
            ))}
          </div>
        ) : isError ? (
          <div className="rounded-2xl border border-border/70 bg-card p-6 text-center">
            <p className="text-sm font-bold text-foreground">Couldn't load labs</p>
            <p className="mt-1 text-xs text-muted-foreground">Check your connection and try again.</p>
            <Button variant="outline" className="mt-4 rounded-xl" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : !offers || offers.length === 0 ? (
          <Empty
            title="No other lab near you does all of these"
            text="Remove a test from your cart to see more labs, or look through the labs near you."
            primary={{ label: "Back to cart", to: "/cart" }}
            secondary={{ label: "Browse labs", to: "/partner-labs" }}
            navigate={navigate}
          />
        ) : (
          <>
            <p className="px-1 text-xs font-semibold text-muted-foreground">
              {offers.length} {offers.length === 1 ? "lab" : "labs"} near you · cheapest first
            </p>
            <ul className="space-y-3">
              {offers.map((offer, index) => {
                const note = priceNote(offer.total, subtotal);
                const busy = moving === offer.lab.id;
                return (
                  <li key={offer.lab.id} className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm">
                    <div className="flex gap-3">
                      <LabAvatar name={offer.lab.name} logoUrl={offer.lab.logo_url} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="truncate text-[15px] font-bold text-foreground">{offer.lab.name}</h3>
                          {index === 0 && offers.length > 1 && (
                            <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                              Lowest price
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <LabRating rating={offer.lab.rating} reviews={offer.lab.reviews_count} />
                          <LabOpenBadge vendorId={offer.lab.vendor_id} isActive={offer.lab.is_active} pausedUntil={offer.lab.paused_until} onHold={offer.lab.bookings_on_hold} />
                        </div>
                        {(offer.lab.city || offer.lab.address) && (
                          <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
                            <MapPin className="h-3 w-3 shrink-0" aria-hidden />
                            <span className="truncate">{offer.lab.city || offer.lab.address}</span>
                          </p>
                        )}
                        {offer.lab.home_collection_available !== false && (
                          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                            <HomeIcon className="h-3 w-3 shrink-0" aria-hidden /> Sample collected from your address
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3.5 flex items-center gap-3 border-t border-border/60 pt-3.5">
                      <div className="min-w-0 flex-1">
                        <p className="text-lg font-black leading-none tabular-nums text-foreground">{rupees(offer.total)}</p>
                        <p className={`mt-1 text-[11px] font-semibold ${note?.tone ?? "text-muted-foreground"}`}>
                          {note ? note.text : `${offer.items.length} ${offer.items.length === 1 ? "test" : "tests"}`}
                        </p>
                      </div>
                      <Button className="h-10 shrink-0 gap-1.5 rounded-xl px-4 font-bold" onClick={() => moveTo(offer)} disabled={!!moving}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                        Move here
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </MobileLayout>
  );
};

function Empty({
  title,
  text,
  primary,
  secondary,
  navigate,
}: {
  title: string;
  text: string;
  primary: { label: string; to: string };
  secondary?: { label: string; to: string };
  navigate: (to: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-border/70 bg-card px-6 py-8 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <SearchX className="h-6 w-6" aria-hidden />
      </span>
      <p className="mt-3 text-[15px] font-bold text-foreground">{title}</p>
      <p className="mx-auto mt-1 max-w-[260px] text-xs leading-snug text-muted-foreground">{text}</p>
      <div className="mt-5 flex flex-col gap-2">
        <Button className="h-11 rounded-xl font-bold" onClick={() => navigate(primary.to)}>
          {primary.label} <ArrowRight className="ml-1 h-4 w-4" />
        </Button>
        {secondary && (
          <Button variant="ghost" className="h-10 rounded-xl font-semibold" onClick={() => navigate(secondary.to)}>
            {secondary.label}
          </Button>
        )}
      </div>
    </div>
  );
}

export default ChangeLabScreen;
