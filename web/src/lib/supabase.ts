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
 * - Gracefully fall back to `data/seed_mock_data.json` when
 *   `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` are absent
 *   or when Supabase has zero rows on Day 0.
 */

import {
  type Briefing,
  type BriefingCitations,
  type FacetBreakdown,
  type FacetItem,
  getBriefingById,
  getBriefings,
  getFacetBreakdown,
} from "@/lib/seed";

export const ISR_REVALIDATE_SECONDS = 21600;

export const ARTICLE_FEED_COLUMNS = [
  "id",
  "url_hash",
  "title",
  "source_name",
  "region",
  "domain",
  "bias_prior",
  "summary",
  "genz_implications",
  "word_count",
  "significance_score",
  "stance_entropy",
  "tags",
  "citations",
  "published_at",
] as const;

export const FACET_DETAIL_COLUMNS = [
  "id",
  "article_id",
  "title",
  "body",
  "stakeholders",
  "stance_entropy",
  "mean_bias",
  "tags",
  "created_at",
] as const;

interface ArticleRow {
  id: string;
  url_hash: string;
  title: string;
  source_name: string;
  region: string;
  domain: string;
  bias_prior: number | null;
  summary: string | null;
  genz_implications: string | null;
  word_count: number | null;
  significance_score: number | null;
  stance_entropy: number | null;
  tags: string[] | null;
  citations: BriefingCitations | null;
  published_at: string | null;
}

interface FacetRow {
  id: string;
  article_id: string | null;
  title: string;
  body: string;
  stakeholders: FacetItem[] | null;
  stance_entropy: number | null;
  mean_bias: number | null;
  tags: string[] | null;
  created_at: string;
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

async function supabaseGet<T>(pathAndQuery: string): Promise<T | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;

  try {
    const res = await fetch(`${cfg.url}/rest/v1/${pathAndQuery}`, {
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
        Accept: "application/json",
      },
      next: { revalidate: ISR_REVALIDATE_SECONDS },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function splitSummaryParagraphs(summary: string | null): {
  what_happened: string;
  why_it_matters: string;
  what_happens_next: string;
} {
  const parts = (summary ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  return {
    what_happened: parts[0] ?? "Summary pending verification.",
    why_it_matters: parts[1] ?? parts[0] ?? "",
    what_happens_next: parts[2] ?? "Monitoring follow-up reporting across regions.",
  };
}

function firstSentence(text: string): string {
  const match = text.match(/^[^.!?]+[.!?]/);
  return match ? match[0].trim() : text.slice(0, 140);
}

function mapArticleRowToBriefing(row: ArticleRow): Briefing {
  const body = splitSummaryParagraphs(row.summary);
  const outlets = row.source_name
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const includeGenZ = Boolean(row.genz_implications && row.genz_implications.trim());

  return {
    story_id: row.id,
    headline: row.title,
    dek: firstSentence(body.why_it_matters || body.what_happened),
    domains: [row.domain],
    regions: [row.region],
    body,
    include_gen_z_implications: includeGenZ,
    gen_z_implications: includeGenZ ? row.genz_implications : null,
    gen_z_mechanism: null,
    word_count_total: row.word_count ?? 0,
    citations: row.citations ?? {
      what_happened: [],
      why_it_matters: [],
      what_happens_next: [],
      gen_z_implications: [],
    },
    uncertainties: [],
    source_outlets: outlets.length > 0 ? outlets : ["SPLTNEWS Cluster"],
    significance_score: row.significance_score ?? 7,
    published_at: row.published_at ?? new Date().toISOString(),
    is_mock: false,
  };
}

function mapFacetRowToBreakdown(
  storyId: string,
  row: FacetRow
): FacetBreakdown {
  let parsedBody: Partial<FacetBreakdown> = {};
  try {
    parsedBody = JSON.parse(row.body) as Partial<FacetBreakdown>;
  } catch {
    parsedBody = {};
  }

  return {
    story_id: storyId,
    question:
      parsedBody.question ??
      `How do stakeholders weigh the trade-offs around "${row.title}"?`,
    facets: row.stakeholders ?? parsedBody.facets ?? [],
    points_of_agreement: parsedBody.points_of_agreement ?? [],
    points_of_disagreement: parsedBody.points_of_disagreement ?? [],
    coverage_gaps: parsedBody.coverage_gaps ?? [],
    source_chunks: parsedBody.source_chunks ?? [],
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
    `articles?select=${selectCols}&order=published_at.desc.nullslast&limit=24`
  );

  if (!rows || rows.length === 0) {
    return seedFallback();
  }

  // Explicit single-column check for existing Facet breakdowns (no select('*')).
  const facetLinks = await supabaseGet<{ article_id: string | null }[]>(
    "facets?select=article_id&limit=100"
  );
  const facetStoryIds = new Set<string>(
    (facetLinks ?? [])
      .map((r) => r.article_id)
      .filter((id): id is string => Boolean(id))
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

  // Explicit single-column ID projection for static params generation.
  const liveIds = await supabaseGet<{ id: string }[]>(
    "articles?select=id&order=published_at.desc.nullslast&limit=24"
  );
  const merged = new Set<string>([
    ...seedIds,
    ...(liveIds ?? []).map((r) => r.id),
  ]);
  return Array.from(merged).map((story_id) => ({ story_id }));
}

export async function fetchStoryWithFacets(storyId: string): Promise<{
  briefing: Briefing | undefined;
  breakdown: FacetBreakdown | undefined;
  isLive: boolean;
}> {
  const seedBriefing = getBriefingById(storyId);
  if (seedBriefing || !hasSupabaseEnv()) {
    return {
      briefing: seedBriefing,
      breakdown: getFacetBreakdown(storyId),
      isLive: false,
    };
  }

  const encodedId = encodeURIComponent(storyId);
  const articleSelect = encodeURIComponent(buildFeedSelectQuery());
  const facetSelect = encodeURIComponent(buildFacetSelectQuery());

  const [articleRows, facetRows] = await Promise.all([
    supabaseGet<ArticleRow[]>(
      `articles?select=${articleSelect}&id=eq.${encodedId}&limit=1`
    ),
    supabaseGet<FacetRow[]>(
      `facets?select=${facetSelect}&article_id=eq.${encodedId}&order=created_at.desc&limit=1`
    ),
  ]);

  if (!articleRows || articleRows.length === 0) {
    return { briefing: undefined, breakdown: undefined, isLive: false };
  }

  const briefing = mapArticleRowToBriefing(articleRows[0]);
  const breakdown =
    facetRows && facetRows.length > 0
      ? mapFacetRowToBreakdown(storyId, facetRows[0])
      : undefined;

  return { briefing, breakdown, isLive: true };
}
