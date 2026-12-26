import { formatRupees } from "@/lib/booking-format";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { CalendarClock, Check, ChevronDown, Clock, FileText, Heart, Loader2, Plus, ShieldCheck, User, Wallet } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import MobileLayout from "@/components/layout/MobileLayout";
import ScreenHeader from "@/components/layout/ScreenHeader";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import AddFamilyMemberDialog from "@/components/AddFamilyMemberDialog";
import { DoctorAvatar } from "@/components/doctors/DoctorAvatar";
import { supabase } from "@/integrations/supabase/client";
import { reportBookingFailure } from "@/lib/reportBookingError";
import { useAuth } from "@/hooks/useAuth";
import { useFamilyMembers, type FamilyMember } from "@/hooks/useFamilyMembers";
import { useSelfPatient, type PatientDetails } from "@/hooks/useSelfPatient";
import type { Doctor } from "@/types/consultation";
import { doctorCartId } from "@/lib/doctor-directory";
import { GENDERS, bookingDayText, bookingDays, bookingReason, fullOn, hasSessionOn, nextBookableDay, patientAge, patientName, sessionName, shortHours } from "@/lib/doctor-booking";
import { istTimeLabel } from "@/lib/consult-time";
import { indianMobile } from "../../supabase/functions/_shared/phone";
import { MAX_SHARED_REPORTS } from "../../supabase/functions/_shared/consultBooking";
import { useDoctorSessions } from "@/hooks/useDoctorSessions";
import { useMyReports } from "@/hooks/useMyReports";
import { hasReport } from "@/lib/report-list";
import { formatTestsLabel } from "@/lib/format-tests";
import { doctorName, problemsFor, specialtyByKey, specialtyOf, type ConsultType } from "@/lib/doctor-finder";
import { sanitizeBloodPressure, sanitizeBloodSugar } from "@/utils/inputSanitizers";
import { MODES, feeOf } from "@/components/doctors/consultModes";
import { usePlatformFeeFlat } from "@/hooks/usePlatformFee";
import { CONSULT_PAY_RULES_KEY, useConsultPayRules } from "@/hooks/useConsultPay";
import { PayDoctorSheet } from "@/components/doctors/PayDoctorSheet";
import { REFUND_RULE } from "../../supabase/functions/_shared/consultMoney";

export interface BookDoctorState {
  doctor: Doctor;
  type: ConsultType;
  /** The specialty the patient chose on the doctor list: its common problems are offered. */
  specialty?: string | null;
  /** Book for this person instead of asking (kept for links that already know). */
  patient?: PatientDetails;
}

/** No answer came back: the same attempt (its key) is never charged twice. */
const UNSURE_IF_PAID = "We couldn't confirm your booking. Please try again. You won't be charged twice.";

const CALL_NAME = { video: "Video Call", audio: "Audio Call" } as const;

/** "12 Dec 2026": when the lab sent a report. */
const reportDay = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

/**
 * Booking a doctor on one page: who it's for, when, briefly what's wrong (the rest is said
 * on the call) and, if they like, which of their BloodLyn lab reports the doctor may open.
 * The patient picks one of the doctor's free times today or in the next six days, or asks
 * for today "as soon as possible", and the doctor then sets the time. Either way the
 * doctor sends the Google Meet link. Paid online now, or after the consultation while Admin
 * has online payment switched off (useConsultPayRules).
 */
const BookDoctorScreen = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const state = useLocation().state as BookDoctorState | null;
  const self = useSelfPatient();
  const { members, addMember } = useFamilyMembers();

  // Today and the next six days. A doctor full today can still be booked on a later day.
  const days = useMemo(() => bookingDays(), []);
  const fullToday = !!state?.doctor?.fullToday;
  // Opens on the first day with a session, when the doctors' side says which days have one.
  const [day, setDay] = useState(() => (state?.doctor && nextBookableDay(state.doctor)?.date) || (fullToday ? days[1].date : days[0].date));
  // The online session picked ("8:00 AM - 10:00 AM"): the patient gets its next token.
  const [slot, setSlot] = useState<string | null>(null);
  const sessionsQuery = useDoctorSessions(state?.doctor ? String(state.doctor.id) : undefined, day);
  const sessions = useMemo(() => sessionsQuery.data?.sessions ?? [], [sessionsQuery.data]);
  // A session that filled up or closed while this screen was open can't stay picked.
  useEffect(() => {
    if (slot && sessionsQuery.data && !sessionsQuery.data.sessions.some((s) => s.label === slot && s.open)) setSlot(null);
  }, [slot, sessionsQuery.data]);
  const pickDay = (date: string) => {
    setDay(date);
    setSlot(null);
  };
  // The patient's lab reports they may let the doctor open (lib: same list as My Reports).
  const { data: myReports } = useMyReports();
  const reports = useMemo(() => (myReports ?? []).filter(hasReport), [myReports]);
  const [shared, setShared] = useState<string[]>([]);
  const [allReports, setAllReports] = useState(false);
  const [type, setType] = useState<BookDoctorState["type"]>(state?.type ?? "video");
  const [who, setWho] = useState<string>("self");
  // The number the doctor phones if BloodLyn is closed when they call: the person's own,
  // else the account holder's, unless the patient types another. Required to book.
  const [typedPhone, setTypedPhone] = useState<string | null>(null);
  const [phoneTouched, setPhoneTouched] = useState(false);
  useEffect(() => {
    setTypedPhone(null);
    setPhoneTouched(false);
  }, [who]);
  // What the patient's profile doesn't have, asked for here: the doctor must know who they
  // are seeing, and the prescription carries the name, age and gender.
  const [typedSelf, setTypedSelf] = useState({ name: "", age: "", gender: "" });
  const [detailsTouched, setDetailsTouched] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [showHealth, setShowHealth] = useState(false);
  const [health, setHealth] = useState({ bp: "", sugar: "", medicines: "" });
  const [placing, setPlacing] = useState(false);
  // One key per visit to this screen: a double tap or a retry is the same booking, while
  // booking again (another family member, or after cancelling) is a new one. The server
  // refuses a second open booking for the same person, doctor and day.
  const attemptKey = useRef(crypto.randomUUID());
  // The same flat platform fee as lab tests; the server charges it whatever this shows.
  const platformFee = usePlatformFeeFlat();
  // Paid online now, or after the consultation. Unknown until it's read: nothing can be booked yet.
  const payRules = useConsultPayRules();
  const prepaid = payRules.data?.on === true;
  const [paySheet, setPaySheet] = useState(false);

  useEffect(() => {
    if (!state?.doctor) navigate("/doctor-consult", { replace: true });
  }, [state, navigate]);

  if (!state?.doctor) return null;
  const { doctor } = state;
  const offered = (["video", "audio"] as const).filter((t) => feeOf(doctor, t) > 0);
  const fee = feeOf(doctor, type);
  const total = fee + platformFee;
  const specialty = specialtyByKey(state.specialty) ?? specialtyOf(doctor);
  const suggestions = problemsFor(state.specialty, doctor);
  const dayInfo = days.find((d) => d.date === day) ?? days[0];
  const isToday = day === days[0].date;
  const ready = slot !== null;
  const dayWord = isToday || dayInfo.top === "Tomorrow" ? dayInfo.top.toLowerCase() : bookingDayText(dayInfo);
  const whenText = slot ? `${bookingDayText(dayInfo)}, ${shortHours(slot)} session` : "Pick a session";

  const profile: PatientDetails = state.patient ?? self ?? { name: "Me", age: "", gender: "", phone: "" };
  const forSelf = who === "self";
  // Only once the profile is read, so the questions don't flash up while it loads.
  const profileRead = !!(state.patient ?? self);
  const asks = {
    name: profileRead && !patientName(profile.name),
    age: profileRead && patientAge(profile.age) === null,
    gender: profileRead && !profile.gender,
  };
  const asksAny = forSelf && (asks.name || asks.age || asks.gender);
  const problemsWith = {
    name: asks.name && !patientName(typedSelf.name),
    age: asks.age && patientAge(typedSelf.age) === null,
    gender: asks.gender && !typedSelf.gender,
  };
  const detailsMissing = forSelf && (problemsWith.name || problemsWith.age || problemsWith.gender);
  const selfPatient: PatientDetails = {
    ...profile,
    name: asks.name ? patientName(typedSelf.name) || "Me" : profile.name,
    age: asks.age ? typedSelf.age.trim() : profile.age,
    gender: asks.gender ? typedSelf.gender : profile.gender,
  };
  const member = who === "self" ? null : members.find((m) => m.id === who) ?? null;
  const patient: PatientDetails = member
    ? { name: member.fullName, age: member.age, gender: member.gender, phone: member.phone }
    : selfPatient;
  const savedPhone = indianMobile(patient.phone) ?? indianMobile(selfPatient.phone) ?? "";
  const phoneText = typedPhone ?? savedPhone;
  const contactPhone = indianMobile(phoneText);

  const sessionDay = isToday || dayInfo.top === "Tomorrow" ? dayWord : `on ${dayWord}`;
  const pickedNext = sessions.find((s) => s.label === slot)?.next;
  const whatHappens = !slot
    ? "Pick a session that suits you."
    : pickedNext
      ? `You'd be token ${pickedNext.token} in ${doctorName(doctor.name)}'s ${shortHours(slot)} session ${sessionDay}, at about ${istTimeLabel(Date.parse(pickedNext.at))}. The doctor sees patients one by one, in token order, on Google Meet. Open the app around then; you join when the doctor calls you.`
      : `You get a token for ${doctorName(doctor.name)}'s ${shortHours(slot)} session ${sessionDay}. The doctor sees patients one by one, in token order, on Google Meet. Your booking shows your likely time, and you join when the doctor calls you.`;

  const toggleReport = (reportId: string) =>
    setShared((list) =>
      list.includes(reportId) ? list.filter((r) => r !== reportId) : list.length < MAX_SHARED_REPORTS ? [...list, reportId] : list,
    );
  const personOf = (report: { family_members?: { full_name: string } | null }) => report.family_members?.full_name?.trim() || "You";

  const toggleProblem = (label: string) =>
    setProblems((list) => (list.includes(label) ? list.filter((p) => p !== label) : list.length < 5 ? [...list, label] : list));

  const addFamilyMember = async (data: Omit<FamilyMember, "id">) => {
    const added = await addMember(data);
    if (added) {
      setWho(added.id);
    }
  };

  /** Whether everything needed is filled in; if not, says what's missing. */
  const complete = (): boolean => {
    if (!user || placing || !payRules.data || (forSelf && !profileRead)) return false;
    if (!ready) {
      toast.error("Pick a session for the consultation.");
      return false;
    }
    if (detailsMissing) {
      setDetailsTouched(true);
      toast.error("Add the patient's details for the doctor.");
      document.getElementById("patient-details")?.scrollIntoView?.({ block: "center" });
      return false;
    }
    if (!contactPhone) {
      setPhoneTouched(true);
      toast.error("Add a 10-digit mobile number so the doctor can call you.");
      return false;
    }
    return true;
  };

  const confirm = async () => {
    if (!user || !complete()) return;
    setPlacing(true);
    try {
      const age = parseInt(patient.age, 10);
      const labName = doctor.hospitalName || "BloodLyn Medical Care";
      const reason = bookingReason(problems, note, health);
      const item = {
        id: doctorCartId(type, String(doctor.id)),
        name: `${CALL_NAME[type]} with ${doctor.name} (${patient.name})`,
        price: fee,
        quantity: 1,
        // Not a lab: create-order only accepts real lab ids here.
        labId: null,
        labName,
        vendorId: String(doctor.id),
      };
      const { data, error } = await supabase.functions.invoke("create-order", {
        body: {
          cartItems: [item],
          addressId: null,
          scheduledDate: day,
          scheduledTimeSlot: slot,
          subtotal: fee,
          discount: 0,
          total,
          paymentMethod: prepaid ? "online" : "cod",
          // The total agreed to on the payment sheet: the server takes exactly this or nothing.
          payment: prepaid ? { amount: total } : undefined,
          patientName: patient.name,
          patientAge: Number.isFinite(age) && age >= 0 && age <= 120 ? age : null,
          patientGender: patient.gender || null,
          patientPhone: contactPhone,
          labId: null,
          labName,
          vendorId: String(doctor.id),
          reason: reason || undefined,
          // Only the patient's own reports with a file reach the doctor; the server checks.
          sharedReportIds: shared.length ? shared : undefined,
        },
        headers: { "Idempotency-Key": `doc-${attemptKey.current}-${day}-${type}` },
      });

      let body = (data ?? {}) as { orderId?: string; error?: string; code?: string; platformFee?: number; refunded?: number };
      // functions.invoke hides the body of a refused request in error.context.
      const ctx = (error as { context?: Response } | null)?.context;
      if (error && ctx && typeof ctx.json === "function") {
        body = (await ctx.json().catch(() => null)) ?? body;
      }
      if (body.code === "already_booked" && body.orderId) {
        toast.info(`${patient.name} already has this booking with ${doctorName(doctor.name)} for ${dayWord}.`);
        navigate(`/appointment/${body.orderId}`, { replace: true });
        return;
      }
      // Admin switched online payment on or off, or changed the platform fee, a moment ago:
      // show it as it is now. Nothing was booked or taken.
      if (body.code === "payment_required" || body.code === "payment_off" || body.code === "amount_changed") {
        toast.error(body.code === "payment_required" ? "Doctors are now paid online when you book. Please check the details and pay." : body.error);
        if (typeof body.platformFee === "number") queryClient.setQueryData(["platform-fee-flat"], body.platformFee);
        void queryClient.invalidateQueries({ queryKey: CONSULT_PAY_RULES_KEY });
        return;
      }
      // Money taken and returned at once is worth reading, so it stays longer.
      const showFor = body.refunded ? { duration: 10_000 } : undefined;
      // The session filled up or closed a moment earlier: show what's still open.
      if (body.code === "session_full" || body.code === "session_closed" || body.code === "slot_taken") {
        toast.error(body.error || "That session is full now. Please pick another session.", showFor);
        setSlot(null);
        void queryClient.invalidateQueries({ queryKey: ["doctor-sessions", String(doctor.id), day] });
        return;
      }
      if (error || !body.orderId) {
        void reportBookingFailure("doctor", error, body);
        toast.error(body.error || (prepaid ? UNSURE_IF_PAID : "Couldn't book. Please try again."), showFor);
        return;
      }

      // Booking for themselves with details missing on their profile: keep them for next
      // time. (The profile has a date of birth, not an age, so the age isn't kept.)
      if (forSelf && !state.patient && !self?.unread) {
        const keep = {
          ...(indianMobile(self?.phone) ? {} : { phone: contactPhone }),
          ...(asks.name ? { full_name: patient.name } : {}),
          ...(asks.gender ? { gender: patient.gender.toLowerCase() } : {}),
        };
        if (Object.keys(keep).length > 0) {
          void supabase.from("profiles").update(keep).eq("id", user.id).then(({ error: saveError }) => {
            if (saveError) console.warn("Couldn't save the patient's details to the profile", saveError.message);
          });
        }
      }
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      navigate(`/appointment/${body.orderId}?booked=1`, { replace: true });
    } catch (e) {
      console.error("Doctor booking failed", e);
      void reportBookingFailure("doctor", e);
      toast.error(prepaid ? UNSURE_IF_PAID : "Something went wrong. Please try again.");
    } finally {
      setPaySheet(false);
      setPlacing(false);
    }
  };

  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-3.5 py-2 text-[13px] font-semibold transition-colors ${
      active ? "border-primary bg-primary text-primary-foreground" : "border-border/70 bg-card text-foreground"
    }`;

  return (
    <MobileLayout showNav={false}>
      <ScreenHeader title="Book consultation" />

      <div className="space-y-6 px-4 pb-[calc(var(--sab)+128px)] pt-4">
        {/* Doctor and mode */}
        <section className="rounded-3xl border border-border/60 bg-card p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <DoctorAvatar name={doctor.name} image={doctor.image} id={doctor.id} className="h-12 w-12 rounded-2xl text-sm" />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-extrabold leading-tight text-foreground">{doctorName(doctor.name)}</h2>
              <p className="truncate text-xs text-muted-foreground">
                {doctor.specialty}
                {doctor.experience > 0 ? ` · ${doctor.experience} yrs exp` : ""}
              </p>
            </div>
          </div>
          {offered.length > 1 && (
            <div className="mt-3.5 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Consultation type">
              {offered.map((t) => {
                const info = MODES[t];
                const active = t === type;
                return (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setType(t)}
                    className={`rounded-2xl border px-2 py-2.5 text-center transition-colors ${active ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "border-border/70"}`}
                  >
                    <info.icon className={`mx-auto h-4 w-4 ${active ? "text-primary" : "text-muted-foreground"}`} />
                    <p className="mt-1 text-xs font-bold text-foreground">{info.short}</p>
                    <p className="text-[11px] font-semibold tabular-nums text-muted-foreground">{formatRupees(feeOf(doctor, t))}</p>
                  </button>
                );
              })}
            </div>
          )}
          {offered.length <= 1 && (
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary">
              {(() => {
                const Icon = MODES[type].icon;
                return <Icon className="h-3.5 w-3.5" />;
              })()}
              {MODES[type].label} · {formatRupees(fee)}
            </p>
          )}
        </section>

        {/* Patient */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="text-sm font-black text-foreground">Who is it for?</h3>
            <button type="button" onClick={() => setAddingMember(true)} className="flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
              <Plus className="h-3.5 w-3.5" /> Add member
            </button>
          </div>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-none">
            <button type="button" aria-pressed={who === "self"} onClick={() => setWho("self")} className={`${chip(who === "self")} flex items-center gap-1.5`}>
              <User className="h-3.5 w-3.5" /> Me{selfPatient.name && selfPatient.name !== "Me" ? ` (${selfPatient.name})` : ""}
            </button>
            {members.map((m) => (
              <button key={m.id} type="button" aria-pressed={who === m.id} onClick={() => setWho(m.id)} className={`${chip(who === m.id)} flex items-center gap-1.5`}>
                <Heart className="h-3.5 w-3.5" /> {m.fullName}
                <span className={who === m.id ? "text-primary-foreground/75" : "text-muted-foreground"}>
                  {m.relationship === "Other" ? m.customRelationship || "Relative" : m.relationship === "Self" ? "" : m.relationship}
                </span>
              </button>
            ))}
          </div>
          {asksAny && (
            <div id="patient-details" className="mt-3 space-y-3 rounded-2xl border border-border/70 bg-card p-3.5">
              <p className="text-xs leading-snug text-muted-foreground">The doctor needs these for you and your prescription.</p>
              {asks.name && (
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-muted-foreground">Full name</span>
                  <input
                    value={typedSelf.name}
                    onChange={(e) => setTypedSelf((v) => ({ ...v, name: e.target.value.slice(0, 80) }))}
                    autoComplete="name"
                    aria-invalid={detailsTouched && problemsWith.name}
                    className={`h-11 w-full rounded-xl border bg-background px-3 text-sm outline-none focus:border-primary/50 ${detailsTouched && problemsWith.name ? "border-destructive" : "border-border/70"}`}
                  />
                  {detailsTouched && problemsWith.name && <span className="block text-xs text-destructive">Enter your full name.</span>}
                </label>
              )}
              {asks.age && (
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-muted-foreground">Age</span>
                  <input
                    value={typedSelf.age}
                    onChange={(e) => setTypedSelf((v) => ({ ...v, age: e.target.value.replace(/\D/g, "").slice(0, 3) }))}
                    inputMode="numeric"
                    aria-invalid={detailsTouched && problemsWith.age}
                    className={`h-11 w-full rounded-xl border bg-background px-3 text-sm outline-none focus:border-primary/50 ${detailsTouched && problemsWith.age ? "border-destructive" : "border-border/70"}`}
                  />
                  {detailsTouched && problemsWith.age && <span className="block text-xs text-destructive">Enter an age from 1 to 120.</span>}
                </label>
              )}
              {asks.gender && (
                <div>
                  <p className="text-xs font-semibold text-muted-foreground">Gender</p>
                  <div className="mt-1.5 flex gap-2" role="radiogroup" aria-label="Gender">
                    {GENDERS.map((g) => (
                      <button key={g} type="button" role="radio" aria-checked={typedSelf.gender === g} onClick={() => setTypedSelf((v) => ({ ...v, gender: g }))} className={chip(typedSelf.gender === g)}>
                        {g}
                      </button>
                    ))}
                  </div>
                  {detailsTouched && problemsWith.gender && <p className="mt-1 text-xs text-destructive">Choose one.</p>}
                </div>
              )}
            </div>
          )}
          {!asksAny && (patient.age || patient.gender) && (
            <p className="mt-2 text-xs text-muted-foreground">
              {[patient.age && `${patient.age} yrs`, patient.gender].filter(Boolean).join(" · ")}
            </p>
          )}

          <label htmlFor="doctor-call-phone" className="mt-4 block text-[13px] font-bold text-foreground">
            Phone number for the doctor
          </label>
          <div
            className={`mt-1.5 flex h-12 items-center gap-2 rounded-2xl border bg-card px-3.5 ${
              phoneTouched && !contactPhone ? "border-destructive" : "border-border/70"
            }`}
          >
            <span className="text-sm font-semibold text-muted-foreground">+91</span>
            <input
              id="doctor-call-phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={14}
              placeholder="10-digit mobile number"
              value={phoneText}
              onChange={(e) => setTypedPhone(e.target.value.replace(/[^\d\s+]/g, ""))}
              onBlur={() => setPhoneTouched(true)}
              aria-invalid={phoneTouched && !contactPhone}
              aria-describedby="doctor-call-phone-hint"
              className="h-full min-w-0 flex-1 bg-transparent text-[15px] font-semibold tabular-nums text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground"
            />
          </div>
          <p id="doctor-call-phone-hint" className={`mt-1.5 text-xs leading-snug ${phoneTouched && !contactPhone ? "text-destructive" : "text-muted-foreground"}`}>
            {phoneTouched && !contactPhone
              ? "Enter a 10-digit mobile number."
              : "The doctor phones this number if they can't reach you on Google Meet."}
          </p>
        </section>

        {/* When: one of the doctor's free times, or today as soon as possible. */}
        <section>
          <h3 className="mb-2.5 text-sm font-black text-foreground">When?</h3>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-none" role="radiogroup" aria-label="Day">
            {days.map((d) => {
              const active = d.date === day;
              const full = fullOn(doctor, d.date);
              const off = !full && !hasSessionOn(doctor, d.date);
              return (
                <button
                  key={d.date}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={full ? `${bookingDayText(d)}, fully booked` : off ? `${bookingDayText(d)}, no session` : bookingDayText(d)}
                  disabled={full || off}
                  onClick={() => pickDay(d.date)}
                  className={`flex w-[60px] shrink-0 flex-col items-center rounded-2xl border py-2 transition-colors disabled:opacity-45 ${
                    active ? "border-primary bg-primary text-primary-foreground" : "border-border/70 bg-card text-foreground"
                  }`}
                >
                  <span className={`text-[11px] font-semibold ${active ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{d.top}</span>
                  <span className="text-lg font-black leading-tight">{d.day}</span>
                  <span className={`text-[11px] font-semibold ${active ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{full ? "Full" : off ? "Off" : d.month}</span>
                </button>
              );
            })}
          </div>

          <p className="mb-2 mt-3.5 text-xs font-bold text-muted-foreground">Pick a session</p>
          {sessionsQuery.isLoading ? (
            <div className="space-y-2" aria-label="Loading sessions">
              {Array.from({ length: 2 }, (_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-2xl bg-muted" />
              ))}
            </div>
          ) : sessionsQuery.isError ? (
            <p className="rounded-2xl bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
              Couldn't load the sessions.{" "}
              <button type="button" className="font-bold underline" onClick={() => void sessionsQuery.refetch()}>
                Try again
              </button>
            </p>
          ) : sessions.length === 0 ? (
            <p className="rounded-2xl bg-muted/60 px-3 py-2.5 text-xs text-muted-foreground">
              The doctor has no online session on this day. Try another day.
            </p>
          ) : (
            <div className="space-y-2" role="radiogroup" aria-label="Session">
              {sessions.map((s) => {
                const active = slot === s.label;
                return (
                  <button
                    key={s.label}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!s.open}
                    onClick={() => setSlot(s.label)}
                    className={`flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors disabled:opacity-50 ${
                      active ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "border-border/70 bg-card"
                    }`}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <Clock className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-foreground">{sessionName(s.starts)} · {shortHours(s.label)}</span>
                      <span className={`block text-xs ${s.open && s.left <= 3 ? "font-semibold text-amber-600" : "text-muted-foreground"}`}>
                        {s.open ? `${s.left} of ${s.capacity} tokens left` : s.reason === "full" ? "Full" : "Booking closed"}
                      </span>
                      {s.next && (
                        <span className="mt-0.5 block text-xs font-medium text-primary">
                          You'd be token {s.next.token} · about {istTimeLabel(Date.parse(s.next.at))}
                        </span>
                      )}
                    </span>
                    <span className={`h-4 w-4 shrink-0 rounded-full border-2 ${active ? "border-primary bg-primary shadow-[inset_0_0_0_2px_hsl(var(--card))]" : "border-border"}`} aria-hidden />
                  </button>
                );
              })}
            </div>
          )}

          <p className="mt-3 flex items-start gap-2 rounded-2xl border border-sky-500/20 bg-sky-500/5 px-3 py-2.5 text-xs leading-snug text-foreground">
            <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" /> {whatHappens}
          </p>
        </section>

        {/* Problem */}
        <section>
          <h3 className="text-sm font-black text-foreground">What's the problem? <span className="font-semibold text-muted-foreground">(optional)</span></h3>
          <p className="mb-2.5 text-xs text-muted-foreground">
            {specialty ? `Common reasons to see a ${specialty.label.toLowerCase()}. ` : ""}Pick any that fit; you can tell the doctor the rest on the call.
          </p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((label) => (
              <button key={label} type="button" aria-pressed={problems.includes(label)} onClick={() => toggleProblem(label)} className={chip(problems.includes(label))}>
                {label}
              </button>
            ))}
          </div>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 300))}
            placeholder="Anything else? E.g. since 3 days"
            aria-label="Describe the problem"
            className="mt-3 min-h-[84px] rounded-2xl text-sm"
          />
        </section>

        {/* Reports the doctor may open: the patient's own BloodLyn lab reports. */}
        {reports.length > 0 && (
          <section>
            <h3 className="text-sm font-black text-foreground">
              Share your reports <span className="font-semibold text-muted-foreground">(optional)</span>
            </h3>
            <p className="mb-2.5 text-xs text-muted-foreground">
              {doctorName(doctor.name)} can open the reports you tick, for this consultation. Up to {MAX_SHARED_REPORTS}.
            </p>
            <div className="space-y-2">
              {(allReports ? reports : reports.slice(0, 4)).map((report) => {
                const on = shared.includes(report.id);
                return (
                  <button
                    key={report.id}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    disabled={!on && shared.length >= MAX_SHARED_REPORTS}
                    onClick={() => toggleReport(report.id)}
                    className={`flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors disabled:opacity-50 ${
                      on ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "border-border/70 bg-card"
                    }`}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600">
                      <FileText className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-bold text-foreground">{formatTestsLabel(report.test_name, "Lab report")}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {[report.lab_name, reportDay(report.updated_at), personOf(report)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${on ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}
                      aria-hidden
                    >
                      {on && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
            {reports.length > 4 && !allReports && (
              <button type="button" onClick={() => setAllReports(true)} className="mt-2 text-xs font-bold text-primary">
                Show {reports.length - 4} more
              </button>
            )}
          </section>
        )}

        {/* Health details */}
        <section className="rounded-3xl border border-border/60 bg-card">
          <button type="button" onClick={() => setShowHealth((v) => !v)} aria-expanded={showHealth} className="flex w-full items-center justify-between px-4 py-3.5 text-left">
            <span>
              <span className="block text-sm font-bold text-foreground">Health details <span className="font-semibold text-muted-foreground">(optional)</span></span>
              <span className="block text-xs text-muted-foreground">BP, sugar and medicines you take</span>
            </span>
            <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${showHealth ? "rotate-180" : ""}`} />
          </button>
          {showHealth && (
            <div className="space-y-3 border-t border-border/50 px-4 pb-4 pt-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-muted-foreground">Blood pressure</span>
                  <input value={health.bp} onChange={(e) => setHealth((h) => ({ ...h, bp: sanitizeBloodPressure(e.target.value) }))} maxLength={7} placeholder="120/80" className="h-11 w-full rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus:border-primary/50" />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-muted-foreground">Sugar (mg/dL)</span>
                  <input value={health.sugar} onChange={(e) => setHealth((h) => ({ ...h, sugar: sanitizeBloodSugar(e.target.value) }))} inputMode="numeric" maxLength={3} placeholder="100" className="h-11 w-full rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus:border-primary/50" />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-muted-foreground">Medicines you take</span>
                <input value={health.medicines} onChange={(e) => setHealth((h) => ({ ...h, medicines: e.target.value.slice(0, 120) }))} placeholder="E.g. Metformin 500" className="h-11 w-full rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus:border-primary/50" />
              </label>
            </div>
          )}
        </section>

        {/* Bill */}
        <section className="rounded-3xl border border-border/60 bg-card p-4">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Consultation fee</span>
            <span className="font-bold tabular-nums text-foreground">{formatRupees(fee)}</span>
          </div>
          {platformFee > 0 && (
            <div className="mt-1.5 flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Platform fee</span>
              <span className="font-bold tabular-nums text-foreground">{formatRupees(platformFee)}</span>
            </div>
          )}
          <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-sm">
            <span className="font-bold text-foreground">Total</span>
            <span className="font-black tabular-nums text-foreground">{formatRupees(total)}</span>
          </div>
          {payRules.data && (
            <>
              <div className="mt-2 flex items-center justify-between border-t border-dashed border-border pt-2 text-sm">
                <span className="font-bold text-foreground">{prepaid ? "Pay now, online" : "Pay now"}</span>
                <span className={`font-black tabular-nums ${prepaid ? "text-foreground" : "text-emerald-600"}`}>{prepaid ? formatRupees(total) : "₹0"}</span>
              </div>
              <p className="mt-2.5 flex items-start gap-2 rounded-2xl bg-emerald-500/10 px-3 py-2 text-xs font-semibold leading-snug text-emerald-800 dark:text-emerald-300">
                <Wallet className="mt-0.5 h-4 w-4 shrink-0" />
                {prepaid ? REFUND_RULE : "You pay only after the doctor has seen you."}
              </p>
            </>
          )}
          {payRules.isError && !payRules.data && (
            <p className="mt-2.5 rounded-2xl bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
              Couldn't load how to pay.{" "}
              <button type="button" className="font-bold underline" onClick={() => void payRules.refetch()}>
                Try again
              </button>
            </p>
          )}
        </section>

        <p className="flex items-start gap-1.5 px-1 text-[11px] text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          {prepaid ? "" : "You can cancel any time before the consultation. "}Your booking is under My Orders → Appointments.
        </p>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full border-t border-border/60 bg-background px-4 pb-[calc(var(--sab)+12px)] pt-3 md:max-w-[430px]">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] font-semibold text-muted-foreground">
              {patient.name} · {whenText}
            </p>
            <p className="text-lg font-black tabular-nums text-foreground">{formatRupees(total)}</p>
          </div>
          <Button className="h-12 rounded-2xl px-6 text-[15px] font-bold" disabled={placing || !ready || !payRules.data || (forSelf && !profileRead)} onClick={() => (prepaid ? complete() && setPaySheet(true) : void confirm())}>
            {placing && !prepaid ? <Loader2 className="h-4 w-4 animate-spin" /> : prepaid ? `Pay ${formatRupees(total)} online` : "Confirm booking"}
          </Button>
        </div>
      </div>

      <PayDoctorSheet
        open={paySheet}
        onOpenChange={setPaySheet}
        doctor={doctorName(doctor.name)}
        when={whenText}
        fee={fee}
        platformFee={platformFee}
        demo={payRules.data?.demo !== false}
        paying={placing}
        onPay={() => void confirm()}
      />
      <AddFamilyMemberDialog open={addingMember} onOpenChange={setAddingMember} onAdd={addFamilyMember} existingMembers={members} />
    </MobileLayout>
  );
};

export default BookDoctorScreen;
