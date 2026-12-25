import { formatRupees } from "@/lib/booking-format";
import { useState, useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft, Activity, MapPin, Calendar, Clock, User, CheckCircle2,
  AlertTriangle, CreditCard, Building2, Star, Loader2,
  Users, Plus, Heart, CheckCircle, Home, Package, Sparkles, Phone, Beaker, Receipt,
  ChevronDown, ChevronUp, Wallet, Banknote, Shield, Stethoscope, Lock, HeartPulse
} from "lucide-react";
import MobileLayout from "@/components/layout/MobileLayout";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { readRefusal, reportBookingFailure, type BookingAnswer } from "@/lib/reportBookingError";
import { createBurstDebouncer } from "@/lib/realtimeBurst";
import { useAfterTransition } from "@/hooks/useAfterTransition";
import { useAuth } from "@/hooks/useAuth";
import { labServesPincode, labReachesPoint } from "@/hooks/useUserPincode";
import { usePatientPoint } from "@/hooks/usePatientPoint";
import { useFamilyMembers, type FamilyMember } from "@/hooks/useFamilyMembers";
import AddFamilyMemberDialog from "@/components/AddFamilyMemberDialog";
import { ServiceIntro } from "@/components/services/ServiceIntro";
import { toast } from "sonner";
import { sanitizeAge, sanitizePhone } from "@/utils/inputSanitizers";
import { FIXED_COLLECTION_SLOTS, isFixedSlotBookable, type FixedCollectionSlot } from "@/lib/lab-slots";
import { useLabClosedOnDay } from "@/hooks/useLabClosedOnDay";
import { useLabOpenDays } from "@/hooks/useLabOpenDays";
import CollectionSlotPicker from "@/components/booking/CollectionSlotPicker";
import RepeatBookingDialog from "@/components/booking/RepeatBookingDialog";
import VisitAddressStep from "@/components/booking/VisitAddressStep";
import { TermsConsent } from "@/components/TermsConsent";
import { usePlatformFee } from "@/hooks/usePlatformFee";
import { getServicePincode } from "@/lib/service-pincode";
import { isLabClosed } from "@/lib/lab-reliability";
import { chargedForVisit, homeEcgPrice } from "@/lib/home-services";
import { findRepeatBooking } from "@/lib/repeat-booking";
import { addressToVisit, toVisitAddresses, type VisitAddress } from "@/lib/visit-address";
const confettiColors = [
  "hsl(var(--primary))",
  "hsl(340 82% 52%)",
  "hsl(206 95% 58%)",
  "hsl(142 71% 45%)",
  "hsl(48 96% 53%)",
  "hsl(280 65% 60%)",
];

const ConfettiPiece = ({ index }: { index: number }) => {
  const randomX = Math.random() * 100;
  const randomDelay = Math.random() * 0.8;
  const randomDuration = 1.5 + Math.random() * 1.5;
  const randomRotation = Math.random() * 720 - 360;
  const color = confettiColors[index % confettiColors.length];
  const size = 6 + Math.random() * 8;
  const isCircle = Math.random() > 0.5;

  return (
    <div
      className="absolute top-0 pointer-events-none"
      style={{
        left: `${randomX}%`,
        width: size,
        height: isCircle ? size : size * 2.5,
        borderRadius: isCircle ? "50%" : "2px",
        backgroundColor: color,
      }} data-initial={false} data-animate={{
        y: ["0%", "800%"],
        opacity: [1, 1, 0.8, 0],
        rotate: randomRotation,
        scale: [0, 1.2, 1, 0.6],
        x: [0, (Math.random() - 0.5) * 120],
      }} data-transition={{
        duration: randomDuration,
        delay: 0,
        ease: "easeOut",
      }}
    />
  );
};

type FlowStep =
  | "ADDRESS"
  | "LAB"
  | "APPOINTMENT"
  | "DETAILS"
  | "PAYMENT"
  | "SUMMARY"
  | "SUCCESS";

interface AppointmentDetails {
  date: string;
  timeSlot: string;
}

interface PatientDetails {
  name: string;
  age: string;
  gender: string;
  mobile: string;
  notes: string;
}

interface EcgLab {
  id: string;
  name: string;
  rating: number | null;
  reviews_count: number | null;
  logo_url: string | null;
  home_ecg_price: number;
  ecg_price?: number | null;
  offers_home_ecg?: boolean | null;
  ecg_available?: boolean | null;
  vendor_id: string | null;
  service_pincodes: string[] | null;
  pincode: string | null;
  is_active: boolean;
}

const dayOffsetForDate = (date: string): number =>
  date === "Tomorrow" ? 1 : date === "Today" ? 0 : 2;

/** Fixed collection windows; a slot needs >1 hour before it ends. */
const isSlotAvailable = (slot: FixedCollectionSlot, date: string): boolean =>
  isFixedSlotBookable(slot, dayOffsetForDate(date));

const ECGTestScreen = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const location = useLocation();
  const preselectedLab = location.state?.preselectedLab;
  const { user } = useAuth();
  const [showIntro, setShowIntro] = useState(!location.state?.skipIntro);

  const [step, setStep] = useState<FlowStep>("ADDRESS");
  const [showPrivacyDialog, setShowPrivacyDialog] = useState(false);
  const [bootLoading, setBootLoading] = useState(true);
  const [selectedAddress, setSelectedAddress] = useState<VisitAddress | null>(null);
  const [savedAddresses, setSavedAddresses] = useState<VisitAddress[]>([]);
  const [addressesFailed, setAddressesFailed] = useState(false);
  const [bootTry, setBootTry] = useState(0);
  const [pincode, setPincode] = useState("");
  const patientAt = usePatientPoint(pincode || null);
  const [labs, setLabs] = useState<EcgLab[]>([]);
  const [labsLoading, setLabsLoading] = useState(false);
  const [selectedLab, setSelectedLab] = useState<EcgLab | null>(null);
  const [appointment, setAppointment] = useState<AppointmentDetails>({ date: "Today", timeSlot: "" });

  // BP / ECG bookings reuse the exact same lab schedule published for blood-test
  // collection (Partner dashboard `lab_time_slots`) — single source of truth.
  const { isClosed: isLabClosedOnDate } = useLabClosedOnDay(
    selectedLab?.id ?? null,
    selectedLab?.vendor_id ?? null,
    dayOffsetForDate(appointment.date)
  );

  // Same 3-day open/closed strip the blood-test flow renders.
  const labDays = useLabOpenDays(selectedLab?.id ?? null, selectedLab?.vendor_id ?? null, 3);

  // Drop a stale slot pick if the center turns out to be closed on that date.
  useEffect(() => {
    if (isLabClosedOnDate) setAppointment((a) => (a.timeSlot ? { ...a, timeSlot: "" } : a));
  }, [isLabClosedOnDate]);
  const [patient, setPatient] = useState<PatientDetails>({ name: "", age: "", gender: "", mobile: "", notes: "" });
  const [placing, setPlacing] = useState(false);
  const [alreadyBookedTests, setAlreadyBookedTests] = useState<string[]>([]);
  const [orderNumber, setOrderNumber] = useState<string | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);

  const [appointmentOpen, setAppointmentOpen] = useState(true);
  const [orderOpen, setOrderOpen] = useState(true);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState({ id: "cod", name: "Pay after ECG test" });
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  useEffect(() => {
    const checkMethod = () => {
      const stored = sessionStorage.getItem("bloodlyn-selected-payment");
      if (stored) {
        try {
          setSelectedPaymentMethod(JSON.parse(stored));
          sessionStorage.removeItem("bloodlyn-selected-payment");
        } catch {
          /* ignore malformed stored payment method */
        }
      }
    };
    checkMethod();
    window.addEventListener("focus", checkMethod);
    return () => window.removeEventListener("focus", checkMethod);
  }, []);

  const timeSlots = FIXED_COLLECTION_SLOTS;

  const { members: familyMembers = [] } = useFamilyMembers();
  const [selectedMemberId, setSelectedMemberId] = useState<string>("self");

  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [selfProfile, setSelfProfile] = useState<{ name: string; age: string; gender: string; mobile: string }>({
    name: "", age: "", gender: "", mobile: "",
  });

  /** The visit is at this address, so the labs are the ones that come to its PIN. */
  const startAt = (address: VisitAddress, homePincode: string | null) => {
    setSelectedAddress(address);
    setPincode(address.pincode);
    // A lab opened from its own page was only checked for the patient's own PIN.
    if (preselectedLab && (!homePincode || address.pincode === homePincode)) {
      setSelectedLab(preselectedLab);
      setStep("APPOINTMENT");
    } else {
      setStep("LAB");
    }
  };

  // Saved Addresses comes back here after saving. The note in this page's own place in the
  // history skips the welcome page then.
  const openAddressForm = (addressId?: string) => {
    navigate(location.pathname, { replace: true, state: { ...location.state, skipIntro: true } });
    navigate(addressId ? `/saved-addresses?edit=${addressId}` : "/saved-addresses?add=1", { state: { returnAfterSave: true } });
  };

  // Start loading once the screen has slid in, so replies don't re-render it mid-slide.
  const afterSlide = useAfterTransition();
  useEffect(() => {
    if (!afterSlide) return;
    if (!user) {
      setBootLoading(false);
      setStep("ADDRESS");
      return;
    }

    let cancelled = false;
    (async () => {
      const [{ data: addrData, error: addrErr }, { data: profile }] = await Promise.all([
        supabase.from("addresses").select("id, type, address_line1, address_line2, city, state, pincode, is_default").eq("user_id", user.id).order("is_default", { ascending: false }),
        supabase.from("profiles").select("full_name, date_of_birth, gender, phone").eq("id", user.id).maybeSingle(),
      ]);

      if (cancelled) return;

      const addrs = toVisitAddresses(addrData || []);
      setSavedAddresses(addrs);
      setAddressesFailed(!!addrErr);

      if (profile) {
        const profName = profile.full_name || "";
        const profPhone = (profile.phone || "").replace(/\D/g, "").slice(-10);
        const profAgeStr = profile.date_of_birth
          ? String(Math.max(0, Math.floor((Date.now() - new Date(profile.date_of_birth).getTime()) / 31557600000)))
          : "";
        const rawGender = (profile.gender || "").toLowerCase();
        const profGender = rawGender.includes("f") ? "Female" : rawGender.includes("m") ? "Male" : "Other";

        setSelfProfile({ name: profName, age: profAgeStr, gender: profGender, mobile: profPhone });

        setPatient((p) => ({
          ...p,
          name: p.name || profName,
          gender: p.gender || profGender,
          mobile: p.mobile || profPhone,
          age: p.age || profAgeStr,
        }));
      }

      const homePincode = getServicePincode(user.id);
      const address = addressToVisit(addrs, homePincode);
      if (address) startAt(address, homePincode);
      else setStep("ADDRESS");
      setBootLoading(false);
    })();
    return () => { cancelled = true; };
  }, [user, afterSlide, bootTry]);

  // Fetch labs offering ECG services whenever we enter the LAB step + subscribe to realtime updates
  useEffect(() => {
    if (step !== "LAB") return;
    let cancelled = false;

    const loadLabs = async () => {
      setLabsLoading(true);
      try {
        const query = supabase
          .from("diagnostic_centers")
          .select("*")
          .or("offers_home_ecg.eq.true,ecg_available.eq.true");

        const { data, error } = await query.order("rating", { ascending: false });

        if (cancelled) return;

        if (error) {
          console.warn("Error loading ECG labs:", error);
          setLabs([]);
          return;
        }

        // Strict pincode gate — never fall back to an unfiltered list. A lab that isn't taking
        // bookings is left out: the server would refuse the visit at the last step.
        // So is one that saved no price for it.
        const dbLabs: EcgLab[] = (data || [])
          .filter((l: any) => !isLabClosed(l) && (!pincode || labServesPincode(l, pincode)) && labReachesPoint(l, patientAt))
          .flatMap((l: any) => {
            const price = homeEcgPrice(l);
            return price === null ? [] : [{ ...l, home_ecg_price: price }];
          });

        setLabs(dbLabs);
      } catch (err) {
        console.warn("Error loading ECG labs:", err);
        setLabs([]);
      } finally {
        if (!cancelled) setLabsLoading(false);
      }
    };


    loadLabs();

    // Subscribe to realtime database changes on diagnostic_centers.
    // Debounced: a burst of center updates triggers one reload, not one per row.
    const reload = createBurstDebouncer(() => loadLabs());
    const channel = supabase
      .channel("ecg_labs_realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "diagnostic_centers" }, () => reload.trigger())
      .subscribe();

    return () => {
      cancelled = true;
      reload.cancel();
      supabase.removeChannel(channel);
    };
  }, [step, pincode, patientAt]);



  const handleBack = () => {
    switch (step) {
      case "ADDRESS": navigate(-1); break;
      case "LAB": navigate(-1); break;
      case "APPOINTMENT": setStep("LAB"); break;
      case "DETAILS": setStep("APPOINTMENT"); break;
      case "PAYMENT": setStep("DETAILS"); break;
      case "SUMMARY": setStep("DETAILS"); break;
      case "SUCCESS": navigate("/"); break;
    }
  };

  const progressToPayment = () => {
    if (patient.name && Number(patient.age) >= 1 && patient.gender && patient.mobile.length === 10) {
      setStep("PAYMENT");
    } else {
      toast.error("Please fill in all required patient details correctly");
    }
  };

  const rawPrice = selectedLab?.home_ecg_price ?? 0;
  const { fee: knownPlatformFee, isLoading: platformFeeLoading } = usePlatformFee();
  const platformFee = knownPlatformFee ?? 0;
  const price = rawPrice + platformFee;
  // The platform fee may still be loading, or couldn't be read: say so, not ₹0.
  const priceText = knownPlatformFee !== null ? formatRupees(price) : `${formatRupees(rawPrice)} + fees`;

  // The day the picker shows, which is India's date whatever the phone's clock says.
  const visitDay = labDays.dates[dayOffsetForDate(appointment.date)];
  const visitDayLabel = appointment.date === "DayAfter" ? `${visitDay.day}, ${visitDay.date} ${visitDay.month}` : appointment.date;


  const handlePlaceOrder = async (bookAgain = false) => {
    if (placing) return;
    if (!user) {
      toast.error("Please log in to place your ECG booking.");
      navigate("/login");
      return;
    }
    if (!selectedLab) {
      toast.error("Please select a diagnostic lab for your ECG test.");
      setStep("LAB");
      return;
    }
    if (!selectedAddress) {
      toast.error("Please choose the address for the visit");
      setStep("ADDRESS");
      return;
    }

    setPlacing(true);
    try {
      // The slot falls back to the first one, exactly as the booking below does.
      if (!bookAgain) {
        const booked = await findRepeatBooking({
          userId: user.id,
          date: visitDay.fullDate,
          timeSlot: appointment.timeSlot || FIXED_COLLECTION_SLOTS[0].display,
          patientName: patient.name || "Patient",
          tests: [`12-Lead ECG Test — ${selectedLab.name}`],
        });
        setAlreadyBookedTests(booked);
        if (booked.length > 0) return;
      }

      const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const safeLabId = (selectedLab.id && UUID_RE.test(selectedLab.id)) ? selectedLab.id : null;
      const safeVendorId = (selectedLab.vendor_id && UUID_RE.test(selectedLab.vendor_id)) ? selectedLab.vendor_id : null;

      const cartItems = [{
        id: `ecg-${selectedLab.id}`,
        name: `12-Lead ECG Test — ${selectedLab.name}`,
        price: rawPrice,
        quantity: 1,
        labId: safeLabId || undefined,
        labName: selectedLab.name,
        vendorId: safeVendorId || undefined,
        category: "ECG Test",
      }];

      const cleanPhone = patient.mobile.replace(/\D/g, "").slice(-10);
      const validPhone = /^\d{10}$/.test(cleanPhone) ? cleanPhone : null;
      const parsedAge = parseInt(String(patient.age), 10);
      const validAge = !isNaN(parsedAge) && parsedAge >= 0 && parsedAge <= 120 ? parsedAge : null;

      const { data, error } = await supabase.functions.invoke("create-order", {
        body: {
          cartItems,
          addressId: selectedAddress.id,
          scheduledDate: visitDay.fullDate,
          scheduledTimeSlot: appointment.timeSlot || FIXED_COLLECTION_SLOTS[0].display,
          subtotal: rawPrice,
          discount: 0,
          platformFee,
          total: price,
          paymentMethod: selectedPaymentMethod.id || "cod",
          patientName: patient.name || "Patient",
          patientAge: validAge,
          patientGender: patient.gender || "Other",
          patientPhone: validPhone,
          labId: safeLabId || null,
          labName: selectedLab.name,
          vendorId: safeVendorId || null,
          order_type: "ecg_check",
          service_type: "ecg_check",
        },
        headers: {
          "Idempotency-Key": `ecg-${user.id}-${selectedLab.id}-${Date.now()}`,
        },
      });

      if (error || !data?.orderId || data?.error) {
        console.error("ECG order error details:", error, data);
        // A refusal's reason is in the answer's body; error.message only says
        // "Edge Function returned a non-2xx status code", which means nothing to a patient.
        const answer: BookingAnswer | null = data?.error ? data : await readRefusal(error);
        void reportBookingFailure("ECG", error, answer);
        const errMsg = (typeof answer?.error === "string" && answer.error) || "Couldn't place your booking. Please try again.";
        toast.error(errMsg);
        setPlacing(false);
        return;
      }

      void queryClient.invalidateQueries({ queryKey: ["lab-slots"] });
      navigate("/order-success", {
        replace: true,
        state: {
          cartItems,
          addressId: selectedAddress.id,
          scheduledDate: visitDay.fullDate,
          scheduledTimeSlot: appointment.timeSlot || FIXED_COLLECTION_SLOTS[0].display,
          discount: 0,
          ...chargedForVisit(data, { price: rawPrice, platformFee }),
          selectedPayment: selectedPaymentMethod.id,
          selectedPaymentName: selectedPaymentMethod.name,
          paymentVerified: true,
          patientName: patient.name || "Patient",
          patientAge: validAge,
          patientGender: patient.gender || "Other",
          patientPhone: validPhone,
          orderId: data.orderId,
          orderNumber: data.orderNumber || data.orderId,
          selectedLabName: selectedLab.name,
          selectedLabId: safeLabId || selectedLab.id,
        }
      });
    } catch (e: any) {
      console.error("ECG order exception:", e);
      void reportBookingFailure("ECG", e);
      toast.error(e?.message || "Something went wrong. Please try again.");
    } finally {
      setPlacing(false);
    }
  };

  const stepIndex = useMemo(() => {
    const order: FlowStep[] = ["LAB", "APPOINTMENT", "DETAILS", "PAYMENT"];
    const i = order.indexOf(step);
    return i < 0 ? 0 : i;
  }, [step]);
  const totalSteps = 4;

  if (showIntro) {
    return <ServiceIntro serviceType="ecg" onProceed={() => setShowIntro(false)} />;
  }

  return (
    <MobileLayout showNav={false} className="pb-[calc(var(--sab)+24px)]">
      {step !== "SUCCESS" && (
        <div className="sticky top-0 z-50 bg-background/98 border-b border-border/40 pb-2">
          <div className="flex items-center gap-3 px-4 pt-4 pb-2">
            <button
              onClick={handleBack}
              className="w-10 h-10 rounded-full bg-muted/50 flex items-center justify-center active:scale-95 transition-transform"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5 text-foreground" />
            </button>
            <div className="flex-1">
              <h1 className="text-[17px] font-black text-foreground tracking-tight flex items-center gap-2">
                At-Home ECG Test
                <span className="bg-rose-100 text-rose-700 text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-md">Visit</span>
              </h1>
              <p className="text-[11px] font-semibold text-muted-foreground mt-0.5">
                {step === "ADDRESS" && "Select Visit Address"}
                {step === "LAB" && "Choose Diagnostic Center"}
                {step === "APPOINTMENT" && "Choose Date & Time Slot"}
                {step === "DETAILS" && "Patient Information"}
                {step === "PAYMENT" && "Payment & Review"}
              </p>
            </div>
            <button 
                onClick={() => setShowPrivacyDialog(true)}
                className="w-9 h-9 rounded-full border border-emerald-100 flex items-center justify-center shrink-0"
              >
                <Lock className="w-4 h-4 text-emerald-600" />
              </button>
          </div>
          <div className="px-4 mt-2">
            <div className="flex gap-1 h-1.5 w-full bg-muted/50 rounded-full overflow-hidden">
              <div
                className="bg-rose-600 h-full rounded-full" data-initial={false} data-animate={{ width: `${((stepIndex + 1) / totalSteps) * 100}%` }}
              />
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-x-hidden relative min-h-[calc(100vh-100px)]">
        {bootLoading && (
          <div className="flex flex-col items-center justify-center py-24">
            <Loader2 className="w-8 h-8 text-rose-500 animate-spin mb-3" />
            <p className="text-xs text-muted-foreground font-semibold">Loading ECG details…</p>
          </div>
        )}
        {!bootLoading && (
          <AnimatePresence mode="wait">
            {step === "ADDRESS" && (
              <VisitAddressStep
                key="address"
                title="Where should our technician visit?"
                tone="rose"
                addresses={savedAddresses}
                loadFailed={addressesFailed}
                onRetry={() => { setBootLoading(true); setBootTry((n) => n + 1); }}
                onChoose={(address) => startAt(address, getServicePincode(user?.id))}
                onOpenForm={openAddressForm}
              />
            )}

            {step === "LAB" && (
            <div key="lab" data-initial={false} data-animate={{ opacity: 1, x: 0 }} data-exit={{ opacity: 0, x: -20 }} className="p-4">
              <h2 className="text-xl font-black mb-1">Pick a lab</h2>
              <p className="text-xs text-muted-foreground font-medium mb-3">
                Only labs offering At-Home ECG Test for pincode <span className="font-bold text-foreground">{pincode}</span>
              </p>



              {labsLoading ? (
                <div className="flex flex-col items-center justify-center py-16">
                  <Loader2 className="w-8 h-8 text-rose-500 animate-spin mb-3" />
                  <p className="text-xs text-muted-foreground font-semibold">Finding available labs…</p>
                </div>
              ) : labs.length === 0 ? (
                <div className="bg-rose-50 border border-rose-100 rounded-2xl p-5 flex gap-3 items-start">
                  <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-rose-900">
                      {pincode ? `No Labs Found for Pincode ${pincode}` : "No labs available"}
                    </p>
                    <p className="text-xs font-medium text-rose-700/80 mt-1">
                      No partner lab is currently offering At-Home ECG Test in your pincode. We're expanding fast — please try again soon.

                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {labs.map((lab) => {
                    const isSelected = selectedLab?.id === lab.id;
                    return (
                      <button
                        key={lab.id}
                        onClick={() => setSelectedLab(lab)}
                        className={`w-full text-left rounded-2xl p-4 border transition-all shadow-sm active:scale-[0.98] flex gap-3 items-center ${
                          isSelected ? "bg-rose-50 border-rose-500" : "bg-card border-border/50"
                        }`}
                      >
                        <div className="w-12 h-12 rounded-2xl bg-rose-100 flex items-center justify-center shrink-0 overflow-hidden">
                          {lab.logo_url ? (
                            <img loading="lazy" decoding="async" src={lab.logo_url} alt={lab.name} className="w-full h-full object-cover" />
                          ) : (
                            <Building2 className="w-6 h-6 text-rose-600" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-black text-foreground truncate">{lab.name}</p>
                          <div className="flex items-center gap-2 mt-1">
                            {lab.rating != null && (
                              <span className="flex items-center gap-1 text-[11px] font-bold text-amber-600">
                                <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                                {Number(lab.rating).toFixed(1)}
                              </span>
                            )}
                            <span className="text-[11px] font-semibold text-muted-foreground">
                              Home visit
                            </span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Fee</p>
                          <p className="text-base font-black text-rose-600">{formatRupees(lab.home_ecg_price)}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="mt-8">
                <button
                  onClick={() => setStep("APPOINTMENT")}
                  disabled={!selectedLab}
                  className="w-full bg-rose-600 text-white py-4 rounded-2xl font-bold text-sm active:scale-[0.98] transition-transform shadow-lg shadow-rose-600/20 disabled:opacity-50"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {step === "APPOINTMENT" && (
            <div key="appointment" data-initial={false} data-animate={{ opacity: 1, x: 0 }} data-exit={{ opacity: 0, x: -20 }} className="p-4">
              <h2 className="text-xl font-black mb-6">When should we visit?</h2>
              <CollectionSlotPicker
                dates={labDays.dates}
                dateIds={["Today", "Tomorrow", "DayAfter"]}
                selectedDateId={appointment.date}
                onSelectDate={(id) => setAppointment((a) => ({ ...a, date: id }))}
                openByOffset={labDays.openByOffset}
                isLoading={labDays.isLoading}
                hasLab={!!selectedLab}
                selectedSlot={appointment.timeSlot}
                onSelectSlot={(display) => setAppointment((a) => ({ ...a, timeSlot: display }))}
                availabilityByDate={labDays.availabilityByDate}
              />


              <div className="mt-10">
                <button
                  onClick={() => setStep("DETAILS")}
                  disabled={!appointment.timeSlot}
                  className="w-full bg-rose-600 text-white py-4 rounded-2xl font-bold text-sm active:scale-[0.98] transition-transform shadow-lg shadow-rose-600/20 disabled:opacity-50"
                >
                  Continue to Patient Details
                </button>
              </div>
            </div>
          )}

          {step === "DETAILS" && (
            <div key="details" data-initial={false} data-animate={{ opacity: 1, x: 0 }} data-exit={{ opacity: 0, x: -20 }} className="p-4">
              <h2 className="text-xl font-black mb-4">Patient Information</h2>

              {/* Family Member Selection */}
              <div className="mb-6 bg-muted/30 border border-border/40 rounded-2xl p-3.5">
                <div className="flex items-center justify-between mb-3 px-0.5">
                  <label className="text-[11px] font-black text-muted-foreground uppercase tracking-widest flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-rose-600" /> Who is this ECG test for?
                  </label>
                  <button
                    type="button"
                    onClick={() => setAddMemberOpen(true)}
                    className="text-xs font-bold text-rose-600 hover:text-rose-700 flex items-center gap-1 bg-rose-50 active:bg-rose-100 px-2.5 py-1 rounded-xl transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Member
                  </button>
                </div>

                <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                  {/* Self Option */}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMemberId("self");
                      if (selfProfile) {
                        setPatient((p) => ({
                          ...p,
                          name: selfProfile.name,
                          age: selfProfile.age,
                          gender: selfProfile.gender,
                          mobile: selfProfile.mobile,
                        }));
                      }
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 border transition-all flex items-center gap-1.5 ${
                      selectedMemberId === "self"
                        ? "bg-rose-600 text-white border-rose-600 shadow-sm shadow-rose-600/20"
                        : "bg-card border-border/50 text-foreground hover:border-rose-300"
                    }`}
                  >
                    <User className="w-3.5 h-3.5" />
                    <span>Self {selfProfile?.name ? `(${selfProfile.name})` : ""}</span>
                  </button>

                  {/* Family Members List */}
                  {familyMembers.map((m) => {
                    const isSelected = selectedMemberId === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedMemberId(m.id);
                          setPatient((p) => ({
                            ...p,
                            name: m.fullName,
                            age: m.age,
                            gender: m.gender,
                            mobile: m.phone || p.mobile,
                          }));
                        }}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 border transition-all flex items-center gap-1.5 ${
                          isSelected
                            ? "bg-rose-600 text-white border-rose-600 shadow-sm shadow-rose-600/20"
                            : "bg-card border-border/50 text-foreground hover:border-rose-300"
                        }`}
                      >
                        <Heart className="w-3.5 h-3.5 text-rose-500 fill-rose-500/20" />
                        <span>{m.relationship === "Other" ? m.customRelationship || "Relative" : m.relationship} ({m.fullName})</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-5">
                <div>
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-2 block px-1">Full Name</label>
                  <Input placeholder="Enter patient's name" maxLength={80} value={patient.name} onChange={(e) => setPatient({ ...patient, name: e.target.value })} className="h-14 bg-card rounded-2xl" />
                </div>
                <div className="flex gap-4">
                  <div className="flex-1">
                    <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-2 block px-1">Age</label>
                    <Input type="text" inputMode="numeric" maxLength={3} placeholder="e.g. 45" value={patient.age} onChange={(e) => setPatient({ ...patient, age: sanitizeAge(e.target.value) })} className="h-14 bg-card rounded-2xl" />
                  </div>
                  <div className="flex-[2]">
                    <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-2 block px-1">Gender</label>
                    <div className="flex gap-2">
                      {["Male", "Female"].map((g) => (
                        <button key={g} onClick={() => setPatient({ ...patient, gender: g })} className={`flex-1 h-14 rounded-2xl font-bold text-sm border ${patient.gender === g ? "bg-rose-600 text-white border-rose-600" : "bg-card border-border/50 text-foreground"}`}>{g}</button>
                      ))}
                    </div>
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-2 block px-1">Mobile Number</label>
                  <Input type="tel" inputMode="numeric" maxLength={10} placeholder="10-digit mobile" value={patient.mobile} onChange={(e) => setPatient({ ...patient, mobile: sanitizePhone(e.target.value) })} className="h-14 bg-card rounded-2xl" />
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-2 block px-1">Optional Notes</label>
                  <Textarea placeholder="e.g., High BP history, feels dizzy" maxLength={500} value={patient.notes} onChange={(e) => setPatient({ ...patient, notes: e.target.value })} className="min-h-[100px] bg-card rounded-2xl resize-none" />
                </div>
              </div>
              <div className="mt-8">
                <button
                  onClick={progressToPayment}
                  disabled={!patient.name || !(Number(patient.age) >= 1) || !patient.gender || patient.mobile.length !== 10}
                  className="w-full bg-rose-600 text-white py-4 rounded-2xl font-bold text-sm active:scale-[0.98] transition-transform shadow-lg shadow-rose-600/20 disabled:opacity-50"
                >
                  Proceed to Check Out
                </button>
              </div>
            </div>
          )}

          {step === "PAYMENT" && (
            <div key="payment" data-initial={false} data-animate={{ opacity: 1, x: 0 }} data-exit={{ opacity: 0, x: -20 }} className="p-4 pb-4">
              <h2 className="text-xl font-black mb-4">Check Out</h2>

              {/* Appointment Details */}
              <div className="bg-card border border-border/50 rounded-3xl p-4 mb-4 shadow-sm">
                <button onClick={() => setAppointmentOpen(!appointmentOpen)} className="w-full flex items-center justify-between">
                  <h3 className="text-sm font-black text-foreground flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-rose-600" /> Appointment Details
                  </h3>
                  {appointmentOpen ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                </button>
                {appointmentOpen && (
                  <div className="mt-3 pt-3 border-t border-border/40 space-y-2 text-xs">
                    <div className="flex items-center gap-2 text-foreground font-semibold">
                      <Building2 className="w-3.5 h-3.5 text-rose-600" />
                      <span>{selectedLab?.name ?? "Partner Diagnostic Lab"}</span>
                    </div>
                    <div className="flex items-center gap-2 text-foreground">
                      <Clock className="w-3.5 h-3.5 text-rose-600" />
                      <span>{visitDayLabel} • {appointment.timeSlot}</span>
                    </div>
                    {selectedAddress && (
                      <div className="flex items-start gap-2 text-muted-foreground">
                        <MapPin className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                        <span className="leading-snug">{selectedAddress.fullAddress}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Order & Patient Details */}
              <div className="bg-card border border-border/50 rounded-3xl p-4 mb-4 shadow-sm">
                <button onClick={() => setOrderOpen(!orderOpen)} className="w-full flex items-center justify-between">
                  <h3 className="text-sm font-black text-foreground flex items-center gap-2">
                    <User className="w-4 h-4 text-rose-600" /> Order & Patient Details
                  </h3>
                </button>
                {orderOpen && (
                  <div className="mt-3 pt-3 border-t border-border/40 space-y-2.5">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-bold text-foreground">{patient.name}</span>
                      <span className="text-muted-foreground font-medium">{patient.age} yrs • {patient.gender} • +91 {patient.mobile}</span>
                    </div>
                    <div className="flex justify-between items-center text-xs pt-2 border-t border-border/30">
                      <span className="font-medium text-foreground">At-Home ECG Test — {selectedLab?.name}</span>
                      <span className="font-bold text-foreground">{formatRupees(rawPrice)}</span>
                    </div>
                  </div>
                )}
              </div>


              {/* Bill Summary */}
              <div className="bg-card border border-border/50 rounded-3xl p-5 shadow-sm space-y-3">
                <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Bill Summary</h3>
                <div className="flex justify-between text-xs font-semibold text-muted-foreground">
                  <span>MRP Total</span>
                  <span className="text-foreground">{formatRupees(rawPrice)}.00</span>
                </div>
                <div className="flex justify-between text-xs font-semibold">
                  <span className="text-muted-foreground">Home Visit Fee</span>
                  <span className="text-emerald-600 font-bold">FREE</span>
                </div>
                <div className="flex justify-between text-xs font-semibold">
                  <span className="text-muted-foreground">Platform Fee</span>
                  <span className="text-foreground font-bold">{knownPlatformFee !== null ? `${formatRupees(knownPlatformFee)}.00` : platformFeeLoading ? "…" : "—"}</span>
                </div>
                <div className="pt-3 border-t border-border/40 flex justify-between items-center">
                  <span className="text-sm font-black text-foreground">Payable Amount</span>
                  <span className="text-lg font-black text-rose-600">{priceText}{knownPlatformFee !== null && ".00"}</span>
                </div>
              </div>

              {/* Checkout Bar (Moved Inline) */}
              <div className="mt-4 bg-card rounded-2xl border border-border/70 p-4 shadow-sm mb-4 flex flex-col gap-3">
                <div className="flex justify-center mb-1">
                  <div className="flex items-center gap-1.5 bg-rose-50 text-rose-600 px-3 py-1.5 rounded-full border border-rose-200">
                    <CheckCircle2 className="w-4 h-4" />
                    <span className="text-[11px] font-bold uppercase tracking-wider">
                      {selectedPaymentMethod.name}
                    </span>
                  </div>
                </div>
                <Button
                  onClick={() => handlePlaceOrder()}
                  disabled={placing}
                  className="w-full h-13 rounded-2xl text-sm font-black bg-rose-600 hover:bg-rose-700 text-white shadow-lg shadow-rose-600/25 flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {placing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CreditCard className="w-4 h-4" />
                  )}
                  <span>{placing ? "Placing Order…" : `Place Order • ${priceText}`}</span>
                </Button>
              </div>
            </div>
          )}

          {step === "SUMMARY" && (
            <div key="summary" data-initial={false} data-animate={{ opacity: 1, x: 0 }} data-exit={{ opacity: 0, x: -20 }} className="p-4">
              <h2 className="text-xl font-black mb-6">Booking Summary</h2>

              <div className="bg-card border border-border/50 rounded-3xl p-5 mb-6 shadow-sm">
                <div className="flex items-start gap-4 mb-5 pb-5 border-b border-border/40">
                  <div className="w-12 h-12 rounded-2xl bg-rose-50 flex items-center justify-center shrink-0">
                    <HeartPulse className="w-6 h-6 text-rose-600" />
                  </div>
                  <div>
                    <h3 className="text-[15px] font-black text-foreground mb-1">At-Home ECG Test</h3>
                    <p className="text-xs font-medium text-muted-foreground">{selectedLab?.name}</p>
                  </div>
                </div>
                <div className="space-y-4">
                  <div className="flex gap-3 items-start">
                    <User className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                    <div>
                      <span className="block text-xs font-bold text-foreground">{patient.name}</span>
                      <span className="block text-[11px] font-medium text-muted-foreground">{patient.age} yrs • {patient.gender} • +91 {patient.mobile}</span>
                    </div>
                  </div>
                  <div className="flex gap-3 items-start">
                    <Calendar className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                    <div>
                      <span className="block text-xs font-bold text-foreground">{appointment.date}</span>
                      <span className="block text-[11px] font-medium text-muted-foreground">{appointment.timeSlot}</span>
                    </div>
                  </div>
                  <div className="flex gap-3 items-start">
                    <MapPin className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                    <div>
                      <span className="block text-xs font-bold text-foreground">Visit Address</span>
                      <span className="block text-[11px] font-medium text-muted-foreground leading-relaxed">{selectedAddress?.fullAddress}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="bg-card border border-border/50 rounded-3xl p-5 mb-6 shadow-sm">
                <h3 className="text-[13px] font-black uppercase tracking-widest text-muted-foreground mb-4">Payment Details</h3>
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between"><span className="font-semibold text-muted-foreground">Visit Charge</span><span className="font-bold text-foreground">{formatRupees(rawPrice)}</span></div>
                  <div className="flex justify-between"><span className="font-semibold text-muted-foreground">Platform Fee</span><span className="font-bold text-foreground">{formatRupees(platformFee)}</span></div>
                  <div className="flex justify-between"><span className="font-semibold text-muted-foreground">Convenience Fee</span><span className="font-bold text-success">Free</span></div>
                  <div className="flex justify-between pt-3 border-t border-border/40"><span className="font-black text-foreground">Total</span><span className="font-black text-rose-600 text-lg">{formatRupees(price)}</span></div>
                </div>
              </div>
            </div>
          )}

        </AnimatePresence>
        )}
      </div>

      <AddFamilyMemberDialog open={addMemberOpen} onOpenChange={setAddMemberOpen} onAdd={() => setAddMemberOpen(false)} />
    
      <RepeatBookingDialog
        tests={alreadyBookedTests}
        onClose={() => setAlreadyBookedTests([])}
        onBookAgain={() => handlePlaceOrder(true)}
      />

      <Dialog open={showPrivacyDialog} onOpenChange={setShowPrivacyDialog}>
        <DialogContent className="w-[85vw] max-w-sm rounded-3xl p-8 pt-10 text-center gap-3">
          <DialogTitle className="sr-only">Data Privacy Guaranteed</DialogTitle>
          <div className="mx-auto w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mb-1">
            <Lock className="w-8 h-8 text-emerald-600" strokeWidth={2} />
          </div>
          <h2 className="text-xl font-extrabold text-[#1a2b3c] tracking-tight">Data Privacy Guaranteed</h2>
          <p className="text-[13px] text-slate-500 font-medium px-4">
            Your data is secure and it's fully encrypted.
          </p>
          
          <Button 
            onClick={() => setShowPrivacyDialog(false)}
            className="w-full mt-4 h-12 rounded-2xl bg-[#1a2b3c] text-white font-bold hover:bg-[#2a3b4c]"
          >
            Okay, got it
          </Button>
        </DialogContent>
      </Dialog>

      </MobileLayout>
  );
};

export default ECGTestScreen;
