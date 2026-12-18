import { useState, useEffect, useRef, createContext, useContext, ReactNode } from "react";
import { User } from "@supabase/supabase-js";
import { QueryClientContext } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { forgetSignedInData, removeSavedSession, settleDataOwner } from "@/lib/signed-in-data";
import { forgetPushDevice } from "@/lib/push-device";

interface AuthContextType {
  user: User | null;
  loading: boolean;
  supabaseUserId: string | null;
  signInWithEmail: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUpWithEmail: (email: string, password: string, fullName?: string, phone?: string) => Promise<{ error: Error | null }>;
  signInWithPhone: (phone: string) => Promise<{ error: Error | null }>;
  verifyOtp: (phone: string, token: string) => Promise<{ error: Error | null }>;
  signInWithGoogle: () => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Supabase re-emits SIGNED_IN with a freshly parsed user every time the app
 * returns to the foreground, and TOKEN_REFRESHED about once an hour. Swapping
 * in that new-but-identical object made every effect keyed on `user` (cart,
 * pincode, subscription, realtime channels...) reload and re-subscribe each
 * time — a large share of database egress. Keep the current object unless the
 * user actually changed; profile edits bump `updated_at`, so they still apply.
 */
const keepIfUnchanged = (prev: User | null, next: User): User =>
  prev &&
  prev.id === next.id &&
  prev.updated_at === next.updated_at &&
  prev.email === next.email &&
  prev.phone === next.phone
    ? prev
    : next;

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [supabaseUserId, setSupabaseUserId] = useState<string | null>(null);
  // Read without useQueryClient so the provider still works where there's no query client (tests).
  const queryClient = useContext(QueryClientContext);
  const queryClientRef = useRef(queryClient);
  queryClientRef.current = queryClient;

  useEffect(() => {
    // Set up auth listener BEFORE checking session
    const { data: authListener } = supabase.auth.onAuthStateChange(async (event, session) => {
      // Before anyone new sees a screen: drop what the device kept for a different
      // person (signed out, session ran out, or another account signed in).
      settleDataOwner(session?.user?.id ?? null, queryClientRef.current);
      if (event === 'TOKEN_REFRESHED' && !session) {
        // Refresh token failed — clear stale session silently
        console.warn("Token refresh failed, clearing session");
        setUser(null);
        setSupabaseUserId(null);
        setLoading(false);
        return;
      }
      if (session?.user) {
        const next = session.user;
        setUser((prev) => keepIfUnchanged(prev, next));
        setSupabaseUserId(next.id);
      } else {
        setUser(null);
        setSupabaseUserId(null);
      }
      setLoading(false);
    });

    // Check for existing session
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (error) {
        console.warn("Session retrieval error:", error.message);
        // Clear stale tokens on refresh_token_not_found
        supabase.auth.signOut().catch(() => {});
      }
      if (session?.user) {
        const next = session.user;
        setUser((prev) => keepIfUnchanged(prev, next));
        setSupabaseUserId(next.id);
      }
      setLoading(false);
    });

    // Safety timeout to prevent infinite loading. Uses the state setter's
    // callback form so it never reads a stale `loading` from this closure.
    const timeout = setTimeout(() => {
      setLoading((prev) => {
        if (prev) console.warn("Auth loading timeout - forcing completion");
        return false;
      });
    }, 3000);

    return () => {
      authListener?.subscription.unsubscribe();
      clearTimeout(timeout);
    };
  }, []);

  const signInWithEmail = async (email: string, password: string) => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password
      });
      return { error };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const signUpWithEmail = async (email: string, password: string, fullName?: string, phone?: string) => {
    try {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: window.location.origin,
          data: {
            full_name: fullName,
            phone: phone
          }
        }
      });
      return { error };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const signInWithPhone = async (phone: string) => {
    try {
      const { error } = await supabase.auth.signInWithOtp({
        phone: phone,
      });
      return { error };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const verifyOtp = async (phone: string, token: string) => {
    try {
      const { error } = await supabase.auth.verifyOtp({
        phone: phone,
        token,
        type: 'sms'
      });
      return { error };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const signInWithGoogle = async () => {
    try {
      // Use a stable, https redirect target so Supabase can complete the OAuth round-trip.
      // Falling back to `/home` ensures the user lands inside the app shell post-auth.
      const redirectTo = `${window.location.origin}/home`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account',
          },
        }
      });
      return { error };
    } catch (error) {
      return { error: error as Error };
    }
  };

  /**
   * Signs out on this device even when the server can't be reached, and removes what the
   * device kept about this person (lib/signed-in-data). Never throws.
   */
  const signOut = async () => {
    // First, while still signed in: this phone stops getting this person's alerts.
    await forgetPushDevice();
    let signedOut = false;
    try {
      const { error } = await supabase.auth.signOut();
      signedOut = !error;
    } catch {
      // Offline: handled below.
    }
    if (!signedOut) {
      // Supabase keeps the session when it can't reach the server, so remove it here.
      removeSavedSession();
      setUser(null);
      setSupabaseUserId(null);
    }
    forgetSignedInData(queryClientRef.current);
    settleDataOwner(null, queryClientRef.current);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        supabaseUserId,
        signInWithEmail,
        signUpWithEmail,
        signInWithPhone,
        verifyOtp,
        signInWithGoogle,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    // Return safe defaults when AuthProvider is not present (helps tests and isolated components)
    return {
      user: null,
      loading: false,
      supabaseUserId: null,
      signInWithEmail: async () => ({ error: new Error('Auth provider not configured') }),
      signUpWithEmail: async () => ({ error: new Error('Auth provider not configured') }),
      signInWithPhone: async () => ({ error: new Error('Auth provider not configured') }),
      verifyOtp: async () => ({ error: new Error('Auth provider not configured') }),
      signInWithGoogle: async () => ({ error: new Error('Auth provider not configured') }),
      signOut: async () => {},
    } as AuthContextType;
  }
  return context;
};
