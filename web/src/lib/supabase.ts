/**
 * Lean Supabase read projections & ISR fetchers for SPLTNEWS (Project Prism).
 *
 * Bandwidth & Storage Guardrails (500+ MAU on $0):
 * - NEVER use `select('*')`. Always specify explicit, minimal column lists
 *   (`ARTICLE_FEED_COLUMNS`, `FACET_DETAIL_COLUMNS`).
 * - Pair server fetches with `next: { revalidate: 21600 }` (6h ISR) and
 *   `Cache-Control: s-maxage=21600, stale-while-revalidate=86400` so traffic
 *   hits Vercel's 100 GB Fast Data Transfer CDN instead of the 10 GB Fast
 *   Origin Transfer cap.
 * - Supports both modern `sb_publishable_*` keys and legacy 3-part JWT anon keys.
 * - Gracefully falls back to `data/seed_mock_data.json` when
 *   `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` are absent
 *   or when Supabase returns zero rows.
 */

import {
  type Briefing,
  type BriefingBody,
  type BriefingCitations,
  type FacetBreakdown,
  type FacetClaim,
  type FacetItem,
  getBriefingById,
  getBriefings,
  getFacetBreakdown,
} from "@/lib/seed";

export const ISR_REVALIDATE_SECONDS = 21600;

export const ARTICLE_FEED_COLUMNS = [
  "story_id",
  "headline",
  "dek",
  "domains",
  "regions",
  "tags",
  "body",
  "include_gen_z_implications",
  "gen_z_implications",
  "gen_z_mechanism",
  "word_count_total",
  "citations",
  "uncertainties",
  "source_outlets",
  "significance_score",
  "balance_status",
  "published_at",
  "created_at",
] as const;

export const FACET_DETAIL_COLUMNS = [
  "story_id",
  "facet_id",
  "stakeholder",
  "interest",
  "stance_summary",
  "claims",
  "strongest_counterpoint",
  "source_outlets",
  "points_of_agreement",
  "points_of_disagreement",
  "coverage_gaps",
] as const;

interface ArticleRow {
  story_id: string;
  headline: string;
  dek: string | null;
  domains: string[];
  regions: string[];
  tags: string[];
  body: BriefingBody;
  include_gen_z_implications: boolean;
  gen_z_implications: string | null;
  gen_z_mechanism: string | null;
  word_count_total: number;
  citations: BriefingCitations;
  uncertainties: string[];
  source_outlets: string[];
  significance_score: number | null;
  balance_status: string | null;
  published_at: string | null;
  created_at: string;
}

interface FacetRow {
  story_id: string;
  facet_id: string;
  stakeholder: string;
  interest: string;
  stance_summary: string;
  claims: FacetClaim[];
  strongest_counterpoint: {
    counterpoint_text: string;
    citations: string[];
  } | null;
  source_outlets: string[];
  points_of_agreement: { text: string; citations: string[] }[] | null;
  points_of_disagreement: { text: string; citations: string[] }[] | null;
  coverage_gaps: string[] | null;
}

export function buildFeedSelectQuery(): string {
  return ARTICLE_FEED_COLUMNS.join(",");
}

export function buildFacetSelectQuery(): string {
  return FACET_DETAIL_COLUMNS.join(",");
}

export function hasSupabaseEnv(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;
  return { url: url.replace(/\/+$/, ""), anonKey };
}

function buildRestHeaders(anonKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: anonKey,
    Accept: "application/json",
  };
  // Opaque `sb_publishable_*` keys are exchanged by Supabase's API gateway via
  // `apikey`; legacy 3-part JWT keys also expect `Authorization: Bearer <jwt>`.
  if (anonKey.split(".").length === 3 && !anonKey.startsWith("sb_")) {
    headers.Authorization = `Bearer ${anonKey}`;
  }
  return headers;
}

async function supabaseGet<T>(pathAndQuery: string): Promise<T | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;

  try {
    const res = await fetch(`${cfg.url}/rest/v1/${pathAndQuery}`, {
      headers: buildRestHeaders(cfg.anonKey),
      next: { revalidate: ISR_REVALIDATE_SECONDS },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function mapArticleRowToBriefing(row: ArticleRow): Briefing {
  return {
    story_id: row.story_id,
    headline: row.headline,
    dek: row.dek ?? "",
    domains: row.domains ?? [],
    regions: row.regions ?? [],
    body: row.body ?? {
      what_happened: "",
      why_it_matters: "",
      what_happens_next: "",
    },
    include_gen_z_implications: Boolean(row.include_gen_z_implications),
    gen_z_implications: row.include_gen_z_implications
      ? row.gen_z_implications
      : null,
    gen_z_mechanism: row.include_gen_z_implications ? row.gen_z_mechanism : null,
    word_count_total: row.word_count_total ?? 0,
    citations: row.citations ?? {
      what_happened: [],
      why_it_matters: [],
      what_happens_next: [],
      gen_z_implications: [],
    },
    uncertainties: row.uncertainties ?? [],
    source_outlets: row.source_outlets ?? [],
    significance_score: row.significance_score ?? 7,
    published_at: row.published_at ?? row.created_at ?? new Date().toISOString(),
    is_mock: false,
  };
}

function mapFacetRowsToBreakdown(
  storyId: string,
  headline: string,
  rows: FacetRow[]
): FacetBreakdown {
  const facets: FacetItem[] = rows.map((r) => ({
    facet_id: r.facet_id,
    stakeholder: r.stakeholder,
    interest: r.interest,
    stance_summary: r.stance_summary,
    claims: r.claims ?? [],
    strongest_counterpoint: r.strongest_counterpoint ?? null,
    source_outlets: r.source_outlets ?? [],
  }));

  const first = rows[0];
  const seedMatch = getFacetBreakdown(storyId);

  return {
    story_id: storyId,
    question:
      seedMatch?.question ??
      `Who gains, who bears the risk, and how do stakeholders weigh "${headline}"?`,
    facets,
    points_of_agreement: first?.points_of_agreement ?? [],
    points_of_disagreement: first?.points_of_disagreement ?? [],
    coverage_gaps: first?.coverage_gaps ?? [],
    source_chunks: seedMatch?.source_chunks ?? [],
    is_mock: false,
  };
}

export interface FeedDataResult {
  briefings: Briefing[];
  facetStoryIds: Set<string>;
  isLive: boolean;
}

export async function fetchFeedData(): Promise<FeedDataResult> {
  const seedFallback = (): FeedDataResult => {
    const briefings = getBriefings();
    const facetIds = new Set<string>(
      briefings
        .filter((b) => Boolean(getFacetBreakdown(b.story_id)))
        .map((b) => b.story_id)
    );
    return { briefings, facetStoryIds: facetIds, isLive: false };
  };

  if (!hasSupabaseEnv()) {
    return seedFallback();
  }

  const selectCols = encodeURIComponent(buildFeedSelectQuery());
  const rows = await supabaseGet<ArticleRow[]>(
    `articles?select=${selectCols}&order=published_at.desc.nullslast,created_at.desc&limit=24`
  );

  if (!rows || rows.length === 0) {
    return seedFallback();
  }

  // Explicit single-column check for existing Facet breakdowns (no select('*')).
  const facetLinks = await supabaseGet<{ story_id: string }[]>(
    "facets?select=story_id&limit=100"
  );
  const facetStoryIds = new Set<string>(
    (facetLinks ?? []).map((r) => r.story_id).filter(Boolean)
  );

  return {
    briefings: rows.map(mapArticleRowToBriefing),
    facetStoryIds,
    isLive: true,
  };
}

export async function fetchStaticStoryIds(): Promise<{ story_id: string }[]> {
  const seedIds = getBriefings().map((s) => s.story_id);
  if (!hasSupabaseEnv()) {
    return seedIds.map((story_id) => ({ story_id }));
  }

  // Explicit single-column story_id projection for static params generation.
  const liveIds = await supabaseGet<{ story_id: string }[]>(
    "articles?select=story_id&order=published_at.desc.nullslast,created_at.desc&limit=24"
  );
  const merged = new Set<string>([
    ...seedIds,
    ...(liveIds ?? []).map((r) => r.story_id),
  ]);
  return Array.from(merged).map((story_id) => ({ story_id }));
}

export async function fetchStoryWithFacets(storyId: string): Promise<{
  briefing: Briefing | undefined;
  breakdown: FacetBreakdown | undefined;
  isLive: boolean;
}> {
  if (hasSupabaseEnv()) {
    const encodedId = encodeURIComponent(storyId);
    const articleSelect = encodeURIComponent(buildFeedSelectQuery());
    const facetSelect = encodeURIComponent(buildFacetSelectQuery());

    const [articleRows, facetRows] = await Promise.all([
      supabaseGet<ArticleRow[]>(
        `articles?select=${articleSelect}&story_id=eq.${encodedId}&limit=1`
      ),
      supabaseGet<FacetRow[]>(
        `facets?select=${facetSelect}&story_id=eq.${encodedId}&order=facet_id.asc&limit=10`
      ),
    ]);

    if (articleRows && articleRows.length > 0) {
      const briefing = mapArticleRowToBriefing(articleRows[0]);
      const breakdown =
        facetRows && facetRows.length > 0
          ? mapFacetRowsToBreakdown(storyId, briefing.headline, facetRows)
          : undefined;
      return { briefing, breakdown, isLive: true };
    }
  }

  return {
    briefing: getBriefingById(storyId),
    breakdown: getFacetBreakdown(storyId),
    isLive: false,
  };
}
