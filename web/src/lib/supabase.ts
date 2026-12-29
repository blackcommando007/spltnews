/**
 * Lean Supabase read projections & ISR fetchers for SPLTNEWS.
 *
 * Bandwidth & Storage Guardrails:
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
  normalizeSupabaseAnonKey,
  normalizeSupabaseUrl,
} from "@/lib/auth";
import {
  type Briefing,
  type BriefingBody,
  type BriefingCitations,
  cleanEditorialText,
  type ClusterGroup,
  type ClusterPuzzle,
  type ClusterTier,
  type FacetBreakdown,
  type FacetClaim,
  type FacetItem,
  formatPublishedDate,
  getBriefingById,
  getBriefings,
  getClusterPuzzles,
  getFacetBreakdown,
  getTwtwEditions,
  sanitizeBriefingForDisplay,
  sanitizeFacetBreakdownForDisplay,
  type TwtwEdition,
  type TwtwQuestion,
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
] as const;

export const CLUSTER_GAME_COLUMNS = [
  "id",
  "slug",
  "title",
  "groups",
  "publish_at",
] as const;

export const TWTW_GAME_COLUMNS = [
  "id",
  "slug",
  "title",
  "week_label",
  "questions",
  "publish_at",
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
  return Boolean(getSupabaseConfig());
}

function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const anonKey = normalizeSupabaseAnonKey(
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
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

function isMockStory(storyId: string, isMockFlag?: boolean): boolean {
  return (
    Boolean(isMockFlag) ||
    storyId.startsWith("mock_") ||
    storyId.startsWith("dryrun_")
  );
}

function sortByPublishedDesc(items: Briefing[]): Briefing[] {
  return [...items].sort((a, b) => {
    const aTime = Date.parse(a.published_at) || 0;
    const bTime = Date.parse(b.published_at) || 0;
    return bTime - aTime;
  });
}

function mapArticleRowToBriefing(row: ArticleRow): Briefing {
  const mockRow = isMockStory(row.story_id);
  const seedMatch = mockRow ? getBriefingById(row.story_id) : undefined;
  return sanitizeBriefingForDisplay({
    story_id: row.story_id,
    headline: row.headline,
    dek: row.dek ?? "",
    domains: row.domains ?? [],
    regions: row.regions ?? [],
    tags: row.tags ?? [],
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
    sources: seedMatch?.sources,
    uncertainties: row.uncertainties ?? [],
    source_outlets: row.source_outlets ?? [],
    significance_score: row.significance_score ?? 7,
    published_at: row.published_at ?? row.created_at ?? new Date().toISOString(),
    is_mock: mockRow,
  });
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

  return sanitizeFacetBreakdownForDisplay({
    story_id: storyId,
    question:
      seedMatch?.question ??
      `Who gains, who bears the risk, and how do key stakeholders weigh "${cleanEditorialText(
        headline
      )}"?`,
    facets,
    points_of_agreement: first?.points_of_agreement ?? [],
    points_of_disagreement: first?.points_of_disagreement ?? [],
    is_mock: false,
  });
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
  // Strictly query non-mock live articles first so mock rows never crowd out or mix with real stories.
  const liveRows = await supabaseGet<ArticleRow[]>(
    `articles?select=${selectCols}&story_id=not.like.mock_*&story_id=not.like.dryrun_*&order=published_at.desc.nullslast,created_at.desc&limit=24`
  );

  const realBriefings = (liveRows ?? [])
    .map(mapArticleRowToBriefing)
    .filter((b) => !isMockStory(b.story_id, b.is_mock));

  // Explicit single-column check for existing Facet breakdowns (no select('*')).
  const facetLinks = await supabaseGet<{ story_id: string }[]>(
    "facets?select=story_id&limit=100"
  );
  const facetStoryIds = new Set<string>(
    (facetLinks ?? []).map((r) => r.story_id).filter(Boolean)
  );

  if (realBriefings.length > 0) {
    const realIds = new Set(realBriefings.map((b) => b.story_id));
    const filteredFacetIds = new Set(
      Array.from(facetStoryIds).filter((id) => realIds.has(id))
    );
    return {
      briefings: sortByPublishedDesc(realBriefings),
      facetStoryIds: filteredFacetIds,
      isLive: true,
    };
  }

  // Day-0 fallback only when zero real articles exist in Supabase yet.
  const fallbackRows = await supabaseGet<ArticleRow[]>(
    `articles?select=${selectCols}&order=published_at.desc.nullslast,created_at.desc&limit=12`
  );
  if (!fallbackRows || fallbackRows.length === 0) {
    return seedFallback();
  }

  return {
    briefings: sortByPublishedDesc(fallbackRows.map(mapArticleRowToBriefing)),
    facetStoryIds,
    isLive: false,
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
  const liveStoryIds = (liveIds ?? []).map((r) => r.story_id);
  const nonMockLive = liveStoryIds.filter((id) => !isMockStory(id));

  // Once real live articles exist in Supabase, prebuild strictly real story routes.
  if (nonMockLive.length > 0) {
    return Array.from(new Set(nonMockLive)).map((story_id) => ({ story_id }));
  }

  const merged = new Set<string>([...liveStoryIds, ...seedIds]);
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

interface ClusterGameGroupRow {
  tier?: string;
  category?: string;
  items?: string[];
  explanation?: string;
  link_url?: string;
  context_href?: string;
  context_label?: string;
}

interface ClusterGameRow {
  id: string;
  slug: string;
  title: string;
  groups: ClusterGameGroupRow[];
  publish_at: string;
}

interface TwtwQuestionRow {
  id?: string;
  question?: string;
  prompt?: string;
  domain?: string;
  region?: string;
  options?: string[];
  correct_index?: number;
  explanation?: string;
  link_url?: string;
  related_href?: string;
  related_label?: string;
}

interface TwtwGameRow {
  id: string;
  slug: string;
  title: string;
  week_label: string | null;
  questions: TwtwQuestionRow[];
  publish_at: string;
}

function normalizeTier(raw: string | undefined, idx: number): ClusterTier {
  if (
    raw === "Tier 1" ||
    raw === "Tier 2" ||
    raw === "Tier 3" ||
    raw === "Tier 4"
  ) {
    return raw;
  }
  const tiers: ClusterTier[] = ["Tier 1", "Tier 2", "Tier 3", "Tier 4"];
  return tiers[idx % 4];
}

function interleaveGroupTiles(groups: ClusterGroup[]): string[] {
  const tiles: string[] = [];
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < groups.length; row += 1) {
      const item = groups[row]?.items?.[col];
      if (item) tiles.push(item);
    }
  }
  return tiles;
}

export async function fetchClusterPuzzles(): Promise<ClusterPuzzle[]> {
  const fallback = getClusterPuzzles();
  if (!hasSupabaseEnv()) return fallback;

  const cols = encodeURIComponent(CLUSTER_GAME_COLUMNS.join(","));
  const rows = await supabaseGet<ClusterGameRow[]>(
    `cluster_games?select=${cols}&order=publish_at.desc&limit=12`
  );
  if (!rows || rows.length === 0) return fallback;

  const mapped: ClusterPuzzle[] = rows
    .filter((r) => Array.isArray(r.groups) && r.groups.length === 4)
    .map((r) => {
      const groups: ClusterGroup[] = r.groups.map((g, idx) => {
        const href = g.link_url || g.context_href;
        return {
          tier: normalizeTier(g.tier, idx),
          category: g.category ?? `Cluster ${idx + 1}`,
          items: Array.isArray(g.items) ? g.items.slice(0, 4) : [],
          explanation: g.explanation ?? "",
          context_href: href,
          context_label:
            g.context_label || (href ? "Read related briefing" : undefined),
        };
      });
      return {
        id: r.id,
        puzzle_id: r.slug,
        date: formatPublishedDate(r.publish_at) || r.publish_at.slice(0, 10),
        publish_at: r.publish_at,
        title: r.title,
        groups,
        tiles: interleaveGroupTiles(groups),
        is_mock: false,
      };
    })
    .filter((p) => p.tiles.length === 16);

  return mapped.length > 0 ? mapped : fallback;
}

export async function fetchTwtwEditions(): Promise<TwtwEdition[]> {
  const fallback = getTwtwEditions();
  if (!hasSupabaseEnv()) return fallback;

  const cols = encodeURIComponent(TWTW_GAME_COLUMNS.join(","));
  const rows = await supabaseGet<TwtwGameRow[]>(
    `twtw_games?select=${cols}&order=publish_at.desc&limit=12`
  );
  if (!rows || rows.length === 0) return fallback;

  const mapped: TwtwEdition[] = rows
    .filter((r) => Array.isArray(r.questions) && r.questions.length > 0)
    .map((r) => {
      const formattedDate =
        formatPublishedDate(r.publish_at) || r.publish_at.slice(0, 10);
      const questions: TwtwQuestion[] = r.questions.map((q, idx) => {
        const href = q.link_url || q.related_href || "/";
        return {
          id: q.id ?? `${r.slug}_q${idx + 1}`,
          domain: q.domain ?? "Briefing",
          region: q.region ?? "Global",
          prompt: cleanEditorialText(
            q.question || q.prompt || `Question ${idx + 1}`
          ),
          options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
          correct_index:
            typeof q.correct_index === "number" ? q.correct_index : 0,
          explanation: cleanEditorialText(q.explanation ?? ""),
          related_href: href,
          related_label:
            q.related_label ||
            (href === "/" ? "Browse latest briefings" : "Read related briefing"),
        };
      });

      return {
        id: r.id,
        edition_id: r.slug,
        week_label: r.week_label?.trim() || formattedDate,
        date: formattedDate,
        publish_at: r.publish_at,
        title: r.title,
        questions,
        is_mock: false,
      };
    });

  return mapped.length > 0 ? mapped : fallback;
}
