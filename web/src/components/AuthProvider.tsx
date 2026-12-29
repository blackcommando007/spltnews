"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  AUTH_CHANGE_EVENT,
  type AuthSession,
  type AuthUser,
  fetchUserProfile,
  getValidSession,
  isSupabaseAuthConfigured,
  signOutUser,
  type UserProfile,
} from "@/lib/auth";

interface AuthContextValue {
  session: AuthSession | null;
  user: AuthUser | null;
  profile: UserProfile | null;
  isAdmin: boolean;
  loading: boolean;
  isConfigured: boolean;
  refreshAuth: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  user: null,
  profile: null,
  isAdmin: false,
  loading: true,
  isConfigured: false,
  refreshAuth: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const isConfigured = useMemo(() => isSupabaseAuthConfigured(), []);

  const syncSession = useCallback(async () => {
    const active = await getValidSession();
    if (!active) {
      setSession(null);
      setProfile(null);
      setLoading(false);
      return;
    }
    setSession(active);
    const prof = await fetchUserProfile(active);
    setProfile(prof);
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      const active = await getValidSession();
      if (cancelled) return;
      if (!active) {
        setSession(null);
        setProfile(null);
        setLoading(false);
        return;
      }
      setSession(active);
      const prof = await fetchUserProfile(active);
      if (cancelled) return;
      setProfile(prof);
      setLoading(false);
    }

    void init();

    const handleSync = () => {
      void syncSession();
    };

    window.addEventListener(AUTH_CHANGE_EVENT, handleSync);
    window.addEventListener("storage", handleSync);
    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_CHANGE_EVENT, handleSync);
      window.removeEventListener("storage", handleSync);
    };
  }, [syncSession]);

  const handleSignOut = useCallback(async () => {
    await signOutUser();
    setSession(null);
    setProfile(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      isAdmin: profile?.role === "admin",
      loading,
      isConfigured,
      refreshAuth: syncSession,
      signOut: handleSignOut,
    }),
    [session, profile, loading, isConfigured, syncSession, handleSignOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
