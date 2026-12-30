import rawSeed from "../../../data/seed_mock_data.json";

export interface BriefingBody {
  what_happened: string;
  why_it_matters: string;
  what_happens_next: string;
}

export interface SourceLink {
  outlet: string;
  url: string;
  source_url?: string;
  title?: string;
  source_id?: string;
  chunk_ids?: string[];
}

export interface BriefingCitations {
  what_happened?: string[];
  why_it_matters?: string[];
  what_happens_next?: string[];
  gen_z_implications?: string[];
  sources?: SourceLink[] | Record<string, string>;
  source_urls?: Record<string, string>;
  chunk_urls?: Record<
    string,
    string | { outlet?: string; url?: string; source_url?: string }
  >;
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
  sources?: SourceLink[] | Record<string, string>;
  source_urls?: Record<string, string>;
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
  source_url?: string;
  source_urls?: string[];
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
    source_url?: string;
    source_urls?: string[];
  } | null;
  source_outlets: string[];
}

export interface SourceChunk {
  chunk_id: string;
  outlet: string;
  text: string;
  url?: string;
}

export interface FacetBreakdown {
  story_id: string;
  question: string;
  facets: FacetItem[];
  points_of_agreement: { text: string; citations: string[] }[];
  points_of_disagreement: { text: string; citations: string[] }[];
  coverage_gaps?: string[];
  source_chunks?: SourceChunk[];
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
  // EU
  Euronews: "https://www.euronews.com",
  "Deutsche Welle": "https://www.dw.com/en",
  "Deutsche Welle (DW) English": "https://www.dw.com/en",
  DW: "https://www.dw.com/en",
  "FRANCE 24": "https://www.france24.com/en",
  "FRANCE 24 English": "https://www.france24.com/en",
  "POLITICO Europe": "https://www.politico.eu",
  // UK
  "BBC News": "https://www.bbc.com/news/world",
  "BBC News — World": "https://www.bbc.com/news/world",
  BBC: "https://www.bbc.com/news/world",
  "BBC Sport — Football": "https://www.bbc.com/sport/football",
  "BBC Sport — Formula 1": "https://www.bbc.com/sport/formula1",
  "BBC Sport — Cricket": "https://www.bbc.com/sport/cricket",
  "BBC Sport — Tennis": "https://www.bbc.com/sport/tennis",
  "The Guardian": "https://www.theguardian.com/world",
  "The Guardian — World": "https://www.theguardian.com/world",
  "The Guardian — Football": "https://www.theguardian.com/football",
  "The Guardian — NBA": "https://www.theguardian.com/sport/nba",
  "The Guardian — Formula One": "https://www.theguardian.com/sport/formulaone",
  "Sky News": "https://news.sky.com/world",
  "Sky News — World": "https://news.sky.com/world",
  "Sky Sports": "https://www.skysports.com",
  "Sky Sports — Football": "https://www.skysports.com/football",
  "The Independent": "https://www.independent.co.uk/news/world",
  "The Independent — World": "https://www.independent.co.uk/news/world",
  "Financial Times": "https://www.ft.com",
  FT: "https://www.ft.com",
  "The Economist": "https://www.economist.com",
  // SG
  CNA: "https://www.channelnewsasia.com",
  "CNA (Channel NewsAsia)": "https://www.channelnewsasia.com",
  "Channel NewsAsia": "https://www.channelnewsasia.com",
  TODAY: "https://www.todayonline.com",
  "The Straits Times": "https://www.straitstimes.com",
  "The Business Times (Singapore)": "https://www.businesstimes.com.sg",
  "The Business Times": "https://www.businesstimes.com.sg",
  // TW
  "Focus Taiwan (CNA English)": "https://focustaiwan.tw",
  "Focus Taiwan": "https://focustaiwan.tw",
  "Taipei Times": "https://www.taipeitimes.com",
  "Taiwan News": "https://www.taiwannews.com.tw",
  "DIGITIMES Asia": "https://www.digitimes.com",
  DIGITIMES: "https://www.digitimes.com",
  // KR
  "Yonhap News Agency English": "https://en.yna.co.kr",
  "Yonhap News Agency": "https://en.yna.co.kr",
  Yonhap: "https://en.yna.co.kr",
  "The Korea Herald": "https://www.koreaherald.com",
  "Korea JoongAng Daily": "https://koreajoongangdaily.joins.com",
  "Arirang News": "https://www.arirang.com",
  // CN / Pan-Asia
  "South China Morning Post": "https://www.scmp.com",
  SCMP: "https://www.scmp.com",
  "Xinhua English": "https://english.news.cn",
  Xinhua: "https://english.news.cn",
  CGTN: "https://www.cgtn.com",
  "Sixth Tone": "https://www.sixthtone.com",
  "Nikkei Asia": "https://asia.nikkei.com",
  // IN
  "The Hindu": "https://www.thehindu.com",
  "The Indian Express": "https://indianexpress.com",
  NDTV: "https://www.ndtv.com",
  "Mint (Livemint)": "https://www.livemint.com",
  Mint: "https://www.livemint.com",
  Livemint: "https://www.livemint.com",
  "The Economic Times": "https://economictimes.indiatimes.com",
  // US & Global Wires
  NPR: "https://www.npr.org",
  "Fox News": "https://www.foxnews.com",
  CNBC: "https://www.cnbc.com",
  Axios: "https://www.axios.com",
  "The Wall Street Journal": "https://www.wsj.com",
  WSJ: "https://www.wsj.com",
  Bloomberg: "https://www.bloomberg.com",
  Reuters: "https://www.reuters.com",
  "Associated Press": "https://apnews.com",
  "AP News": "https://apnews.com",
  // Dedicated Sports Outlets
  ESPN: "https://www.espn.com",
  "ESPN FC": "https://www.espn.com/soccer/",
  "ESPN — NBA": "https://www.espn.com/nba/",
  "ESPN — Tennis": "https://www.espn.com/tennis/",
  ESPNcricinfo: "https://www.espncricinfo.com",
  "CBS Sports": "https://www.cbssports.com",
  "CBS Sports — NBA": "https://www.cbssports.com/nba/",
  "CBS Sports — Soccer": "https://www.cbssports.com/soccer/",
  "Yahoo Sports": "https://sports.yahoo.com",
  "Yahoo Sports — NBA": "https://sports.yahoo.com/nba/",
};

const OUTLET_ALIASES: Record<string, string> = {
  cna: "cna",
  "cna channel newsasia": "cna",
  "channel newsasia": "cna",
  "deutsche welle": "dw",
  "deutsche welle dw english": "dw",
  dw: "dw",
  "france 24": "france24",
  "france 24 english": "france24",
  "bbc news": "bbc",
  "bbc news world": "bbc",
  bbc: "bbc",
  "the guardian": "guardian",
  "the guardian world": "guardian",
  "sky news": "skynews",
  "sky news world": "skynews",
  "the independent": "independent",
  "the independent world": "independent",
  "the business times singapore": "businesstimes_sg",
  "the business times": "businesstimes_sg",
  "focus taiwan cna english": "focustaiwan",
  "focus taiwan": "focustaiwan",
  "digitimes asia": "digitimes",
  digitimes: "digitimes",
  "yonhap news agency english": "yonhap",
  "yonhap news agency": "yonhap",
  yonhap: "yonhap",
  "south china morning post": "scmp",
  scmp: "scmp",
  "xinhua english": "xinhua",
  xinhua: "xinhua",
  "mint livemint": "livemint",
  mint: "livemint",
  livemint: "livemint",
  "financial times": "ft",
  ft: "ft",
  "the wall street journal": "wsj",
  wsj: "wsj",
};

export function normalizeOutletKey(outlet: string): string {
  const simplified = outlet
    .toLowerCase()
    .replace(/[—–-]/g, " ")
    .replace(/[()]/g, " ")
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return OUTLET_ALIASES[simplified] ?? simplified;
}

const NORMALIZED_OUTLET_URLS: Record<string, string> = Object.entries(
  OUTLET_URLS
).reduce<Record<string, string>>((acc, [name, url]) => {
  const key = normalizeOutletKey(name);
  if (!acc[key]) {
    acc[key] = url;
  }
  return acc;
}, {});

function isHttpUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^https?:\/\/\S+$/i.test(value.trim()) &&
    !value.includes("example.org")
  );
}

export function getOutletUrl(outlet: string): string {
  const trimmed = outlet.trim();
  if (OUTLET_URLS[trimmed]) {
    return OUTLET_URLS[trimmed];
  }
  const normalized = normalizeOutletKey(trimmed);
  if (NORMALIZED_OUTLET_URLS[normalized]) {
    return NORMALIZED_OUTLET_URLS[normalized];
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

/**
 * Extract all direct article `SourceLink` entries attached to a briefing
 * (`story.sources`, `story.source_urls`, `story.citations.sources`,
 * `story.citations.source_urls`, or seed `source_chunks`).
 */
export function extractStorySourceLinks(story: Briefing): SourceLink[] {
  const collected: SourceLink[] = [];
  const seen = new Set<string>();

  const pushLink = (link: SourceLink) => {
    const outlet = link.outlet?.trim();
    const url = link.url?.trim();
    if (!outlet || !isHttpUrl(url)) return;
    const dedupKey = `${normalizeOutletKey(outlet)}::${url}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    collected.push({
      outlet,
      url,
      title: link.title?.trim() || undefined,
      source_id: link.source_id?.trim() || undefined,
      chunk_ids: Array.isArray(link.chunk_ids) ? link.chunk_ids : undefined,
    });
  };

  const ingestSourceField = (
    field: SourceLink[] | Record<string, string> | undefined
  ) => {
    if (!field) return;
    if (Array.isArray(field)) {
      for (const item of field) {
        if (item && typeof item === "object") {
          const candidate = item as Partial<SourceLink> & {
            canonical_url?: string;
          };
          const url =
            candidate.url ?? candidate.source_url ?? candidate.canonical_url;
          if (candidate.outlet && isHttpUrl(url)) {
            pushLink({
              outlet: candidate.outlet,
              url,
              source_url: url,
              title: candidate.title,
              source_id: candidate.source_id,
              chunk_ids: candidate.chunk_ids,
            });
          }
        }
      }
    } else if (typeof field === "object") {
      for (const [outlet, url] of Object.entries(field)) {
        if (isHttpUrl(url)) {
          pushLink({ outlet, url });
        }
      }
    }
  };

  ingestSourceField(story.sources);
  ingestSourceField(story.source_urls);
  ingestSourceField(story.citations?.sources);
  ingestSourceField(story.citations?.source_urls);

  if (
    story.citations?.chunk_urls &&
    typeof story.citations.chunk_urls === "object"
  ) {
    for (const [cid, entry] of Object.entries(story.citations.chunk_urls)) {
      if (typeof entry === "string" && isHttpUrl(entry)) {
        for (const outlet of story.source_outlets) {
          if (cid.toLowerCase().startsWith(normalizeOutletKey(outlet))) {
            pushLink({
              outlet,
              url: entry,
              source_id: cid.split(":")[0],
              chunk_ids: [cid],
            });
          }
        }
      } else if (entry && typeof entry === "object") {
        const url = entry.url ?? entry.source_url;
        if (entry.outlet && isHttpUrl(url)) {
          pushLink({
            outlet: entry.outlet,
            url,
            source_id: cid.split(":")[0],
            chunk_ids: [cid],
          });
        }
      }
    }
  }

  // Also check seed source_chunks if they carry per-chunk URLs for this story
  if (
    seed.facet_breakdown?.story_id === story.story_id &&
    Array.isArray(seed.facet_breakdown.source_chunks)
  ) {
    for (const chunk of seed.facet_breakdown.source_chunks) {
      if (chunk.outlet && isHttpUrl(chunk.url)) {
        pushLink({
          outlet: chunk.outlet,
          url: chunk.url,
          source_id: chunk.chunk_id.split(":")[0],
          chunk_ids: [chunk.chunk_id],
        });
      }
    }
  }

  return collected;
}

/**
 * Resolve an outlet pill to its exact cited source article URL from `citations` / `sources`,
 * falling back to the outlet's homepage only when an individual article URL is absent.
 */
export function resolveStorySourceUrl(
  story: Briefing,
  outlet: string,
  preferredChunkIds?: string[]
): string {
  const links = extractStorySourceLinks(story);
  const targetKey = normalizeOutletKey(outlet);

  if (preferredChunkIds && preferredChunkIds.length > 0) {
    const chunkSet = new Set(preferredChunkIds);
    const prefixSet = new Set(
      preferredChunkIds.map((cid) => cid.split(":")[0]).filter(Boolean)
    );
    const chunkMatch = links.find((link) => {
      if (normalizeOutletKey(link.outlet) !== targetKey) return false;
      if (link.chunk_ids?.some((cid) => chunkSet.has(cid))) return true;
      if (link.source_id && prefixSet.has(link.source_id)) return true;
      return false;
    });
    if (chunkMatch) return chunkMatch.url;
  }

  const exactMatch = links.find(
    (link) => link.outlet.toLowerCase() === outlet.trim().toLowerCase()
  );
  if (exactMatch) return exactMatch.url;

  const aliasMatch = links.find(
    (link) => normalizeOutletKey(link.outlet) === targetKey
  );
  if (aliasMatch) return aliasMatch.url;

  return getOutletUrl(outlet);
}

export function resolveFacetSourceUrl(
  story: Briefing,
  facet: FacetItem,
  outlet: string
): string {
  const citedChunkIds = [
    ...facet.claims.flatMap((c) => c.citations ?? []),
    ...(facet.strongest_counterpoint?.citations ?? []),
  ];
  return resolveStorySourceUrl(story, outlet, citedChunkIds);
}

/**
 * Strip internal pipeline artifacts (bracketed chunk IDs like `[cna_02:S4]`,
 * `"according to the sample source chunks"`, `"In this sample scenario,"`, etc.)
 * from any reader-facing text, including older rows already persisted in Supabase.
 */
export function cleanEditorialText(
  raw: string | null | undefined
): string {
  if (!raw) return "";
  let text = raw;

  // Strip parenthesized or inline bracketed chunk IDs, e.g. `([ndtv_01:S4])` or `[politico_eu_01:S2]`
  text = text.replace(
    /\(\s*\[[A-Za-z0-9][A-Za-z0-9_-]*:S\d+(?:,\s*\[?[A-Za-z0-9][A-Za-z0-9_-]*:S\d+\]?)*\]\s*\)/g,
    ""
  );
  text = text.replace(
    /\[[A-Za-z0-9][A-Za-z0-9_-]*:S\d+(?:,\s*[A-Za-z0-9][A-Za-z0-9_-]*:S\d+)*\]/g,
    ""
  );

  // Strip internal sample/chunk meta-phrases
  text = text.replace(
    /,?\s*according to (?:the )?sample (?:source )?chunks\b/gi,
    ""
  );
  text = text.replace(
    /\bin this sample (?:scenario|transfer story|story),?\s*/gi,
    ""
  );
  text = text.replace(/^sample (?:source )?chunk:\s*/i, "");
  text = text.replace(/\bcited chunks?\s+/gi, "reporting ");

  // Tidy whitespace and stray spaces before punctuation
  text = text
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (text.length > 0 && /^[a-z]/.test(text)) {
    text = text.charAt(0).toUpperCase() + text.slice(1);
  }

  return text;
}

export function sanitizeBriefingForDisplay(briefing: Briefing): Briefing {
  return {
    ...briefing,
    headline: cleanEditorialText(briefing.headline),
    dek: cleanEditorialText(briefing.dek),
    body: {
      what_happened: cleanEditorialText(briefing.body.what_happened),
      why_it_matters: cleanEditorialText(briefing.body.why_it_matters),
      what_happens_next: cleanEditorialText(briefing.body.what_happens_next),
    },
    gen_z_implications: briefing.gen_z_implications
      ? cleanEditorialText(briefing.gen_z_implications)
      : null,
  };
}

export function sanitizeFacetBreakdownForDisplay(
  breakdown: FacetBreakdown
): FacetBreakdown {
  return {
    ...breakdown,
    question: cleanEditorialText(breakdown.question),
    facets: breakdown.facets.map((facet) => ({
      ...facet,
      stakeholder: cleanEditorialText(facet.stakeholder),
      interest: cleanEditorialText(facet.interest),
      stance_summary: cleanEditorialText(facet.stance_summary),
      claims: facet.claims.map((claim) => ({
        ...claim,
        claim_text: cleanEditorialText(claim.claim_text),
      })),
      strongest_counterpoint: facet.strongest_counterpoint
        ? {
            ...facet.strongest_counterpoint,
            counterpoint_text: cleanEditorialText(
              facet.strongest_counterpoint.counterpoint_text
            ),
          }
        : null,
    })),
    points_of_agreement: breakdown.points_of_agreement.map((pt) => ({
      ...pt,
      text: cleanEditorialText(pt.text),
    })),
    points_of_disagreement: breakdown.points_of_disagreement.map((pt) => ({
      ...pt,
      text: cleanEditorialText(pt.text),
    })),
  };
}

export function getBriefings(): Briefing[] {
  return seed.briefings.map(sanitizeBriefingForDisplay);
}

export function getBriefingById(storyId: string): Briefing | undefined {
  const found = seed.briefings.find((b) => b.story_id === storyId);
  return found ? sanitizeBriefingForDisplay(found) : undefined;
}

export function getFacetBreakdown(storyId: string): FacetBreakdown | undefined {
  if (seed.facet_breakdown.story_id === storyId) {
    return sanitizeFacetBreakdownForDisplay(seed.facet_breakdown);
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
    questions: ed.questions.map((q) => ({
      ...q,
      prompt: cleanEditorialText(q.prompt),
      explanation: cleanEditorialText(q.explanation),
    })),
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
    ai_study_work: "AI & Early-Career Work",
    macro_prices_rates: "Prices, Rates & Graduate Hiring",
    education: "Higher Education",
    labour: "Labour Market",
    housing_cost_of_living: "Housing & Cost of Living",
    migration: "Migration & Visas",
    digital_rights: "Digital Governance",
    climate_health: "Climate & Health Policy",
  };
  return map[mechanism] ?? mechanism.replaceAll("_", " ");
}
