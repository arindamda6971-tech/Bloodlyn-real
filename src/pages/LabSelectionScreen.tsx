import { formatRupees } from "@/lib/booking-format";
import { useState, useEffect, useMemo } from "react";
import { fetchLabReliability, rankByReliability, type LabReliability } from "@/lib/lab-reliability";
import { formatDistance, labDistanceKm, orderLabs, type LabSort } from "@/lib/lab-nearby";
import { usePatientPoint } from "@/hooks/usePatientPoint";
import { hapticSelection } from "@/utils/haptics";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Building2, Clock, AlertCircle, Loader2, Check } from "lucide-react";
import { LabEarliestVisit, LabRating, LabSortChips } from "@/components/labs/lab-display";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { fastingAdvice, fastingNeeds, needsNightFast, suitsFasting } from "@/lib/fasting";
import MobileLayout from "@/components/layout/MobileLayout";
import ScreenHeader from "@/components/layout/ScreenHeader";
import BookingStepper from "@/components/BookingStepper";
import { useCart } from "@/contexts/CartContext";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useUserPincode, labServesPincode, labReachesPoint } from "@/hooks/useUserPincode";
import {
  getLabSlotDates,
  FIXED_COLLECTION_SLOTS,
  isFixedSlotBookable,
  type FixedCollectionSlot,
} from "@/lib/lab-slots";
import { useLabSlots } from "@/hooks/useLabSlots";
import { useAuth } from "@/hooks/useAuth";
import { PrescriptionUpload } from "@/components/booking/PrescriptionUpload";
import { getStoredPrescription } from "@/lib/order-prescription";
import { useLiveTestRules } from "@/hooks/useLiveTestRules";
import { Skeleton } from "@/components/ui/skeleton";
import { formatAvailableDays, getCommonSpecializedDays } from "@/lib/test-availability";

interface PatientState {
  patientName?: string;
  patientAge?: number | string | null;
  patientGender?: string;
  patientPhone?: string;
  contactPhone?: string;
  addressId?: string | null;
  hasVendorLab?: boolean;
  labVendorId?: string | null;
}

interface DiagnosticCenter {
  id: string;
  name: string;
  rating: number | null;
  reviews_count: number | null;
  home_collection_available: boolean | null;
  vendor_id: string | null;
  opening_time: string | null;
  closing_time: string | null;
  available_tests: any;
  is_active?: boolean | null;
  paused_until?: string | null;
  bookings_on_hold?: boolean | null;
  latitude?: number | null;
  longitude?: number | null;
}

const LabSelectionScreen = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const patientState = (location.state as PatientState) || {};
  const { items, updateLabForItems, subtotal, currentLabId, currentLabName } = useCart();

  const hasVendorLab = patientState.hasVendorLab || !!(currentLabId && currentLabName);

  const [selectedLabId, setSelectedLabId] = useState<string | null>(hasVendorLab ? currentLabId : null);
  const [selectedLabName, setSelectedLabName] = useState<string | null>(hasVendorLab ? currentLabName : null);
  const [selectedLabVendorId, setSelectedLabVendorId] = useState<string | null>(
    hasVendorLab ? (patientState.labVendorId || items.find((item) => item.labId === currentLabId)?.vendorId || null) : null
  );
  const [selectedDate, setSelectedDate] = useState(0);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);

  const [labs, setLabs] = useState<DiagnosticCenter[]>([]);
  const [sort, setSort] = useState<LabSort>("recommended");
  const [reliability, setReliability] = useState<Map<string, LabReliability> | null>(null);
  const [labsLoading, setLabsLoading] = useState(!hasVendorLab);

  // Only today, tomorrow and the day after tomorrow are bookable.
  const dates = useMemo(() => getLabSlotDates(3), []);
  const specializedDays = useMemo(
    () => getCommonSpecializedDays(items.map((item) => ({
      availabilityType: item.availabilityType,
      availableDays: item.availableDays,
    }))),
    [items]
  );

  // Resolve selected lab's vendor_id (lab_user_id in Partner project)
  useEffect(() => {
    // Reset stale slot selection immediately when switching labs
    setSelectedTime(null);
    if (!selectedLabId) {
      setSelectedLabVendorId(null);
      return;
    }
    setSelectedLabVendorId(null);
    const known = labs.find((l) => l.id === selectedLabId);
    if (known?.vendor_id) {
      setSelectedLabVendorId(known.vendor_id);
      return;
    }
    const cartVendorId = items.find((item) => item.labId === selectedLabId)?.vendorId;
    if (cartVendorId) {
      setSelectedLabVendorId(cartVendorId);
      return;
    }
    // Vendor-lab flow: lab isn't in `labs` array — fetch vendor_id from diagnostic_centers
    let cancelled = false;
    supabase
      .from("diagnostic_centers")
      .select("vendor_id")
      .eq("id", selectedLabId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setSelectedLabVendorId((data?.vendor_id as string) ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLabId, labs, items]);

  // Real schedule straight from the Partner dashboard (lab_time_slots).
  const isGenericService = selectedLabVendorId === "generic-service";

  // Each lab sets its own test days and prescription rule, so these follow the chosen lab.
  const { supabaseUserId } = useAuth();
  const [prescription, setPrescription] = useState(() => getStoredPrescription());
  const { prescriptionTests } = useLiveTestRules(selectedLabVendorId, !!selectedLabVendorId && !isGenericService);
  const {
    data: labSlots,
    isLoading: slotsQueryLoading,
  } = useLabSlots(isGenericService ? null : selectedLabVendorId);

  const labSlotsByDay = useMemo(() => {
    if (isGenericService) {
      const map: Record<number, { is_open: boolean; slots: string[]; slotCapacities: Record<string, number | null> }> = {};
      for (let i = 0; i <= 6; i++) map[i] = { is_open: true, slots: [], slotCapacities: {} };
      return map;
    }
    return labSlots?.byDay ?? {};
  }, [isGenericService, labSlots]);

  const slotsLoading = !isGenericService && slotsQueryLoading;

  // The Partner dashboard only decides whether the lab is OPEN on a given day.
  // The collection windows themselves are fixed across the whole app.
  const activeDayRow = labSlotsByDay[dates[selectedDate].dayOfWeek];
  const labIsClosedOnDate =
    !!selectedLabVendorId && !slotsLoading && (!activeDayRow || !activeDayRow.is_open);
  const testIsUnavailableOnDate = specializedDays !== null && !specializedDays.includes(dates[selectedDate].dayOfWeek);

  const allSlotItems = useMemo(
    () => (labIsClosedOnDate || testIsUnavailableOnDate ? [] : FIXED_COLLECTION_SLOTS),
    [labIsClosedOnDate, testIsUnavailableOnDate]
  );

  const selectedSlotCapacity = labSlots?.availabilityByDate?.[dates[selectedDate].fullDate] ?? {};
  const getSlotAvailability = (slot: FixedCollectionSlot) =>
    isFixedSlotBookable(slot, selectedDate) && selectedSlotCapacity[slot.id]?.remaining !== 0;

  // A test that needs a night on an empty stomach, at a visit after noon: say so on the time and ask
  // once more before going on, or the sample is no use and the patient must fast again.
  const cartNeedsFasting = needsNightFast(items);
  const pickedSlot = allSlotItems.find((slot) => slot.id === selectedTime);
  const lateForFasting = cartNeedsFasting && !!pickedSlot && !suitsFasting(pickedSlot);
  const [askAboutFasting, setAskAboutFasting] = useState(false);




  const { pincode: userPincode } = useUserPincode();
  const from = usePatientPoint(userPincode);

  useEffect(() => {
    if (hasVendorLab) return;

    const fetchLabs = async () => {
      try {
        // Fetch diagnostic centers (request * so service_pincodes column flows through if Partner exposed it)
        const { data, error } = await supabase
          .from("diagnostic_centers")
          .select("*")
          .order("rating", { ascending: false });

        if (error || !data) { setLabsLoading(false); return; }

        // Restrict to labs that serve the user's pincode (Zomato-style)
        // Labs with missed visits go lower; a paused lab last (it shows Closed).
        const missed = await fetchLabReliability();
        setReliability(missed);
        const pincodeFiltered = rankByReliability(data.filter((d) => labServesPincode(d as any, userPincode) && labReachesPoint(d, from)), missed);

        const cartTestNames = items.map(item => item.name.trim().toLowerCase());

        // Also fetch products for all vendor_ids to cross-match
        const vendorIds = pincodeFiltered.filter(d => d.vendor_id).map(d => d.vendor_id!);
        const vendorProducts: Record<string, {name: string, price: number, availabilityType?: string, availableDays?: string[], sampleType?: string, preparationRequired?: boolean, preparationInstruction?: string, fastingRequired?: boolean, fastingInstruction?: string, reportType?: string, prescriptionRequired?: boolean}[]> = {};
        if (vendorIds.length > 0) {
          const { data: products } = await supabase
            .from("products")
            .select("*")
            .in("vendor_id", vendorIds)
            .eq("availability", true);
          if (products) {
            products.forEach((p) => {
              if (!vendorProducts[p.vendor_id]) vendorProducts[p.vendor_id] = [];
              vendorProducts[p.vendor_id].push({
                name: (p.name || p.product_name || "").trim().toLowerCase(),
                price: Number(p.price) || 0,
                availabilityType: p.availability_type || undefined,
                availableDays: p.available_days || undefined,
                sampleType: p.sample_type || undefined,
                preparationRequired: p.preparation_required ?? undefined,
                preparationInstruction: p.preparation_instruction || undefined,
                fastingRequired: p.fasting_required ?? undefined,
                fastingInstruction: p.fasting_instruction || undefined,
                reportType: p.report_type || undefined,
                prescriptionRequired: p.prescription_required === true,
              });
            });
          }
        }

        // Step 1: Inject vendor products into ALL labs safely
        const mappedLabs = pincodeFiltered.map((lab) => {
          const baseTests = Array.isArray(lab.available_tests) ? lab.available_tests : [];
          const additionalTests = (lab.vendor_id && vendorProducts[lab.vendor_id])
            ? vendorProducts[lab.vendor_id].map(vp => ({
                test_name: vp.name,
                price: vp.price,
                availabilityType: vp.availabilityType,
                availableDays: vp.availableDays,
                sampleType: vp.sampleType,
                preparationRequired: vp.preparationRequired,
                preparationInstruction: vp.preparationInstruction,
                fastingRequired: vp.fastingRequired,
                fastingInstruction: vp.fastingInstruction,
                reportType: vp.reportType,
                prescriptionRequired: vp.prescriptionRequired,
              }))
            : [];
          
          const available_tests = [...baseTests, ...additionalTests];
          return { ...lab, available_tests };
        });

        // Step 2: Filter labs based on the fully injected available_tests
        const filteredLabs = mappedLabs.filter((lab) => {
          const labTestNames = new Set<string>();
          lab.available_tests.forEach((t: any) => {
            const name = (t.test_name || t.name || t.product_name || "").trim().toLowerCase();
            if (name) labTestNames.add(name);
          });

          if (labTestNames.size === 0) return false;

          // Check that ALL cart items match at least one lab test
          return cartTestNames.every(cartName =>
            Array.from(labTestNames).some(labName =>
              labName.includes(cartName) || cartName.includes(labName)
            )
          );
        });

        setLabs(filteredLabs);
      } catch (err) {
        console.error("Error fetching labs:", err);
      } finally {
        setLabsLoading(false);
      }
    };
    fetchLabs();
  }, [hasVendorLab, items, userPincode, from]);

  useEffect(() => {
    // Replace, not push: reached by Back after an order, a push would add a new
    // cart entry each time and Back would bounce between cart and this screen.
    if (items.length === 0) navigate("/cart", { replace: true });
  }, [items, navigate]);

  // Reset a stale slot pick whenever the date or the lab changes.
  useEffect(() => {
    setSelectedTime(null);
  }, [selectedDate, selectedLabVendorId]);

  if (items.length === 0) {
    return (
      <MobileLayout showNav={false}>
        <ScreenHeader title="Select Lab & Slot" />
        <div className="flex flex-col items-center justify-center h-[60vh] px-4 text-center">
          <AlertCircle className="w-12 h-12 text-muted-foreground mb-4" />
          <h2 className="text-lg font-semibold text-foreground mb-2">No items in cart</h2>
          <Button onClick={() => navigate("/cart")}>Back to Cart</Button>
        </div>
      </MobileLayout>
    );
  }

  const getLabPrice = (lab: DiagnosticCenter): number => {
    if (!lab.available_tests || !Array.isArray(lab.available_tests)) return 0;
    let total = 0;
    items.forEach(item => {
      const cartName = item.name.trim().toLowerCase();
      const found = lab.available_tests.find((t: any) => {
        const name = (t.test_name || t.name || t.product_name || "").trim().toLowerCase();
        return name.includes(cartName) || cartName.includes(name);
      });
      if (found) {
        total += (Number(found.price) || 0) * (item.quantity || 1);
      }
    });
    return total;
  };

  // Get price for the currently selected lab (for vendor lab too)
  const getSelectedLabPrice = (): number | null => {
    if (hasVendorLab) {
      // For vendor labs, use the cart subtotal
      return subtotal;
    }
    if (selectedLabId) {
      const lab = labs.find(l => l.id === selectedLabId);
      if (lab) return getLabPrice(lab);
    }
    return null;
  };

  const handleConfirm = ({ fastingOk = false }: { fastingOk?: boolean } = {}) => {
    if (!hasVendorLab && (!selectedLabId || !selectedLabName)) {
      toast.error("Please select a lab"); return;
    }
    if (selectedTime === null) { toast.error("Please select a time slot"); return; }
    if (prescriptionTests.length > 0 && !prescription) {
      toast.error("A prescription is required", { description: `This lab needs one for ${prescriptionTests.join(", ")}.` });
      return;
    }
    if (lateForFasting && !fastingOk) {
      setAskAboutFasting(true);
      return;
    }

    const labId = selectedLabId || currentLabId || "";
    const labName = selectedLabName || currentLabName || "";

    const updatedCartItems = items.map(item => {
      if (hasVendorLab) return { ...item, labId, labName };
      const selectedLab = labs.find(l => l.id === labId);
      let newPrice = item.price;
      if (selectedLab && Array.isArray(selectedLab.available_tests)) {
        const cartName = item.name.trim().toLowerCase();
        const found = selectedLab.available_tests.find((t: any) => {
            const name = (t.test_name || t.name || t.product_name || "").trim().toLowerCase();
            return name.includes(cartName) || cartName.includes(name);
        });
        if (found) newPrice = Number(found.price) || 0;
      }
      return { ...item, price: newPrice, labId, labName };
    });

    if (!hasVendorLab) {
      const itemPrices: Record<string, number> = {};
      updatedCartItems.forEach(item => {
        itemPrices[item.id] = item.price;
      });
      updateLabForItems(labId, labName, itemPrices);
    }

    const selectedSlot = allSlotItems.find((s) => s.id === selectedTime);
    const finalSubtotal = hasVendorLab ? subtotal : updatedCartItems.reduce((acc, curr) => acc + curr.price * (curr.quantity || 1), 0);

    navigate("/payment", {
      state: {
        cartItems: updatedCartItems,
        scheduledDate: dates[selectedDate].fullDate,
        scheduledTimeSlot: selectedSlot?.display || selectedTime || "",
        subtotal: finalSubtotal,
        selectedLabName: labName,
        selectedLabId: labId,
        labVendorId: selectedLabVendorId,
        addressId: patientState.addressId,
        ...patientState,
      },
    });
  };

  const selectedLabPrice = getSelectedLabPrice();

  return (
    <MobileLayout showNav={false}>
      <ScreenHeader title="Select Lab & Slot" />
      <BookingStepper currentStep={2} />

      <div className="px-4 pb-6">
        {/* Lab Selection */}
        {!hasVendorLab && (
          <motion.div initial={false} animate={{ opacity: 1 }} className="mb-4">
            <h2 className="text-base font-bold text-foreground mb-2">Choose Your Lab</h2>
            <AnimatePresence mode="wait">
              {labsLoading ? (
                <motion.div key="loading" initial={false} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="p-4 rounded-2xl border border-border/50 bg-card space-y-3">
                      <div className="flex justify-between items-start">
                        <div className="flex gap-3">
                          <Skeleton className="w-12 h-12 rounded-xl" />
                          <div className="space-y-2">
                            <Skeleton className="w-32 h-4" />
                            <Skeleton className="w-24 h-3" />
                          </div>
                        </div>
                        <Skeleton className="w-16 h-4" />
                      </div>
                    </div>
                  ))}
                </motion.div>
              ) : labs.length === 0 ? (
                <motion.div key="empty" initial={false} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-center py-8">
                  <Building2 className="w-10 h-10 text-muted-foreground mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground">No labs available for your selected tests</p>
                </motion.div>
              ) : (
                <motion.div key="data" initial={false} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-2">
                  {labs.length > 1 && (() => {
                    const hasDistances = !!from && labs.some((l) => labDistanceKm(l, from) !== null);
                    const options: { value: LabSort; label: string }[] = [
                      { value: "recommended", label: "Recommended" },
                      ...(hasDistances ? [{ value: "nearest" as const, label: "Nearest" }] : []),
                      { value: "price", label: "Lowest price" },
                      { value: "rating", label: "Top rated" },
                    ];
                    return <div className="pb-1"><LabSortChips value={sort === "nearest" && !hasDistances ? "recommended" : sort} onChange={setSort} options={options} /></div>;
                  })()}
                  {orderLabs(labs, {
                    sort: sort === "nearest" && !(from && labs.some((l) => labDistanceKm(l, from) !== null)) ? "recommended" : sort,
                    from,
                    pincode: userPincode,
                    reliability,
                    priceOf: getLabPrice,
                  }).map((lab) => {
                    const labPrice = getLabPrice(lab);
                    const km = labDistanceKm(lab, from);
                    return (
                    <button
                      key={lab.id}
                      onClick={() => { hapticSelection(); setSelectedLabId(lab.id); setSelectedLabName(lab.name); }}
                      className={`w-full bg-card rounded-xl border p-3 flex items-center gap-3 transition-all text-left ${
                        selectedLabId === lab.id ? "ring-2 ring-primary border-primary" : "border-border hover:border-primary/40"
                      }`}
                    >
                      <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                        <Building2 className="w-5 h-5 text-primary" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-foreground text-sm truncate">{lab.name}</p>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                          <LabRating rating={lab.rating} reviews={lab.reviews_count} />
                          {km !== null && <span className="font-medium">· {formatDistance(km)}</span>}
                        </div>
                        <LabEarliestVisit className="mt-0.5" vendorId={lab.vendor_id} isActive={lab.is_active} pausedUntil={lab.paused_until} onHold={lab.bookings_on_hold} />
                        {lab.available_tests.some((t: any) => t.prescriptionRequired && items.some((item) => item.name.trim().toLowerCase() === String(t.test_name || "").trim().toLowerCase())) && (
                          <p className="mt-0.5 text-[11px] font-semibold text-destructive">Prescription required</p>
                        )}
                      </div>
                      {labPrice > 0 && (
                        <div className="text-right flex-shrink-0">
                          <p className="font-bold text-primary text-sm">{formatRupees(labPrice)}</p>
                        </div>
                      )}
                    </button>
                  );
                })}
              </motion.div>
            )}
            </AnimatePresence>
          </motion.div>
        )}

        {/* Selected lab info for vendor lab */}
        {hasVendorLab && currentLabName && (
          <motion.div initial={false} animate={{ opacity: 1 }} className="mb-4">
            <div className="bg-card rounded-xl border border-primary/30 p-3 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                <Building2 className="w-5 h-5 text-primary" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs text-muted-foreground">Selected Lab</p>
                <p className="font-semibold text-foreground text-sm truncate">{currentLabName}</p>
              </div>
              {selectedLabPrice !== null && selectedLabPrice > 0 && (
                <div className="text-right flex-shrink-0">
                  <p className="font-bold text-primary text-sm">{formatRupees(selectedLabPrice)}</p>
                </div>
              )}
            </div>
          </motion.div>
        )}

        {/* Date Selection */}
        <motion.div initial={false} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0}}>
          <h2 className="text-base font-bold text-foreground mb-2">Select Date</h2>
          <div className="flex gap-2">
            {dates.map((date, index) => {
              const dayRow = labSlotsByDay[date.dayOfWeek];
              const isOpen = !selectedLabVendorId || slotsLoading
                ? true
                : !!dayRow?.is_open;
              const isTestDay = specializedDays === null || specializedDays.includes(date.dayOfWeek);
              const isBookableDay = isOpen && isTestDay;
              return (
                <button
                  key={date.fullDate}
                  onClick={() => { if (!isBookableDay) return; hapticSelection(); setSelectedDate(index); }}
                  disabled={!isBookableDay}
                  className={`flex-1 py-3 rounded-xl text-center transition-all ${
                    !isBookableDay
                      ? "bg-muted/50 text-muted-foreground opacity-60"
                      : selectedDate === index
                      ? "bg-primary text-primary-foreground"
                      : "bg-card border border-border text-foreground"
                  }`}
                >
                  <p className="text-xs font-bold">{date.date} {date.month}</p>
                  <p className="text-[10px] mt-0.5">
                    {index === 0 ? "Today" : index === 1 ? "Tomorrow" : date.day}
                  </p>
                  <p className={`text-[9px] mt-0.5 ${
                    !isBookableDay ? "text-destructive" : selectedDate === index ? "text-primary-foreground/80" : "text-success"
                  }`}>
                    {!isTestDay ? "Test unavailable" : isOpen ? "Available" : "Closed"}
                  </p>
                </button>
              );
            })}
          </div>
        </motion.div>

        {/* Time Selection */}
        <motion.div initial={false} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0}} className="mt-4">
          <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">SELECT TIME SLOT</h2>

          {!selectedLabId ? (
            <p className="text-sm text-muted-foreground">Select a lab to see available time slots.</p>
          ) : !selectedLabVendorId || slotsLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading slots…
            </div>
          ) : testIsUnavailableOnDate ? (
            <div className="rounded-xl border border-border bg-muted/30 px-4 py-6 text-center">
              <Clock className="w-6 h-6 text-muted-foreground mx-auto mb-2" />
              <p className="text-sm font-medium text-foreground">Specialized test unavailable on this day</p>
              <p className="text-xs text-muted-foreground mt-1">Available on {formatAvailableDays(items.find((item) => item.availabilityType === "SPECIALIZED")?.availableDays)}.</p>
            </div>
          ) : labIsClosedOnDate ? (
            <div className="rounded-xl border border-border bg-muted/30 px-4 py-6 text-center">
              <Clock className="w-6 h-6 text-muted-foreground mx-auto mb-2" />
              <p className="text-sm font-medium text-foreground">Lab is closed on this day</p>
              <p className="text-xs text-muted-foreground mt-1">Please pick a different date.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* First Half — Morning slots */}
              {(() => {
                const firstHalfSlots = allSlotItems.filter((s) => s.startMinutes < 12 * 60);
                const anyAvailable = firstHalfSlots.some((s) => getSlotAvailability(s));
                return firstHalfSlots.length > 0 ? (
                  <div className={`rounded-2xl border p-3.5 transition-all ${anyAvailable ? "bg-card border-slate-200/70" : "bg-muted/20 border-transparent opacity-60"}`}>
                    <div className="flex items-center gap-2 mb-3">
                      <span className="text-sm font-bold text-slate-800">First Half</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200/60">Fasting available</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {firstHalfSlots.map((slot) => {
                        const isAvailable = getSlotAvailability(slot);
                        const isSelected = selectedTime === slot.id;
                        return (
                          <button
                            key={slot.id}
                            onClick={() => { if (!isAvailable) return; hapticSelection(); setSelectedTime(slot.id); }}
                            disabled={!isAvailable}
                            className={`relative px-4 py-3 rounded-xl border text-left transition-all duration-200 ${
                              !isAvailable
                                ? "bg-muted/20 border-transparent opacity-40 cursor-not-allowed"
                                : isSelected
                                ? "bg-primary/8 border-primary shadow-sm ring-1 ring-primary/30"
                                : "bg-card border-slate-200/80 hover:border-primary/40 hover:shadow-sm active:scale-[0.97]"
                            }`}
                          >

                            <span className={`block text-[13px] font-bold leading-tight ${!isAvailable ? "text-foreground/40 line-through" : isSelected ? "text-primary" : "text-slate-800"}`}>
                              {slot.time}
                            </span>
                            {selectedSlotCapacity[slot.id]?.remaining != null && (
                              <span className={`block text-[10px] mt-1 font-semibold ${selectedSlotCapacity[slot.id].remaining === 0 ? "text-destructive" : "text-muted-foreground"}`}>
                                {selectedSlotCapacity[slot.id].capacity === 0 ? "Not offered" : selectedSlotCapacity[slot.id].remaining === 0 ? "Full" : `${selectedSlotCapacity[slot.id].remaining} ${selectedSlotCapacity[slot.id].remaining === 1 ? "place" : "places"} left`}
                              </span>
                            )}

                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null;
              })()}

              {/* Second Half — Afternoon / Evening slots */}
              {(() => {
                const secondHalfSlots = allSlotItems.filter((s) => s.startMinutes >= 12 * 60);
                const anyAvailable = secondHalfSlots.some((s) => getSlotAvailability(s));
                return secondHalfSlots.length > 0 ? (
                  <div className={`rounded-2xl border p-3.5 transition-all ${anyAvailable ? "bg-card border-slate-200/70" : "bg-muted/20 border-transparent opacity-60"}`}>
                    <div className="flex items-center gap-2 mb-3">
                      <span className="text-sm font-bold text-slate-800">Second Half</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-orange-50 text-orange-500 border border-orange-200/60">{cartNeedsFasting ? "Not for fasting tests" : "No fasting available"}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {secondHalfSlots.map((slot) => {
                        const isAvailable = getSlotAvailability(slot);
                        const isSelected = selectedTime === slot.id;
                        return (
                          <button
                            key={slot.id}
                            onClick={() => { if (!isAvailable) return; hapticSelection(); setSelectedTime(slot.id); }}
                            disabled={!isAvailable}
                            className={`relative px-4 py-3 rounded-xl border text-left transition-all duration-200 ${
                              !isAvailable
                                ? "bg-muted/20 border-transparent opacity-40 cursor-not-allowed"
                                : isSelected
                                ? "bg-primary/8 border-primary shadow-sm ring-1 ring-primary/30"
                                : "bg-card border-slate-200/80 hover:border-primary/40 hover:shadow-sm active:scale-[0.97]"
                            }`}
                          >

                            <span className={`block text-[13px] font-bold leading-tight ${!isAvailable ? "text-foreground/40 line-through" : isSelected ? "text-primary" : "text-slate-800"}`}>
                              {slot.time}
                            </span>
                            {selectedSlotCapacity[slot.id]?.remaining != null && (
                              <span className={`block text-[10px] mt-1 font-semibold ${selectedSlotCapacity[slot.id].remaining === 0 ? "text-destructive" : "text-muted-foreground"}`}>
                                {selectedSlotCapacity[slot.id].capacity === 0 ? "Not offered" : selectedSlotCapacity[slot.id].remaining === 0 ? "Full" : `${selectedSlotCapacity[slot.id].remaining} ${selectedSlotCapacity[slot.id].remaining === 1 ? "place" : "places"} left`}
                              </span>
                            )}

                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null;
              })()}

              {lateForFasting && (
                <div role="alert" className="flex gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                  <p className="text-xs leading-snug text-amber-800">
                    <b>{fastingNeeds(items)}.</b> Pick a morning time, so you can fast through the night.
                  </p>
                </div>
              )}

              {allSlotItems.every((slot) => !getSlotAvailability(slot)) && (
                <p className="text-xs text-muted-foreground pt-1">
                  No slots left today. Slots close 30 minutes before they start. Please book for tomorrow.
                </p>
              )}
            </div>
          )}

        </motion.div>
        {prescriptionTests.length > 0 && (
          <PrescriptionUpload
            className="mt-4"
            value={prescription}
            onChange={setPrescription}
            userId={supabaseUserId}
            requiredFor={prescriptionTests}
          />
        )}

        {/* Confirm Button (Moved Inline) */}
        <motion.div 
          initial={false} 
          animate={{ opacity: 1, y: 0 }} 
          transition={{ delay: 0}}
          className="mt-6 w-full bg-card rounded-2xl border border-border/70 p-3 shadow-sm mb-4"
        >
          <Button
            variant="hero"
            className="w-full"
            size="lg"
            disabled={(!hasVendorLab && !selectedLabId) || selectedTime === null}
            onClick={() => handleConfirm()}
          >
            Confirm
          </Button>
        </motion.div>

      </div>

      <AlertDialog open={askAboutFasting} onOpenChange={setAskAboutFasting}>
        <AlertDialogContent className="max-w-[340px] rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Can you fast until then?</AlertDialogTitle>
            <AlertDialogDescription>
              {fastingAdvice(items)} Your visit is {pickedSlot?.time}. If you eat before it, the
              sample may have to be taken again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <Button
              type="button"
              onClick={() => {
                setAskAboutFasting(false);
                setSelectedTime(null);
              }}
            >
              Pick a morning time
            </Button>
            <AlertDialogCancel onClick={() => handleConfirm({ fastingOk: true })}>I can fast, keep this time</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </MobileLayout>
  );
};

export default LabSelectionScreen;
