import rawSeed from "../../../data/seed_mock_data.json";

export interface BriefingBody {
  what_happened: string;
  why_it_matters: string;
  what_happens_next: string;
}

export interface BriefingCitations {
  what_happened: string[];
  why_it_matters: string[];
  what_happens_next: string[];
  gen_z_implications?: string[];
}

export interface Briefing {
  story_id: string;
  headline: string;
  dek: string;
  domains: string[];
  regions: string[];
  tags?: string[];
  image_url?: string | null;
  body: BriefingBody;
  include_gen_z_implications: boolean;
  gen_z_implications: string | null;
  gen_z_mechanism: string | null;
  word_count_total: number;
  citations: BriefingCitations;
  uncertainties: string[];
  source_outlets: string[];
  significance_score: number;
  published_at: string;
  is_mock?: boolean;
}

export interface FacetClaim {
  claim_id: string;
  claim_text: string;
  claim_type: "fact" | "causal" | "value" | "prediction" | string;
  citations: string[];
  confidence: "high" | "medium" | "low" | string;
}

export interface FacetItem {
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
}

export interface SourceChunk {
  chunk_id: string;
  outlet: string;
  text: string;
}

export interface FacetBreakdown {
  story_id: string;
  question: string;
  facets: FacetItem[];
  points_of_agreement: { text: string; citations: string[] }[];
  points_of_disagreement: { text: string; citations: string[] }[];
  coverage_gaps: string[];
  source_chunks: SourceChunk[];
  is_mock?: boolean;
}

export type ClusterTier = "Tier 1" | "Tier 2" | "Tier 3" | "Tier 4";

export interface ClusterGroup {
  category: string;
  tier: ClusterTier;
  explanation: string;
  context_label?: string;
  context_href?: string;
  items: string[];
}

export interface ClusterPuzzle {
  id?: string;
  puzzle_id: string;
  date: string;
  publish_at?: string;
  title: string;
  tiles: string[];
  groups: ClusterGroup[];
  is_mock?: boolean;
}

export interface TwtwQuestion {
  id: string;
  domain: string;
  region: string;
  prompt: string;
  options: string[];
  correct_index: number;
  explanation: string;
  related_label: string;
  related_href: string;
}

export interface TwtwEdition {
  id?: string;
  edition_id: string;
  week_label: string;
  date: string;
  publish_at?: string;
  title: string;
  questions: TwtwQuestion[];
  is_mock?: boolean;
}

interface SeedData {
  briefings: Briefing[];
  facet_breakdown: FacetBreakdown;
  briefing_clusters_puzzles: ClusterPuzzle[];
  twtw_editions: TwtwEdition[];
}

const seed = rawSeed as SeedData;

export const OUTLET_URLS: Record<string, string> = {
  CNA: "https://www.channelnewsasia.com",
  Axios: "https://www.axios.com",
  "The Guardian": "https://www.theguardian.com/world",
  CNBC: "https://www.cnbc.com",
  "POLITICO Europe": "https://www.politico.eu",
  "The Business Times (Singapore)": "https://www.businesstimes.com.sg",
  "South China Morning Post": "https://www.scmp.com",
  "BBC News": "https://www.bbc.com/news/world",
  "Sky News": "https://news.sky.com/world",
  NDTV: "https://www.ndtv.com",
  "Deutsche Welle": "https://www.dw.com/en",
};

export function getOutletUrl(outlet: string): string {
  return OUTLET_URLS[outlet] ?? "https://www.google.com/search?q=" + encodeURIComponent(outlet);
}

export function getBriefings(): Briefing[] {
  return seed.briefings;
}

export function getBriefingById(storyId: string): Briefing | undefined {
  return seed.briefings.find((b) => b.story_id === storyId);
}

export function getFacetBreakdown(storyId: string): FacetBreakdown | undefined {
  if (seed.facet_breakdown.story_id === storyId) {
    return seed.facet_breakdown;
  }
  return undefined;
}

const SEED_CLUSTER_UUIDS: Record<string, string> = {
  mock_clusters_001: "11111111-1111-4111-8111-000000000001",
  mock_clusters_002: "11111111-1111-4111-8111-000000000002",
};

const SEED_TWTW_UUIDS: Record<string, string> = {
  mock_twtw_2026_w52: "22222222-2222-4222-8222-000000000001",
};

export function getClusterPuzzles(): ClusterPuzzle[] {
  return seed.briefing_clusters_puzzles.map((p) => ({
    ...p,
    id: p.id ?? SEED_CLUSTER_UUIDS[p.puzzle_id],
  }));
}

export function getTwtwEditions(): TwtwEdition[] {
  return (seed.twtw_editions ?? []).map((ed) => ({
    ...ed,
    id: ed.id ?? SEED_TWTW_UUIDS[ed.edition_id],
  }));
}

export function formatPublishedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Singapore",
  });
}

export function formatMechanismLabel(mechanism: string | null): string {
  if (!mechanism) return "";
  const map: Record<string, string> = {
    ai_study_work: "AI & Study / Entry-Level Work",
    macro_prices_rates: "Prices, Rates & First Jobs",
    education: "Education",
    labour: "Labour Market",
    housing_cost_of_living: "Housing & Cost of Living",
    migration: "Migration & Visas",
    digital_rights: "Digital Rights",
    climate_health: "Climate & Health",
  };
  return map[mechanism] ?? mechanism.replaceAll("_", " ");
}
