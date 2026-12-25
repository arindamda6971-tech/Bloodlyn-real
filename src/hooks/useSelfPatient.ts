import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export interface PatientDetails {
  name: string;
  age: string;
  gender: string;
  phone: string;
}

/**
 * The signed-in patient's own details from their profile, for booking for themself. Null
 * only until the profile is read; a profile that couldn't be read, or a detail it doesn't
 * have, comes back empty (the name as "Me"), so the booking can ask for it. `unread` marks
 * a profile that couldn't be read: nothing typed may be saved over it.
 */
export function useSelfPatient(): (PatientDetails & { unread?: boolean }) | null {
  const { user } = useAuth();
  const [self, setSelf] = useState<(PatientDetails & { unread?: boolean }) | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.from("profiles").select("full_name, phone, gender, date_of_birth").eq("id", user.id).maybeSingle();
      if (cancelled) return;
      if (!data) {
        setSelf({ name: "Me", age: "", gender: "", phone: "", unread: !!error });
        return;
      }
      const dob = data.date_of_birth ? new Date(data.date_of_birth) : null;
      const age = dob ? Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 3600 * 1000)) : null;
      setSelf({
        name: data.full_name || "Me",
        age: age && age > 0 ? String(age) : "",
        gender: data.gender ? data.gender.charAt(0).toUpperCase() + data.gender.slice(1) : "",
        phone: (data.phone || "").replace(/\D/g, "").slice(-10),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  return self;
}
