/**
 * Browser Supabase Auth & Authenticated PostgREST helpers for SPLTNEWS.
 *
 * - Compatible with both modern `sb_publishable_*` keys and legacy JWT anon keys.
 * - Uses explicit column projections (never `select('*')`).
 * - Gracefully handles unconfigured local environments without crashing builds.
 */

const SESSION_STORAGE_KEY = "spltnews_auth_session_v1";
export const AUTH_CHANGE_EVENT = "spltnews-auth-change";

export type UserRole = "user" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
}

export interface UserProfile {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // Unix seconds
  user: AuthUser;
}

export type GameType = "clusters" | "twtw";

export interface CloudGameAttempt {
  id: string;
  game_id: string;
  game_type: GameType;
  score: number;
  max_score: number;
  mistakes: number;
  completed_at: string;
}

interface GoTrueUserPayload {
  id?: string;
  email?: string;
  user_metadata?: {
    display_name?: string;
    full_name?: string;
  };
}

interface GoTrueTokenPayload {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  user?: GoTrueUserPayload;
  id?: string;
  email?: string;
  error?: string;
  error_description?: string;
  msg?: string;
  message?: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string | undefined | null): value is string {
  return Boolean(value && UUID_REGEX.test(value));
}

export function getPublicSupabaseConfig(): {
  url: string;
  anonKey: string;
} | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;
  return { url: url.replace(/\/+$/, ""), anonKey };
}

export function isSupabaseAuthConfigured(): boolean {
  return Boolean(getPublicSupabaseConfig());
}

export function buildSupabaseHeaders(
  anonKey: string,
  accessToken?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: anonKey,
    Accept: "application/json",
    "Content-Type": "application/json",
  };

  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else if (anonKey.split(".").length === 3 && !anonKey.startsWith("sb_")) {
    headers.Authorization = `Bearer ${anonKey}`;
  }

  return headers;
}

function mapGoTrueUser(raw?: GoTrueUserPayload, fallbackEmail = ""): AuthUser {
  const email = raw?.email ?? fallbackEmail;
  const metaName =
    raw?.user_metadata?.display_name?.trim() ||
    raw?.user_metadata?.full_name?.trim();
  const fallbackName = email.includes("@") ? email.split("@")[0] : "Reader";
  return {
    id: raw?.id ?? "",
    email,
    displayName: metaName || fallbackName,
  };
}

function extractAuthError(payload: GoTrueTokenPayload, status: number): string {
  return (
    payload.msg ||
    payload.error_description ||
    payload.message ||
    payload.error ||
    `Authentication request failed (${status}).`
  );
}

function emitAuthChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
}

export function readStoredSession(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      typeof parsed.accessToken !== "string" ||
      typeof parsed.refreshToken !== "string" ||
      !parsed.user?.id
    ) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt:
        typeof parsed.expiresAt === "number"
          ? parsed.expiresAt
          : Math.floor(Date.now() / 1000) + 3600,
      user: {
        id: parsed.user.id,
        email: parsed.user.email ?? "",
        displayName: parsed.user.displayName ?? "Reader",
      },
    };
  } catch {
    return null;
  }
}

export function writeStoredSession(session: AuthSession | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!session) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore storage errors in restricted modes.
  }
  emitAuthChange();
}

function parseSessionFromTokenPayload(
  data: GoTrueTokenPayload,
  fallbackEmail = ""
): AuthSession | null {
  if (!data.access_token || !data.refresh_token) return null;
  const user = mapGoTrueUser(data.user, fallbackEmail);
  if (!user.id) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt =
    typeof data.expires_at === "number"
      ? data.expires_at
      : nowSec + (typeof data.expires_in === "number" ? data.expires_in : 3600);

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt,
    user,
  };
}

export async function consumeUrlHashSession(): Promise<AuthSession | null> {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (!hash || !hash.includes("access_token=")) return null;

  const cfg = getPublicSupabaseConfig();
  if (!cfg) return null;

  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  const expiresIn = Number(params.get("expires_in") || "3600");

  if (!accessToken || !refreshToken) return null;

  try {
    const res = await fetch(`${cfg.url}/auth/v1/user`, {
      headers: buildSupabaseHeaders(cfg.anonKey, accessToken),
    });
    if (!res.ok) return null;
    const rawUser = (await res.json()) as GoTrueUserPayload;
    const user = mapGoTrueUser(rawUser);
    if (!user.id) return null;

    const session: AuthSession = {
      accessToken,
      refreshToken,
      expiresAt: Math.floor(Date.now() / 1000) + expiresIn,
      user,
    };
    writeStoredSession(session);
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search
    );
    return session;
  } catch {
    return null;
  }
}

export async function refreshAuthSession(
  refreshToken: string
): Promise<AuthSession | null> {
  const cfg = getPublicSupabaseConfig();
  if (!cfg) return null;

  try {
    const res = await fetch(
      `${cfg.url}/auth/v1/token?grant_type=refresh_token`,
      {
        method: "POST",
        headers: buildSupabaseHeaders(cfg.anonKey),
        body: JSON.stringify({ refresh_token: refreshToken }),
      }
    );
    if (!res.ok) {
      if (res.status === 400 || res.status === 401) {
        writeStoredSession(null);
      }
      return null;
    }
    const data = (await res.json()) as GoTrueTokenPayload;
    const next = parseSessionFromTokenPayload(data);
    if (next) {
      writeStoredSession(next);
    }
    return next;
  } catch {
    return null;
  }
}

export async function getValidSession(): Promise<AuthSession | null> {
  const fromHash = await consumeUrlHashSession();
  if (fromHash) return fromHash;

  const stored = readStoredSession();
  if (!stored) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (stored.expiresAt - nowSec <= 60) {
    return refreshAuthSession(stored.refreshToken);
  }
  return stored;
}

export async function signUpWithEmail(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{
  session: AuthSession | null;
  confirmationRequired: boolean;
}> {
  const cfg = getPublicSupabaseConfig();
  if (!cfg) {
    throw new Error(
      "Account sign-up is not available until Supabase credentials are configured."
    );
  }

  const cleanEmail = params.email.trim();
  const cleanName =
    params.displayName?.trim() ||
    (cleanEmail.includes("@") ? cleanEmail.split("@")[0] : "Reader");

  const res = await fetch(`${cfg.url}/auth/v1/signup`, {
    method: "POST",
    headers: buildSupabaseHeaders(cfg.anonKey),
    body: JSON.stringify({
      email: cleanEmail,
      password: params.password,
      data: { display_name: cleanName },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as GoTrueTokenPayload;
  if (!res.ok) {
    throw new Error(extractAuthError(data, res.status));
  }

  const session = parseSessionFromTokenPayload(data, cleanEmail);
  if (session) {
    writeStoredSession(session);
    return { session, confirmationRequired: false };
  }

  return { session: null, confirmationRequired: true };
}

export async function signInWithEmail(params: {
  email: string;
  password: string;
}): Promise<AuthSession> {
  const cfg = getPublicSupabaseConfig();
  if (!cfg) {
    throw new Error(
      "Sign-in is not available until Supabase credentials are configured."
    );
  }

  const cleanEmail = params.email.trim();
  const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: buildSupabaseHeaders(cfg.anonKey),
    body: JSON.stringify({
      email: cleanEmail,
      password: params.password,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as GoTrueTokenPayload;
  if (!res.ok) {
    throw new Error(extractAuthError(data, res.status));
  }

  const session = parseSessionFromTokenPayload(data, cleanEmail);
  if (!session) {
    throw new Error("Unable to establish session from authentication response.");
  }

  writeStoredSession(session);
  return session;
}

export async function signOutUser(): Promise<void> {
  const cfg = getPublicSupabaseConfig();
  const stored = readStoredSession();
  writeStoredSession(null);

  if (!cfg || !stored) return;
  try {
    await fetch(`${cfg.url}/auth/v1/logout`, {
      method: "POST",
      headers: buildSupabaseHeaders(cfg.anonKey, stored.accessToken),
    });
  } catch {
    // Session already cleared locally.
  }
}

export async function fetchUserProfile(
  session: AuthSession
): Promise<UserProfile> {
  const fallback: UserProfile = {
    id: session.user.id,
    email: session.user.email,
    display_name: session.user.displayName,
    role: "user",
  };

  const cfg = getPublicSupabaseConfig();
  if (!cfg) return fallback;

  try {
    const encodedId = encodeURIComponent(session.user.id);
    const res = await fetch(
      `${cfg.url}/rest/v1/profiles?select=id,email,display_name,role&id=eq.${encodedId}&limit=1`,
      {
        headers: buildSupabaseHeaders(cfg.anonKey, session.accessToken),
      }
    );
    if (!res.ok) return fallback;

    const rows = (await res.json()) as Array<{
      id: string;
      email: string | null;
      display_name: string | null;
      role: string | null;
    }>;

    if (!rows || rows.length === 0) return fallback;
    const row = rows[0];
    return {
      id: row.id,
      email: row.email || session.user.email,
      display_name:
        row.display_name?.trim() ||
        session.user.displayName ||
        (session.user.email.split("@")[0] ?? "Reader"),
      role: row.role === "admin" ? "admin" : "user",
    };
  } catch {
    return fallback;
  }
}

const ATTEMPT_COLUMNS =
  "id,game_id,game_type,score,max_score,mistakes,completed_at";

export async function fetchUserGameAttempts(
  session: AuthSession,
  gameType: GameType
): Promise<CloudGameAttempt[]> {
  const cfg = getPublicSupabaseConfig();
  if (!cfg) return [];

  try {
    const encodedUid = encodeURIComponent(session.user.id);
    const encodedType = encodeURIComponent(gameType);
    const res = await fetch(
      `${cfg.url}/rest/v1/game_attempts?select=${encodeURIComponent(
        ATTEMPT_COLUMNS
      )}&user_id=eq.${encodedUid}&game_type=eq.${encodedType}&order=completed_at.asc&limit=100`,
      {
        headers: buildSupabaseHeaders(cfg.anonKey, session.accessToken),
      }
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as CloudGameAttempt[];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function recordUserGameAttempt(
  session: AuthSession,
  params: {
    gameType: GameType;
    gameId: string;
    score: number;
    maxScore: number;
    mistakes: number;
  }
): Promise<CloudGameAttempt | null> {
  const cfg = getPublicSupabaseConfig();
  if (!cfg || !isValidUuid(params.gameId)) return null;

  try {
    const res = await fetch(
      `${cfg.url}/rest/v1/game_attempts?select=${encodeURIComponent(
        ATTEMPT_COLUMNS
      )}`,
      {
        method: "POST",
        headers: {
          ...buildSupabaseHeaders(cfg.anonKey, session.accessToken),
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          user_id: session.user.id,
          game_type: params.gameType,
          game_id: params.gameId,
          score: params.score,
          max_score: params.maxScore,
          mistakes: params.mistakes,
        }),
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as CloudGameAttempt[];
    return rows?.[0] ?? null;
  } catch {
    return null;
  }
}
