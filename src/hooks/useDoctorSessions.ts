import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { directoryAnswer } from "@/lib/doctor-directory";

export interface DoctorSession {
  /** "8:00 AM - 10:00 AM": what the booking sends. */
  label: string;
  /** "8:00 AM" */
  starts: string;
  ends: string;
  capacity: number;
  left: number;
  /** Can be booked now. */
  open: boolean;
  reason?: "full" | "closed";
  /** The token and likely time (ISO) the next booking would get, if the doctor's side sent it. */
  next?: { token: number; at: string };
}

const nextFrom = (value: unknown): DoctorSession["next"] | null => {
  const next = value as { token?: unknown; at?: unknown } | null | undefined;
  if (!next || !Number.isInteger(next.token) || (next.token as number) < 1) return null;
  if (typeof next.at !== "string" || !Number.isFinite(Date.parse(next.at))) return null;
  return { token: next.token as number, at: next.at };
};

const sessionsFrom = (value: unknown): DoctorSession[] =>
  (Array.isArray(value) ? value : []).flatMap((s) => {
    if (!s || typeof s.label !== "string" || typeof s.starts !== "string") return [];
    return [{
      label: s.label,
      starts: s.starts,
      ends: typeof s.ends === "string" ? s.ends : "",
      capacity: Number(s.capacity) || 0,
      left: Number(s.left) || 0,
      open: s.open === true,
      ...(s.reason === "full" || s.reason === "closed" ? { reason: s.reason } : {}),
      ...(s.open === true && nextFrom(s.next) ? { next: nextFrom(s.next)! } : {}),
    }];
  });

/**
 * A doctor's online sessions on one day (the owner, 17 Dec 2026), from the Partner
 * doctor-directory through BloodLyn's own: each block of the doctor's hours, with how many
 * tokens are left. create-order checks the session again, and the Partner side gives out
 * the token, so a session that fills up in between is refused there.
 */
export function useDoctorSessions(doctorId: string | undefined, date: string | null) {
  return useQuery<{ sessions: DoctorSession[] }>({
    queryKey: ["doctor-sessions", doctorId, date],
    enabled: !!doctorId && !!date,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke(
        `doctor-directory?sessions_for=${encodeURIComponent(doctorId!)}&date=${date}&_ts=${Date.now()}`,
        { method: "GET" },
      );
      if (error) throw error;
      return { sessions: sessionsFrom((directoryAnswer(data) as { sessions?: unknown } | null)?.sessions) };
    },
    // Other patients book while this screen is open.
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}
