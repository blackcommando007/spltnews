/**
 * Authenticated Admin CRUD & Scheduled Draft helpers for SPLTNEWS games.
 *
 * - All writes execute with the signed-in admin's `session.accessToken` so
 *   Supabase RLS (`role = 'admin'` in `public.profiles`) enforces authorization
 *   at the database layer.
 * - Uses explicit column projections (never `select('*')`).
 */

import {
  type AuthSession,
  buildSupabaseHeaders,
  getPublicSupabaseConfig,
} from "@/lib/auth";
import {
  type ClusterGroup,
  type ClusterPuzzle,
  type ClusterTier,
  formatPublishedDate,
  type TwtwEdition,
  type TwtwQuestion,
} from "@/lib/seed";

export interface ClusterGroupInput {
  tier: ClusterTier;
  category: string;
  items: [string, string, string, string];
  explanation: string;
  link_url?: string;
}

export interface AdminClusterGameRecord {
  id: string;
  slug: string;
  title: string;
  groups: ClusterGroupInput[];
  publish_at: string;
  created_by: string | null;
  created_at: string;
}

export interface TwtwQuestionInput {
  question: string;
  options: [string, string, string, string];
  correct_index: number;
  explanation: string;
  link_url?: string;
}

export interface AdminTwtwGameRecord {
  id: string;
  slug: string;
  title: string;
  week_label: string | null;
  questions: TwtwQuestionInput[];
  publish_at: string;
  created_by: string | null;
  created_at: string;
}

const ADMIN_CLUSTER_COLUMNS =
  "id,slug,title,groups,publish_at,created_by,created_at";
const ADMIN_TWTW_COLUMNS =
  "id,slug,title,week_label,questions,publish_at,created_by,created_at";

export function slugifyTitle(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

export function isScheduledFuture(publishAtIso: string | undefined): boolean {
  if (!publishAtIso) return false;
  const ts = Date.parse(publishAtIso);
  if (Number.isNaN(ts)) return false;
  return ts > Date.now();
}

export function toLocalDateTimeInputValue(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  const validDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const pad = (n: number) => String(n).padStart(2, "0");
  const yyyy = validDate.getFullYear();
  const mm = pad(validDate.getMonth() + 1);
  const dd = pad(validDate.getDate());
  const hh = pad(validDate.getHours());
  const min = pad(validDate.getMinutes());
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export function localDateTimeToIso(localValue: string): string {
  const parsed = new Date(localValue);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Please choose a valid publish date and time.");
  }
  return parsed.toISOString();
}

async function extractPostgrestError(
  res: Response,
  fallbackMessage: string
): Promise<string> {
  try {
    const body = (await res.json()) as {
      message?: string;
      details?: string;
      hint?: string;
    };
    if (body?.message) {
      if (body.message.includes("duplicate key") || body.message.includes("slug")) {
        return "That slug is already used by another game. Please edit the slug to make it unique.";
      }
      return body.details ? `${body.message} (${body.details})` : body.message;
    }
  } catch {
    // Fallback below
  }
  return `${fallbackMessage} (HTTP ${res.status}).`;
}

export async function fetchAdminClusterGames(
  session: AuthSession
): Promise<AdminClusterGameRecord[]> {
  const cfg = getPublicSupabaseConfig();
  if (!cfg) return [];

  const res = await fetch(
    `${cfg.url}/rest/v1/cluster_games?select=${encodeURIComponent(
      ADMIN_CLUSTER_COLUMNS
    )}&order=publish_at.desc&limit=30`,
    {
      headers: buildSupabaseHeaders(cfg.anonKey, session.accessToken),
    }
  );
  if (!res.ok) return [];
  const rows = (await res.json()) as AdminClusterGameRecord[];
  return Array.isArray(rows) ? rows : [];
}

export async function saveAdminClusterGame(
  session: AuthSession,
  params: {
    id?: string | null;
    title: string;
    slug: string;
    publishAtIso: string;
    groups: ClusterGroupInput[];
  }
): Promise<AdminClusterGameRecord> {
  const cfg = getPublicSupabaseConfig();
  if (!cfg) {
    throw new Error("Supabase environment keys are not configured.");
  }

  const payload: Record<string, unknown> = {
    title: params.title.trim(),
    slug: params.slug.trim(),
    publish_at: params.publishAtIso,
    groups: params.groups,
    created_by: session.user.id,
  };

  const isUpdate = Boolean(params.id);
  const endpoint = isUpdate
    ? `${cfg.url}/rest/v1/cluster_games?id=eq.${encodeURIComponent(
        params.id!
      )}&select=${encodeURIComponent(ADMIN_CLUSTER_COLUMNS)}`
    : `${cfg.url}/rest/v1/cluster_games?select=${encodeURIComponent(
        ADMIN_CLUSTER_COLUMNS
      )}`;

  const res = await fetch(endpoint, {
    method: isUpdate ? "PATCH" : "POST",
    headers: {
      ...buildSupabaseHeaders(cfg.anonKey, session.accessToken),
      Prefer: "return=representation",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(
      await extractPostgrestError(res, "Unable to save Briefing Clusters game")
    );
  }

  const rows = (await res.json()) as AdminClusterGameRecord[];
  if (!rows || rows.length === 0) {
    throw new Error(
      "Save did not return a record. Confirm your profile has admin permissions."
    );
  }
  return rows[0];
}

export async function fetchAdminTwtwGames(
  session: AuthSession
): Promise<AdminTwtwGameRecord[]> {
  const cfg = getPublicSupabaseConfig();
  if (!cfg) return [];

  const res = await fetch(
    `${cfg.url}/rest/v1/twtw_games?select=${encodeURIComponent(
      ADMIN_TWTW_COLUMNS
    )}&order=publish_at.desc&limit=30`,
    {
      headers: buildSupabaseHeaders(cfg.anonKey, session.accessToken),
    }
  );
  if (!res.ok) return [];
  const rows = (await res.json()) as AdminTwtwGameRecord[];
  return Array.isArray(rows) ? rows : [];
}

export async function saveAdminTwtwGame(
  session: AuthSession,
  params: {
    id?: string | null;
    title: string;
    slug: string;
    weekLabel: string;
    publishAtIso: string;
    questions: TwtwQuestionInput[];
  }
): Promise<AdminTwtwGameRecord> {
  const cfg = getPublicSupabaseConfig();
  if (!cfg) {
    throw new Error("Supabase environment keys are not configured.");
  }

  const payload: Record<string, unknown> = {
    title: params.title.trim(),
    slug: params.slug.trim(),
    week_label: params.weekLabel.trim(),
    publish_at: params.publishAtIso,
    questions: params.questions,
    created_by: session.user.id,
  };

  const isUpdate = Boolean(params.id);
  const endpoint = isUpdate
    ? `${cfg.url}/rest/v1/twtw_games?id=eq.${encodeURIComponent(
        params.id!
      )}&select=${encodeURIComponent(ADMIN_TWTW_COLUMNS)}`
    : `${cfg.url}/rest/v1/twtw_games?select=${encodeURIComponent(
        ADMIN_TWTW_COLUMNS
      )}`;

  const res = await fetch(endpoint, {
    method: isUpdate ? "PATCH" : "POST",
    headers: {
      ...buildSupabaseHeaders(cfg.anonKey, session.accessToken),
      Prefer: "return=representation",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(
      await extractPostgrestError(res, "Unable to save TWTW quiz edition")
    );
  }

  const rows = (await res.json()) as AdminTwtwGameRecord[];
  if (!rows || rows.length === 0) {
    throw new Error(
      "Save did not return a record. Confirm your profile has admin permissions."
    );
  }
  return rows[0];
}

export function mapAdminClusterRecordToPuzzle(
  record: AdminClusterGameRecord
): ClusterPuzzle {
  const tiers: ClusterTier[] = ["Tier 1", "Tier 2", "Tier 3", "Tier 4"];
  const groups: ClusterGroup[] = (record.groups ?? []).map((g, idx) => {
    const href = g.link_url?.trim() || undefined;
    const tier =
      g.tier === "Tier 1" ||
      g.tier === "Tier 2" ||
      g.tier === "Tier 3" ||
      g.tier === "Tier 4"
        ? g.tier
        : tiers[idx % 4];
    return {
      tier,
      category: g.category,
      items: Array.isArray(g.items) ? g.items.slice(0, 4) : [],
      explanation: g.explanation,
      context_href: href,
      context_label: href ? "Read related briefing" : undefined,
    };
  });

  const tiles: string[] = [];
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < groups.length; row += 1) {
      const item = groups[row]?.items?.[col];
      if (item) tiles.push(item);
    }
  }

  return {
    id: record.id,
    puzzle_id: record.slug,
    date:
      formatPublishedDate(record.publish_at) || record.publish_at.slice(0, 10),
    publish_at: record.publish_at,
    title: record.title,
    groups,
    tiles,
    is_mock: false,
  };
}

export function mapAdminTwtwRecordToEdition(
  record: AdminTwtwGameRecord
): TwtwEdition {
  const formattedDate =
    formatPublishedDate(record.publish_at) || record.publish_at.slice(0, 10);
  const questions: TwtwQuestion[] = (record.questions ?? []).map((q, idx) => {
    const href = q.link_url?.trim() || "/";
    return {
      id: `${record.slug}_q${idx + 1}`,
      domain: "Briefing",
      region: "Global",
      prompt: q.question,
      options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
      correct_index: typeof q.correct_index === "number" ? q.correct_index : 0,
      explanation: q.explanation,
      related_href: href,
      related_label:
        href === "/" ? "Browse latest briefings" : "Read related briefing",
    };
  });

  return {
    id: record.id,
    edition_id: record.slug,
    week_label: record.week_label?.trim() || formattedDate,
    date: formattedDate,
    publish_at: record.publish_at,
    title: record.title,
    questions,
    is_mock: false,
  };
}
