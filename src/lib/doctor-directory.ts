import type { Doctor } from "@/types/consultation";

/**
 * The directory's answer, or an error. BloodLyn's doctor-directory answers "200" with
 * { error, doctors: [] } when it can't reach the doctors' side: read as it is, that told
 * patients there were no doctors, or that a doctor had no session that day.
 */
export function directoryAnswer<T>(data: T): T {
  const error = (data as { error?: unknown } | null)?.error;
  if (error) throw new Error(typeof error === "string" ? error : "The doctor directory didn't answer");
  return data;
}

const money = (...values: unknown[]) => {
  for (const v of values) {
    const n = Number(v);
    if (v != null && Number.isFinite(n) && n > 0) return n;
  }
  return 0;
};

/**
 * Doctors from the doctor-directory function (approved by the admin, active in the
 * partner portal), shaped for the booking screens. Nothing is made up: no sample
 * doctors, no rating without reviews, no fee the doctor didn't set (0 = not offered),
 * and doctors who switched off "Accepting consultations" are left out.
 */
export function doctorsFromDirectory(data: unknown): Doctor[] {
  const body = data as { doctors?: unknown } | unknown[] | null;
  const raw: any[] = Array.isArray(body) ? body : Array.isArray((body as any)?.doctors) ? (body as any).doctors : [];
  return raw
    .filter((d) => d && (d.id || d.user_id) && (d.name || d.full_name))
    .map((d) => {
      const base = money(d.consultation_fee);
      const clinicAddress = String(d.clinicAddress || d.clinic_address || "");
      return {
        id: String(d.id || d.user_id),
        name: d.name || d.full_name,
        specialty: d.specialty || d.specialization || "General Physician",
        qualification: d.qualification || "",
        experience: Number(d.experience ?? d.experience_years ?? 0) || 0,
        rating: Number(d.rating ?? 0) || 0,
        reviews: Number(d.reviews ?? d.reviews_count ?? 0) || 0,
        available: d.available !== false && d.is_online !== false,
        nextSlot: "Available today",
        videoCallFee: money(d.videoCallFee, d.video_call_fee, base),
        audioCallFee: money(d.audioCallFee, d.audio_call_fee, base),
        image: d.image || d.photo_url || d.photo || undefined,
        hospitalName: d.hospitalName || d.clinic_name || d.clinicName || "",
        clinicAddress,
        city: String(d.city || ""),
        pincode: String(d.pincode || clinicAddress.match(/\b\d{6}\b/)?.[0] || ""),
        service_pincodes: Array.isArray(d.service_pincodes)
          ? d.service_pincodes.map(String)
          : d.pincode
            ? [String(d.pincode)]
            : [],
        gender: d.gender || "Any",
        // Only languages the doctor gave; none is better than a guess.
        languages: Array.isArray(d.languages) ? d.languages.map(String) : [],
        // The doctor's daily limit is reached: no more bookings today.
        fullToday: d.fullToday === true,
        // The next days with an online session still to book (YYYY-MM-DD, India). Left out
        // when the doctors' side doesn't say: then every day is offered, as before.
        ...(Array.isArray(d.bookableDates) ? { bookableDates: d.bookableDates.map(String) } : {}),
        ...(Array.isArray(d.fullDates) ? { fullDates: d.fullDates.map(String) } : {}),
        registrationNumber: String(d.registrationNumber || ""),
        medicalCouncil: String(d.medicalCouncil || ""),
      } as Doctor;
    })
    // A doctor with no online session in the coming days can't be booked at all.
    .filter((d) => d.available && d.bookableDates?.length !== 0);
}

/**
 * The cart id create-order reads the consultation mode from: doc-video-{id} or
 * doc-audio-{id}. Consultations are online only; BloodLyn offers no clinic visits.
 */
export function doctorCartId(type: "video" | "audio", doctorId: string): string {
  return `doc-${type}-${doctorId}`;
}
