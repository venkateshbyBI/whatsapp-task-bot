import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { api, ApiError, Me, sb, setRemember, setUnauthorizedHandler } from "./api";

interface AuthState {
  session: Session | null;
  me: Me | null;
  loading: boolean;
  error: string | null;
  signIn: (email: string, password: string, remember?: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    try {
      setMe(await api<Me>("/me"));
      setError(null);
    } catch (e) {
      setMe(null);
      setError(e instanceof ApiError ? e.message : "Could not load your profile.");
      if (e instanceof ApiError && (e.status === 403 || e.status === 401)) {
        await sb().auth.signOut();
        setSession(null);
      }
    }
  }, []);

  useEffect(() => {
    const client = sb();
    setUnauthorizedHandler(() => { void client.auth.signOut(); });
    client.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      if (data.session) await loadMe();
      setLoading(false);
    });
    const { data: sub } = client.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === "SIGNED_OUT") setMe(null);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadMe]);

  const signIn = async (email: string, password: string, remember = true) => {
    setError(null);
    setRemember(remember);
    const { data, error: err } = await sb().auth.signInWithPassword({ email: email.trim(), password });
    if (err) throw new Error(err.message === "Invalid login credentials" ? "Wrong email or password." : err.message);
    setSession(data.session);
    await loadMe();
  };

  const signOut = async () => {
    await sb().auth.signOut();
    setSession(null);
    setMe(null);
  };

  return (
    <Ctx.Provider value={{ session, me, loading, error, signIn, signOut, refreshMe: loadMe }}>
      {children}
    </Ctx.Provider>
  );
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}

export function useMe(): Me {
  const { me } = useAuth();
  if (!me) throw new Error("not logged in");
  return me;
}
