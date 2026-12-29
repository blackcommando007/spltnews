import type { Briefing } from "@/lib/seed";

export type PrimaryCategoryId =
  | "tech"
  | "sports"
  | "markets-economy"
  | "geopolitics"
  | "regions";

export type EditorialThemeId =
  | "tech"
  | "sports"
  | "markets-economy"
  | "geopolitics";

export interface TaxonomyCategory {
  id: PrimaryCategoryId;
  label: string;
  subTags: readonly string[];
}

export const TAXONOMY_CATEGORIES: readonly TaxonomyCategory[] = [
  {
    id: "tech",
    label: "Tech",
    subTags: [
      "AI",
      "Semiconductors",
      "Chips",
      "Cloud",
      "Cybersecurity",
      "Startups",
    ],
  },
  {
    id: "sports",
    label: "Sports",
    subTags: ["F1", "Cricket", "Football", "Tennis", "Basketball"],
  },
  {
    id: "markets-economy",
    label: "Markets & Economy",
    subTags: ["Macro", "Markets", "Business", "Trade", "Crypto"],
  },
  {
    id: "geopolitics",
    label: "Geopolitics",
    subTags: ["Defense", "Energy", "Diplomacy", "Policy"],
  },
  {
    id: "regions",
    label: "Regions",
    subTags: ["US", "EU", "UK", "SG", "IN", "CN", "TW", "KR"],
  },
] as const;

const SUBTAG_KEYWORDS: Record<string, readonly string[]> = {
  // Tech
  AI: ["ai", "artificial intelligence", "agent", "agents", "llm", "chatbot", "model", "models"],
  Semiconductors: ["semiconductor", "semiconductors", "fab", "wafer", "lithography", "tsmc", "asml", "foundry"],
  Chips: ["chip", "chips", "gpu", "gpus", "silicon", "npu", "processor"],
  Cloud: ["cloud", "aws", "azure", "datacenter", "data center", "hyperscaler", "saas"],
  Cybersecurity: ["cybersecurity", "cyber", "breach", "ransomware", "malware", "zero-day", "encryption"],
  Startups: ["startup", "startups", "venture capital", "seed round", "series a", "founder", "unicorn"],

  // Sports
  F1: ["f1", "formula 1", "formula one", "grand prix", "paddock", "drs", "pole position"],
  Cricket: ["cricket", "ipl", "wicket", "batter", "bowler", "test series", "t20"],
  Football: ["football", "soccer", "premier league", "champions league", "winger", "striker", "transfer", "club"],
  Tennis: ["tennis", "wimbledon", "roland garros", "grand slam", "us open", "australian open", "atp", "wta"],
  Basketball: ["basketball", "nba", "euroleague", "playoffs", "point guard"],

  // Markets & Economy
  Macro: ["macro", "macroeconomics", "inflation", "central bank", "interest rate", "monetary policy", "s$neer", "mas", "gdp", "cpi"],
  Markets: ["markets", "equities", "stocks", "bonds", "treasury", "yields", "currency", "exchange rate", "forex"],
  Business: ["business", "corporate", "earnings", "enterprise", "employers", "firms", "vendors", "revenue"],
  Trade: ["trade", "tariff", "tariffs", "exporters", "exports", "imports", "supply chain", "embargo"],
  Crypto: ["crypto", "bitcoin", "ethereum", "stablecoin", "blockchain", "defi", "token"],

  // Geopolitics
  Defense: ["defense", "defence", "military", "nato", "security", "naval", "missile", "deterrence"],
  Energy: ["energy", "oil", "lng", "gas", "grid", "nuclear", "renewables", "solar", "commodity"],
  Diplomacy: ["diplomacy", "summit", "treaty", "bilateral", "foreign ministry", "sanctions", "alliance"],
  Policy: ["policy", "policymakers", "regulator", "regulators", "regulation", "legislation", "governance", "budget"],
};

const CATEGORY_DOMAIN_ALIASES: Record<EditorialThemeId, readonly string[]> = {
  tech: ["ai", "tech", "technology", "chips", "semiconductors", "cloud", "cybersecurity", "startups"],
  sports: ["sports", "football", "f1", "cricket", "tennis", "basketball"],
  "markets-economy": ["macro", "macroeconomics", "markets", "business", "economy", "finance", "trade", "crypto"],
  geopolitics: ["geopolitics", "policy", "defense", "defence", "diplomacy", "energy", "world"],
};

function buildSearchableTokens(story: Briefing): {
  exactTokens: Set<string>;
  fullText: string;
} {
  const rawTokens = [
    ...story.domains,
    ...(story.tags ?? []),
  ].map((t) => t.trim().toLowerCase());

  const fullText = [
    story.headline,
    story.dek,
    story.domains.join(" "),
    (story.tags ?? []).join(" "),
    story.body.what_happened,
    story.body.why_it_matters,
  ]
    .join(" ")
    .toLowerCase();

  return {
    exactTokens: new Set(rawTokens),
    fullText,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsKeyword(fullText: string, keyword: string): boolean {
  const pattern = new RegExp(`(^|[^a-z0-9$])${escapeRegExp(keyword)}([^a-z0-9]|$)`, "i");
  return pattern.test(fullText);
}

export function storyMatchesSubTag(
  story: Briefing,
  categoryId: PrimaryCategoryId,
  subTag: string
): boolean {
  if (categoryId === "regions") {
    return story.regions.some((r) => r.toUpperCase() === subTag.toUpperCase());
  }

  const { exactTokens, fullText } = buildSearchableTokens(story);
  const lowerSub = subTag.toLowerCase();
  if (exactTokens.has(lowerSub)) return true;

  const keywords = SUBTAG_KEYWORDS[subTag] ?? [lowerSub];
  return keywords.some((kw) => exactTokens.has(kw) || containsKeyword(fullText, kw));
}

export function inferEditorialTheme(story: Briefing): EditorialThemeId {
  const lowerDomains = [
    ...story.domains,
    ...(story.tags ?? []),
  ].map((d) => d.trim().toLowerCase());

  // Check primary domain order first so a Tech story with policy implications stays Tech
  for (const domain of lowerDomains) {
    if (CATEGORY_DOMAIN_ALIASES.sports.includes(domain)) return "sports";
    if (CATEGORY_DOMAIN_ALIASES.tech.includes(domain)) return "tech";
    if (CATEGORY_DOMAIN_ALIASES.geopolitics.includes(domain)) return "geopolitics";
    if (CATEGORY_DOMAIN_ALIASES["markets-economy"].includes(domain)) {
      return "markets-economy";
    }
  }

  // Fallback to sub-tag inference
  const order: EditorialThemeId[] = [
    "tech",
    "sports",
    "geopolitics",
    "markets-economy",
  ];
  for (const catId of order) {
    const cat = TAXONOMY_CATEGORIES.find((c) => c.id === catId);
    if (cat?.subTags.some((st) => storyMatchesSubTag(story, catId, st))) {
      return catId;
    }
  }

  return "geopolitics";
}

export function getEditorialCategoryLabel(theme: EditorialThemeId): string {
  const match = TAXONOMY_CATEGORIES.find((c) => c.id === theme);
  return match?.label ?? "Briefing";
}

export function inferStorySubTags(story: Briefing, maxTags = 3): string[] {
  const primaryTheme = inferEditorialTheme(story);
  const primaryCat = TAXONOMY_CATEGORIES.find((c) => c.id === primaryTheme);
  const matched: string[] = [];

  if (primaryCat) {
    for (const st of primaryCat.subTags) {
      if (storyMatchesSubTag(story, primaryTheme, st)) {
        matched.push(st);
      }
    }
  }

  for (const cat of TAXONOMY_CATEGORIES) {
    if (cat.id === "regions" || cat.id === primaryTheme) continue;
    for (const st of cat.subTags) {
      if (matched.length >= maxTags) break;
      if (!matched.includes(st) && storyMatchesSubTag(story, cat.id, st)) {
        matched.push(st);
      }
    }
  }

  return matched.slice(0, maxTags);
}

export function findParentCategoryForSubTag(
  subTag: string
): PrimaryCategoryId | null {
  for (const cat of TAXONOMY_CATEGORIES) {
    if (cat.subTags.includes(subTag)) {
      return cat.id;
    }
  }
  return null;
}

export function storyMatchesCategory(
  story: Briefing,
  categoryId: PrimaryCategoryId
): boolean {
  if (categoryId === "regions") {
    return story.regions.length > 0;
  }

  const lowerDomains = [
    ...story.domains,
    ...(story.tags ?? []),
  ].map((d) => d.trim().toLowerCase());

  const aliases = CATEGORY_DOMAIN_ALIASES[categoryId] ?? [];
  if (lowerDomains.some((d) => aliases.includes(d))) {
    return true;
  }

  const cat = TAXONOMY_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) return false;
  return cat.subTags.some((st) => storyMatchesSubTag(story, categoryId, st));
}

export function matchesBriefingFilter(params: {
  story: Briefing;
  categoryId: PrimaryCategoryId | null;
  subTag: string | null;
  query: string;
}): boolean {
  const { story, categoryId, subTag, query } = params;

  if (categoryId) {
    if (subTag) {
      if (!storyMatchesSubTag(story, categoryId, subTag)) return false;
    } else if (!storyMatchesCategory(story, categoryId)) {
      return false;
    }
  }

  const q = query.trim().toLowerCase();
  if (!q) return true;

  const haystack = [
    story.headline,
    story.dek,
    story.domains.join(" "),
    story.regions.join(" "),
    (story.tags ?? []).join(" "),
    story.source_outlets.join(" "),
    story.body.what_happened,
    story.body.why_it_matters,
    story.body.what_happens_next,
    story.gen_z_implications ?? "",
  ]
    .join(" ")
    .toLowerCase();

  const terms = q.split(/\s+/).filter(Boolean);
  return terms.every((term) => haystack.includes(term));
}

export function estimateReadTime(story: Briefing): string {
  const computedWords =
    story.word_count_total > 0
      ? story.word_count_total
      : [
          story.headline,
          story.dek,
          story.body.what_happened,
          story.body.why_it_matters,
          story.body.what_happens_next,
          story.gen_z_implications ?? "",
        ]
          .join(" ")
          .split(/\s+/)
          .filter(Boolean).length;

  const minutes = Math.max(1, Math.round(computedWords / 160));
  return `${minutes} min read`;
}
