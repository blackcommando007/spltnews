import { NextResponse } from "next/server";
import {
  generateWithModelRouter,
  getConfiguredModel,
  hasGeminiApiKey,
} from "@/lib/modelRouter";
import {
  MAX_DEBATE_TURNS,
  formatStakeholderName,
  stakeholderKey,
} from "@/lib/stakeholders";

const MAX_INPUT_TOKEN_BUDGET = 900;
const MAX_OUTPUT_TOKENS = 800;

export type DebateActionMode = "steelman" | "demand_proof" | "pick_side";
const ACTION_MODES: readonly DebateActionMode[] = [
  "steelman",
  "demand_proof",
  "pick_side",
];

const VERDICT_BADGES = [
  "Sharp Rebuttal",
  "Held Firm",
  "Balanced Synthesis",
  "Blind Spot Exposed",
] as const;
export type DebateVerdictBadge = (typeof VERDICT_BADGES)[number];

export interface DebateVerdict {
  badge: DebateVerdictBadge;
  strongest_point: string;
  blind_spot: string;
  stance_shift: string;
}

export interface DebateStakeholderFacetInput {
  stakeholder: string;
  stance_summary: string;
  key_claim?: string;
  counterpoint?: string | null;
}

export interface DebateFacetsContext {
  headline: string;
  summary: string;
  question?: string;
  facets: DebateStakeholderFacetInput[];
  disagreements?: string[];
}

export interface DebateHistoryMessage {
  role: "user" | "moderator";
  text: string;
}

export interface DebateMindMap {
  resolved_claims: string[];
  open_rebuttals: string[];
  user_stance: string;
}

export interface StakeholderVoice {
  stakeholder: string;
  role: "counter_stakeholder" | "devils_advocate";
  response: string;
}

export interface DebateRequestPayload {
  story_id?: unknown;
  turn?: unknown;
  messages?: unknown;
  user_message?: unknown;
  facets_context?: unknown;
  mind_map?: unknown;
  requested_stakeholder?: unknown;
  action_mode?: unknown;
}

export interface DebateTurnResponse {
  story_id: string;
  turn: number;
  max_turns: number;
  moderator_reply: string;
  stakeholder_voices: StakeholderVoice[];
  socratic_question: string;
  mind_map: DebateMindMap;
  mode: "live" | "fallback";
  model: string;
  estimated_input_tokens: number;
  scope: "in_scope" | "off_scope";
  counts_toward_cap: boolean;
  verdict?: DebateVerdict;
}

const SYSTEM_INSTRUCTION = [
  "You run SPLTNEWS's Roundtable: a fast group chat for readers aged 18-25. Write in the same sharp, firm, readable newsroom voice as a Reuters or Financial Times briefing: plain declarative sentences, no slang, no academic jargon, no filler.",
  "RULES:",
  "1. NEVER echo or paraphrase the reader's message. React to it: add a new trade-off, cost, risk or evidence gap that the reader did not mention.",
  "2. No flattery or agreement openers. Do not use stock phrases such as 'solves for one side' or 'ends up carrying that cost'.",
  "3. Every bubble is 2-3 complete sentences. Never cut a sentence short.",
  "4. Stakeholder voices speak in first person for their real-world stake, using full proper names in Title Case (e.g. 'US Officials', 'Cuban Government').",
  "5. If 'Summon' is given, that exact stakeholder MUST be the first voice. Otherwise choose the two most relevant, opposing stakeholders.",
  "6. Modes: steelman = the strongest case for the view the reader opposes; demand_proof = challenge the weakest claim or unverified assumption; pick_side = two stakeholders clash head to head and the Moderator forces a choice.",
  "7. Ground everything in the supplied briefing and stakeholder lines. Never invent figures, quotes or events.",
  "Return STRICT JSON only: {moderator_reply (1-2 sentences), stakeholder_voices: [{stakeholder, role: 'counter_stakeholder'|'devils_advocate', response}] (exactly 2), socratic_question (1 sentence), mind_map: {resolved_claims (<=3), open_rebuttals (<=3), user_stance (<=16 words)}}.",
  "On the FINAL turn also include verdict: {badge: 'Sharp Rebuttal'|'Held Firm'|'Balanced Synthesis'|'Blind Spot Exposed', strongest_point (1 sentence: the reader's best argument), blind_spot (1 sentence: the biggest unaddressed trade-off), stance_shift (1 short line)}.",
].join("\n");

const SYCOPHANCY_OPENER_RE =
  /^(?:great\s+point|good\s+point|fair\s+point|you(?:'re|\s+are)\s+(?:absolutely\s+|completely\s+)?right|i\s+(?:completely\s+|totally\s+)?agree|that(?:'s|\s+is)\s+a\s+(?:great|good|valid)\s+(?:point|observation)|absolutely|exactly)[!.,:\s-]*/i;

/** Strip markup and collapse whitespace. Never truncates (used for all model output). */
function tidy(input: string): string {
  return input.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/** Input-only size cap that cuts on a word boundary with no ellipsis. */
function clip(input: string, maxChars: number): string {
  const collapsed = tidy(input);
  if (collapsed.length <= maxChars) return collapsed;
  const cut = collapsed.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

function stripSycophancyOpener(text: string): string {
  const trimmed = text.trim();
  const stripped = trimmed.replace(SYCOPHANCY_OPENER_RE, "").trim();
  if (!stripped) return trimmed;
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function splitSentences(text: string): string[] {
  const parts = tidy(text).match(/[^.!?]+[.!?]+(?:["')\]]+)?|[^.!?]+$/g) ?? [];
  return parts.map((p) => p.trim()).filter(Boolean);
}

function ensureSentence(text: string): string {
  const t = tidy(text);
  if (!t) return "";
  const out = /[.!?]["')\]]*$/.test(t) ? t : `${t}.`;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** True when `response` reuses a 6-word run of the reader's message. */
function echoesUser(response: string, userMessage: string): boolean {
  const u = wordsOf(userMessage);
  if (u.length < 5) return false;
  const haystack = ` ${wordsOf(response).join(" ")} `;
  const win = Math.min(6, u.length);
  for (let i = 0; i + win <= u.length; i += 1) {
    if (haystack.includes(` ${u.slice(i, i + win).join(" ")} `)) return true;
  }
  return false;
}

function jaccard(a: string, b: string): number {
  const sa = new Set(wordsOf(a));
  const sb = new Set(wordsOf(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  sa.forEach((w) => {
    if (sb.has(w)) inter += 1;
  });
  return inter / (sa.size + sb.size - inter);
}

function sanitizeFacetsContext(raw: unknown): DebateFacetsContext {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const headline = clip(
    typeof obj.headline === "string" ? obj.headline : "SPLTNEWS Briefing",
    140
  );
  const summary = clip(typeof obj.summary === "string" ? obj.summary : "", 680);
  const question =
    typeof obj.question === "string" ? clip(obj.question, 160) : undefined;

  const rawFacets = Array.isArray(obj.facets) ? obj.facets.slice(0, 4) : [];
  const facets: DebateStakeholderFacetInput[] = rawFacets
    .map((item): DebateStakeholderFacetInput | null => {
      if (!item || typeof item !== "object") return null;
      const f = item as Record<string, unknown>;
      const stakeholder = formatStakeholderName(
        clip(typeof f.stakeholder === "string" ? f.stakeholder : "Stakeholder", 70)
      );
      const stance_summary = clip(
        typeof f.stance_summary === "string" ? f.stance_summary : "",
        200
      );
      const key_claim =
        typeof f.key_claim === "string" ? clip(f.key_claim, 170) : undefined;
      const counterpoint =
        typeof f.counterpoint === "string" ? clip(f.counterpoint, 170) : null;
      return { stakeholder, stance_summary, key_claim, counterpoint };
    })
    .filter((f): f is DebateStakeholderFacetInput => Boolean(f));

  const disagreements = Array.isArray(obj.disagreements)
    ? obj.disagreements
        .filter((d): d is string => typeof d === "string")
        .slice(0, 2)
        .map((d) => clip(d, 160))
    : [];

  return { headline, summary, question, facets, disagreements };
}

function sanitizeHistory(raw: unknown): DebateHistoryMessage[] {
  if (!Array.isArray(raw)) return [];
  const parsed: DebateHistoryMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    const role = m.role === "user" ? "user" : m.role === "moderator" ? "moderator" : null;
    const text = typeof m.text === "string" ? clip(m.text, 200) : "";
    if (role && text) parsed.push({ role, text });
  }
  return parsed.slice(-2);
}

function sanitizeMindMap(raw: unknown): DebateMindMap | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const list = (v: unknown) =>
    Array.isArray(v)
      ? v
          .filter((c): c is string => typeof c === "string")
          .slice(0, 3)
          .map((c) => clip(c, 140))
      : [];
  return {
    resolved_claims: list(obj.resolved_claims),
    open_rebuttals: list(obj.open_rebuttals),
    user_stance:
      typeof obj.user_stance === "string"
        ? clip(obj.user_stance, 140)
        : "Exploring initial trade-offs",
  };
}

/* ------------------------------------------------------------------ */
/* Stakeholder summoning & scope guardrails                            */
/* ------------------------------------------------------------------ */

interface EntityDef {
  label: string;
  synthetic: string;
  re: RegExp;
}

const ENTITY_LEXICON: EntityDef[] = [
  { label: "US", synthetic: "US Officials", re: /\b(?:U\.S\.A?\.?|USA|United States|Americans?|America|Washington|Pentagon|White House)\b|\bUS\b/ },
  { label: "Cuba", synthetic: "Cuban Government", re: /\b(?:Cuba|Cuban|Havana)\b/i },
  { label: "China", synthetic: "Chinese Officials", re: /\b(?:China|Chinese|Beijing)\b/i },
  { label: "Russia", synthetic: "Russian Officials", re: /\b(?:Russia|Russian|Kremlin|Moscow)\b/i },
  { label: "Ukraine", synthetic: "Ukrainian Officials", re: /\b(?:Ukraine|Ukrainian|Kyiv|Kiev)\b/i },
  { label: "Palestine", synthetic: "Palestinian Representatives", re: /\b(?:Palestine|Palestinian|Palestinians|Gaza|Hamas)\b/i },
  { label: "Israel", synthetic: "Israeli Officials", re: /\b(?:Israel|Israeli|Israelis|Tel Aviv)\b/i },
  { label: "Iran", synthetic: "Iranian Officials", re: /\b(?:Iran|Iranian|Tehran)\b/i },
  { label: "India", synthetic: "Indian Officials", re: /\b(?:India|Indian|New Delhi)\b/i },
  { label: "Pakistan", synthetic: "Pakistani Officials", re: /\b(?:Pakistan|Pakistani|Islamabad)\b/i },
  { label: "Taiwan", synthetic: "Taiwanese Officials", re: /\b(?:Taiwan|Taiwanese|Taipei)\b/i },
  { label: "North Korea", synthetic: "North Korean Officials", re: /\b(?:North Korea|North Korean|Pyongyang)\b/i },
  { label: "South Korea", synthetic: "South Korean Officials", re: /\b(?:South Korea|South Korean|Seoul)\b/i },
  { label: "Japan", synthetic: "Japanese Officials", re: /\b(?:Japan|Japanese|Tokyo)\b/i },
  { label: "EU", synthetic: "EU Officials", re: /\b(?:European Union|Brussels|EU)\b/ },
  { label: "UK", synthetic: "UK Officials", re: /\b(?:United Kingdom|Britain|British|UK|London)\b/ },
  { label: "Germany", synthetic: "German Officials", re: /\b(?:Germany|German|Berlin)\b/i },
  { label: "France", synthetic: "French Officials", re: /\b(?:France|French|Paris)\b/i },
  { label: "Singapore", synthetic: "Singapore Officials", re: /\b(?:Singapore|Singaporean)\b/i },
  { label: "Saudi Arabia", synthetic: "Saudi Officials", re: /\b(?:Saudi|Riyadh)\b/i },
  { label: "Turkey", synthetic: "Turkish Officials", re: /\b(?:Turkey|Turkish|Ankara)\b/i },
  { label: "Venezuela", synthetic: "Venezuelan Officials", re: /\b(?:Venezuela|Venezuelan|Caracas)\b/i },
  { label: "Mexico", synthetic: "Mexican Officials", re: /\b(?:Mexico|Mexican)\b/i },
  { label: "Brazil", synthetic: "Brazilian Officials", re: /\b(?:Brazil|Brazilian)\b/i },
  { label: "NATO", synthetic: "NATO Officials", re: /\bNATO\b/i },
  { label: "UN", synthetic: "UN Officials", re: /\b(?:United Nations|UN)\b/ },
];

const REQUEST_PHRASE_RE =
  /\b(?:pov|thoughts?|views?|takes?|perspective|opinions?|stance|position|side|angle|voice|what about|how about|bring in|hear from|what would|what does|what do)\b/i;

function matchFacetByName(
  facets: DebateStakeholderFacetInput[],
  requested: string
): DebateStakeholderFacetInput | null {
  const key = stakeholderKey(requested);
  if (!key) return null;
  const exact = facets.find((f) => stakeholderKey(f.stakeholder) === key);
  if (exact) return exact;
  return (
    facets.find((f) => {
      const fk = stakeholderKey(f.stakeholder);
      return fk.includes(key) || key.includes(fk);
    }) ?? null
  );
}

type ScopeResolution =
  | { kind: "none" }
  | { kind: "facet"; facet: DebateStakeholderFacetInput }
  | { kind: "synthetic"; name: string; entity: EntityDef }
  | { kind: "off_scope"; entity: string };

function resolveRequestedStakeholder(params: {
  explicit: string | null;
  userMessage: string;
  context: DebateFacetsContext;
}): ScopeResolution {
  const { explicit, userMessage, context } = params;

  if (explicit) {
    const hit = matchFacetByName(context.facets, explicit);
    if (hit) return { kind: "facet", facet: hit };
    return { kind: "synthetic", name: formatStakeholderName(explicit), entity: { label: explicit, synthetic: explicit, re: new RegExp(explicit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") } };
  }

  const msg = userMessage.trim();
  const shortRequest =
    wordsOf(msg).length <= 8 &&
    (REQUEST_PHRASE_RE.test(msg) || /^\s*us\s+\w+/i.test(msg) || wordsOf(msg).length <= 3);
  if (!shortRequest) return { kind: "none" };

  const storyText = [
    context.headline,
    context.summary,
    ...context.facets.map((f) => `${f.stakeholder} ${f.stance_summary}`),
  ].join(" ");

  const msgForUs = /^\s*us\b/i.test(msg) ? msg.replace(/^\s*us\b/i, "US") : msg;

  for (const entity of ENTITY_LEXICON) {
    if (!entity.re.test(msgForUs)) continue;
    if (!entity.re.test(storyText)) {
      return { kind: "off_scope", entity: entity.label };
    }
    const facetHit = context.facets.find((f) =>
      entity.re.test(`${f.stakeholder} ${f.stance_summary}`)
    );
    const nameHit = context.facets.find((f) => entity.re.test(f.stakeholder));
    const chosen = nameHit ?? facetHit;
    if (chosen) return { kind: "facet", facet: chosen };
    return { kind: "synthetic", name: entity.synthetic, entity };
  }

  // Direct name match against story stakeholders ("auditors", "what would investors say")
  const msgWords = new Set(wordsOf(msg).map((w) => w.replace(/s$/, "")));
  let best: { facet: DebateStakeholderFacetInput; score: number } | null = null;
  for (const f of context.facets) {
    const toks = wordsOf(f.stakeholder)
      .filter((w) => w.length >= 4)
      .map((w) => w.replace(/s$/, ""));
    const score = toks.filter((t) => msgWords.has(t)).length;
    if (score > 0 && (!best || score > best.score)) best = { facet: f, score };
  }
  if (best) return { kind: "facet", facet: best.facet };
  return { kind: "none" };
}

/* ------------------------------------------------------------------ */
/* Prompt                                                              */
/* ------------------------------------------------------------------ */

const MODE_INSTRUCTIONS: Record<DebateActionMode, string> = {
  steelman:
    "steelman: give the strongest possible case for the view the reader is arguing against.",
  demand_proof:
    "demand_proof: challenge the weakest claim or unverified assumption in the reader's position or in the briefing.",
  pick_side:
    "pick_side: make the two named stakeholders clash head to head, then make the Moderator ask the reader to choose.",
};

function buildCompactPrompt(params: {
  turn: number;
  userMessage: string;
  context: DebateFacetsContext;
  history: DebateHistoryMessage[];
  priorMindMap: DebateMindMap | null;
  summon: string | null;
  mode: DebateActionMode | null;
}): { prompt: string; estimatedInputTokens: number } {
  const { turn, userMessage, context, history, priorMindMap, summon, mode } = params;

  const facetLines = context.facets
    .map((f) => {
      const counter = f.counterpoint ? ` | Pushback: ${f.counterpoint}` : "";
      return `- ${f.stakeholder}: ${f.stance_summary}${counter}`;
    })
    .join("\n");

  const historyLines =
    history.length > 0
      ? history.map((h) => `${h.role === "user" ? "Reader" : "Moderator"}: ${h.text}`).join("\n")
      : "None";

  const mindMapLine = priorMindMap
    ? JSON.stringify(priorMindMap)
    : '{"resolved_claims":[],"open_rebuttals":[],"user_stance":"Unstated"}';

  const lines = [
    `Turn: ${turn}/${MAX_DEBATE_TURNS}${turn === MAX_DEBATE_TURNS ? " (FINAL: include verdict)" : ""}`,
    `Story: ${context.headline}`,
    `Briefing: ${context.summary}`,
    `Stakeholders:\n${facetLines || "None supplied."}`,
    `Prior: ${mindMapLine}`,
    `Recent:\n${historyLines}`,
    `Reader said (do not repeat): ${userMessage}`,
  ];
  if (mode) lines.push(`Mode: ${MODE_INSTRUCTIONS[mode]}`);
  if (summon) lines.push(`Summon (must speak first): ${summon}`);

  let prompt = lines.join("\n");
  const systemTokens = estimateTokens(SYSTEM_INSTRUCTION);
  const maxPromptChars = Math.max(800, (MAX_INPUT_TOKEN_BUDGET - systemTokens - 20) * 4);
  if (prompt.length > maxPromptChars) {
    // Safety net only: drop the briefing body before anything else.
    const trimmedBriefing = clip(context.summary, Math.max(200, context.summary.length - (prompt.length - maxPromptChars)));
    prompt = prompt.replace(`Briefing: ${context.summary}`, `Briefing: ${trimmedBriefing}`);
  }

  const estimatedInputTokens = systemTokens + estimateTokens(prompt);
  return { prompt, estimatedInputTokens };
}

/* ------------------------------------------------------------------ */
/* Deterministic fallback                                              */
/* ------------------------------------------------------------------ */

interface VoiceSource {
  name: string;
  facet: DebateStakeholderFacetInput | null;
  entity?: EntityDef;
}

function pickVoiceSources(params: {
  facets: DebateStakeholderFacetInput[];
  resolution: ScopeResolution;
  userMessage: string;
  turn: number;
  mode: DebateActionMode | null;
}): [VoiceSource, VoiceSource] {
  const { facets, resolution, userMessage, turn, mode } = params;
  const generic: VoiceSource[] = [
    {
      name: "Independent Analysts",
      facet: {
        stakeholder: "Independent Analysts",
        stance_summary:
          "The reporting so far leaves open who carries the cost if the central assumptions fail.",
        counterpoint: "Without verifiable detail, either side can overstate its case.",
      },
    },
    {
      name: "Affected Residents",
      facet: {
        stakeholder: "Affected Residents",
        stance_summary:
          "People closest to the outcome bear the day-to-day consequences of whatever is decided.",
        counterpoint: null,
      },
    },
  ];
  const pool: VoiceSource[] = [
    ...facets.map((f) => ({ name: f.stakeholder, facet: f })),
    ...generic,
  ];

  const lowerMsg = userMessage.toLowerCase();
  let alignedIdx = 0;
  let bestScore = -1;
  facets.forEach((facet, idx) => {
    const words = `${facet.stakeholder} ${facet.stance_summary}`
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 4);
    const score = words.filter((w) => lowerMsg.includes(w)).length;
    if (score > bestScore) {
      bestScore = score;
      alignedIdx = idx;
    }
  });

  if (resolution.kind === "facet" || resolution.kind === "synthetic") {
    const first: VoiceSource =
      resolution.kind === "facet"
        ? { name: resolution.facet.stakeholder, facet: resolution.facet }
        : { name: resolution.name, facet: null, entity: resolution.entity };
    const firstKey = stakeholderKey(first.name);
    const others = pool.filter((p) => stakeholderKey(p.name) !== firstKey);
    const second = others[(turn - 1) % Math.max(1, others.length)] ?? generic[0];
    return [first, second];
  }

  if (mode === "pick_side" && pool.length >= 2) {
    const a = pool[(turn - 1) % pool.length];
    const b = pool.find((p) => p.name !== a.name) ?? generic[0];
    return [a, b];
  }

  if (facets.length >= 2) {
    const counterIdx = (alignedIdx + 1 + ((turn - 1) % (facets.length - 1))) % facets.length;
    let devilIdx = (counterIdx + 1) % facets.length;
    if (devilIdx === alignedIdx && facets.length > 2) devilIdx = (devilIdx + 1) % facets.length;
    return [pool[counterIdx], pool[devilIdx]];
  }
  if (facets.length === 1) return [pool[0], generic[0]];
  return [generic[0], generic[1]];
}

function buildVoiceText(params: {
  source: VoiceSource;
  role: StakeholderVoice["role"];
  userMessage: string;
  context: DebateFacetsContext;
}): string {
  const { source, role, userMessage, context } = params;
  const candidates: string[] = [];

  if (source.facet) {
    const f = source.facet;
    const stance = f.stance_summary ? ensureSentence(f.stance_summary) : "";
    const claim =
      f.key_claim && jaccard(f.key_claim, f.stance_summary) < 0.55
        ? ensureSentence(f.key_claim)
        : "";
    const counter = f.counterpoint ? ensureSentence(f.counterpoint) : "";
    if (role === "devils_advocate") candidates.push(counter, stance, claim);
    else candidates.push(stance, claim, counter);
  } else {
    const sentences = splitSentences(context.summary);
    const hit = source.entity
      ? sentences.filter((s) => source.entity!.re.test(s))
      : [];
    candidates.push(...(hit.length > 0 ? hit : sentences).slice(0, 3));
  }

  const picked: string[] = [];
  for (const c of candidates) {
    if (!c) continue;
    if (echoesUser(c, userMessage)) continue;
    if (picked.some((p) => jaccard(p, c) > 0.55)) continue;
    picked.push(c);
    if (picked.length >= 3) break;
  }
  if (picked.length === 0) {
    const firstSummary = splitSentences(context.summary)[0];
    picked.push(firstSummary ?? "The reporting leaves this question open.");
  }
  return picked.join(" ");
}

function buildFallbackVerdict(
  mindMap: DebateMindMap,
  userMessage: string,
  mode: DebateActionMode | null,
  context: DebateFacetsContext
): DebateVerdict {
  let badge: DebateVerdictBadge = "Held Firm";
  if (mode === "demand_proof") badge = "Sharp Rebuttal";
  else if (mindMap.open_rebuttals.length >= 2) badge = "Blind Spot Exposed";
  else if (mindMap.resolved_claims.length >= 2) badge = "Balanced Synthesis";

  const blind =
    mindMap.open_rebuttals[0] ??
    context.disagreements?.[0] ??
    "Who absorbs the cost if the central assumptions fail remains unanswered.";
  return {
    badge,
    strongest_point: ensureSentence(
      mindMap.user_stance && !/^turn \d/i.test(mindMap.user_stance)
        ? mindMap.user_stance
        : userMessage
    ),
    blind_spot: ensureSentence(blind),
    stance_shift:
      badge === "Balanced Synthesis"
        ? "Moved toward a middle position"
        : badge === "Blind Spot Exposed"
          ? "Shifted toward closer scrutiny"
          : "Held initial position",
  };
}

function buildOffScopeResponse(params: {
  storyId: string;
  turn: number;
  entity: string;
  priorMindMap: DebateMindMap | null;
  estimatedInputTokens: number;
}): DebateTurnResponse {
  const { storyId, turn, priorMindMap, estimatedInputTokens } = params;
  return {
    story_id: storyId,
    turn: Math.max(0, turn - 1),
    max_turns: MAX_DEBATE_TURNS,
    moderator_reply: `That is outside the scope of this story, so let's keep the focus on the parties directly involved.`,
    stakeholder_voices: [],
    socratic_question:
      "Pick one of the stakeholders below, or tell me which of them you want to challenge.",
    mind_map: priorMindMap ?? {
      resolved_claims: [],
      open_rebuttals: [],
      user_stance: "Unstated",
    },
    mode: "fallback",
    model: getConfiguredModel(),
    estimated_input_tokens: estimatedInputTokens,
    scope: "off_scope",
    counts_toward_cap: false,
  };
}

function buildDeterministicFallback(params: {
  storyId: string;
  turn: number;
  userMessage: string;
  context: DebateFacetsContext;
  priorMindMap: DebateMindMap | null;
  estimatedInputTokens: number;
  resolution: ScopeResolution;
  mode: DebateActionMode | null;
}): DebateTurnResponse {
  const { storyId, turn, userMessage, context, priorMindMap, estimatedInputTokens, resolution, mode } = params;

  const [first, second] = pickVoiceSources({
    facets: context.facets,
    resolution,
    userMessage,
    turn,
    mode,
  });
  const isFinal = turn === MAX_DEBATE_TURNS;

  const tension =
    context.disagreements?.[turn % Math.max(1, context.disagreements.length)] ??
    first.facet?.counterpoint ??
    "who absorbs the downside when the assumptions fail";

  const moderatorByMode: Record<DebateActionMode, string> = {
    steelman: `Here is the strongest case from the side you are pushing against, made by the parties who hold it.`,
    demand_proof: `Your position rests on assumptions the reporting has not yet verified, so ${first.name} and ${second.name} test them directly.`,
    pick_side: `${first.name} and ${second.name} cannot both be right, so hear them out and then commit to one.`,
  };
  const generalOpeners = [
    `The reporting points to a sharper fault line: ${ensureSentence(tension).replace(/\.$/, "")}.`,
    `${first.name} and ${second.name} read the same facts differently, and the gap between them is where this story turns.`,
    `The costs here do not fall evenly, and ${second.name} has the most to lose if the plan goes wrong.`,
  ];
  const moderatorReply = isFinal
    ? `We are out of turns. ${first.name} and ${second.name} still disagree on who pays if things go wrong.`
    : mode
      ? moderatorByMode[mode]
      : generalOpeners[(turn - 1) % generalOpeners.length];

  const socraticQuestion = isFinal
    ? "Which single safeguard would you accept even if it cost you your preferred outcome?"
    : `Would you change your view if ${second.name} could show the cost lands on someone else?`;

  const resolvedBase = priorMindMap?.resolved_claims ?? [];
  const nextResolved = Array.from(
    new Set([
      ...resolvedBase,
      clip(
        context.facets[0]?.stance_summary ||
          `Multiple stakeholders carry real trade-offs in this story.`,
        130
      ),
    ])
  ).slice(0, 3);
  const rebuttalBase = priorMindMap?.open_rebuttals ?? [];
  const nextRebuttals = Array.from(
    new Set([clip(`${first.name}: ${tension}`, 140), ...rebuttalBase])
  ).slice(0, 3);

  const mindMap: DebateMindMap = {
    resolved_claims: nextResolved,
    open_rebuttals: nextRebuttals,
    user_stance: `Turn ${turn}: ${clip(userMessage, 90)}`,
  };

  const response: DebateTurnResponse = {
    story_id: storyId,
    turn,
    max_turns: MAX_DEBATE_TURNS,
    moderator_reply: stripSycophancyOpener(moderatorReply),
    stakeholder_voices: [
      {
        stakeholder: formatStakeholderName(first.name),
        role: "counter_stakeholder",
        response: buildVoiceText({ source: first, role: "counter_stakeholder", userMessage, context }),
      },
      {
        stakeholder: formatStakeholderName(second.name),
        role: "devils_advocate",
        response: buildVoiceText({ source: second, role: "devils_advocate", userMessage, context }),
      },
    ],
    socratic_question: socraticQuestion,
    mind_map: mindMap,
    mode: "fallback",
    model: getConfiguredModel(),
    estimated_input_tokens: estimatedInputTokens,
    scope: "in_scope",
    counts_toward_cap: true,
  };
  if (isFinal) {
    response.verdict = buildFallbackVerdict(mindMap, userMessage, mode, context);
  }
  return response;
}

/* ------------------------------------------------------------------ */
/* LLM parsing                                                         */
/* ------------------------------------------------------------------ */

function parseVerdict(raw: unknown, fallback: DebateVerdict): DebateVerdict {
  if (!raw || typeof raw !== "object") return fallback;
  const v = raw as Record<string, unknown>;
  const text = (x: unknown, fb: string) =>
    typeof x === "string" && x.trim() ? tidy(x) : fb;
  const badge = VERDICT_BADGES.find((b) => b === v.badge) ?? fallback.badge;
  return {
    badge,
    strongest_point: text(v.strongest_point, fallback.strongest_point),
    blind_spot: text(v.blind_spot, fallback.blind_spot),
    stance_shift: text(v.stance_shift, fallback.stance_shift),
  };
}

function parseLlmDebateJson(
  rawText: string,
  fallback: DebateTurnResponse,
  modelName: string,
  userMessage: string,
  summon: string | null
): DebateTurnResponse {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;

  const pickText = (value: unknown, fb: string): string => {
    if (typeof value !== "string" || !value.trim()) return fb;
    const text = stripSycophancyOpener(tidy(value));
    return echoesUser(text, userMessage) ? fb : text;
  };

  const moderatorReply = pickText(parsed.moderator_reply, fallback.moderator_reply);
  const socraticQuestion = pickText(parsed.socratic_question, fallback.socratic_question);

  const rawVoices = Array.isArray(parsed.stakeholder_voices) ? parsed.stakeholder_voices : [];
  const voices: StakeholderVoice[] = rawVoices
    .slice(0, 3)
    .map((v, idx): StakeholderVoice | null => {
      if (!v || typeof v !== "object") return null;
      const item = v as Record<string, unknown>;
      if (typeof item.stakeholder !== "string" || !item.stakeholder.trim()) return null;
      if (typeof item.response !== "string" || !item.response.trim()) return null;
      const response = stripSycophancyOpener(tidy(item.response));
      const fbVoice = fallback.stakeholder_voices[idx] ?? fallback.stakeholder_voices[0];
      return {
        stakeholder: formatStakeholderName(tidy(item.stakeholder)),
        role: item.role === "devils_advocate" ? "devils_advocate" : "counter_stakeholder",
        response: echoesUser(response, userMessage) && fbVoice ? fbVoice.response : response,
      };
    })
    .filter((v): v is StakeholderVoice => Boolean(v))
    .slice(0, 2);

  let finalVoices = voices.length > 0 ? voices : fallback.stakeholder_voices;
  if (summon) {
    const key = stakeholderKey(summon);
    const idx = finalVoices.findIndex((v) => stakeholderKey(v.stakeholder) === key);
    const summoned =
      fallback.stakeholder_voices.find((v) => stakeholderKey(v.stakeholder) === key) ??
      fallback.stakeholder_voices[0];
    if (idx === -1 && summoned) {
      finalVoices = [summoned, ...finalVoices].slice(0, 2);
    } else if (idx > 0) {
      finalVoices = [finalVoices[idx], ...finalVoices.filter((_, i) => i !== idx)];
    }
  }

  const mindMap = sanitizeMindMap(parsed.mind_map) ?? fallback.mind_map;
  const result: DebateTurnResponse = {
    ...fallback,
    moderator_reply: moderatorReply,
    stakeholder_voices: finalVoices,
    socratic_question: socraticQuestion,
    mind_map: mindMap,
    mode: "live",
    model: modelName,
  };
  if (fallback.verdict) {
    result.verdict = parseVerdict(parsed.verdict, fallback.verdict);
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Route handler                                                       */
/* ------------------------------------------------------------------ */

export async function POST(request: Request) {
  let body: DebateRequestPayload;
  try {
    body = (await request.json()) as DebateRequestPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const storyId =
    typeof body.story_id === "string" && body.story_id.trim() ? clip(body.story_id, 80) : "";
  if (!storyId) {
    return NextResponse.json({ error: "story_id is required." }, { status: 400 });
  }

  const turn =
    typeof body.turn === "number" && Number.isInteger(body.turn) ? body.turn : Number.NaN;
  if (!Number.isInteger(turn) || turn < 1) {
    return NextResponse.json({ error: "turn must be an integer >= 1." }, { status: 400 });
  }

  // Strict 6-turn max cap per article enforced server-side
  if (turn > MAX_DEBATE_TURNS) {
    return NextResponse.json(
      {
        error: `Roundtable cap reached: maximum ${MAX_DEBATE_TURNS} turns per article.`,
        max_turns: MAX_DEBATE_TURNS,
      },
      { status: 429 }
    );
  }

  const actionMode: DebateActionMode | null =
    ACTION_MODES.find((m) => m === body.action_mode) ?? null;
  const requestedRaw =
    typeof body.requested_stakeholder === "string" && body.requested_stakeholder.trim()
      ? clip(body.requested_stakeholder, 70)
      : null;

  const userMessage =
    typeof body.user_message === "string" ? clip(body.user_message, 360) : "";
  if (!userMessage) {
    return NextResponse.json({ error: "user_message is required." }, { status: 400 });
  }

  const context = sanitizeFacetsContext(body.facets_context);
  const history = sanitizeHistory(body.messages);
  const priorMindMap = sanitizeMindMap(body.mind_map);

  const resolution = resolveRequestedStakeholder({
    explicit: requestedRaw,
    userMessage,
    context,
  });
  const summon =
    resolution.kind === "facet"
      ? resolution.facet.stakeholder
      : resolution.kind === "synthetic"
        ? resolution.name
        : null;

  const { prompt, estimatedInputTokens } = buildCompactPrompt({
    turn,
    userMessage,
    context,
    history,
    priorMindMap,
    summon,
    mode: actionMode,
  });

  if (resolution.kind === "off_scope") {
    return NextResponse.json(
      buildOffScopeResponse({
        storyId,
        turn,
        entity: resolution.entity,
        priorMindMap,
        estimatedInputTokens,
      })
    );
  }

  const deterministicFallback = buildDeterministicFallback({
    storyId,
    turn,
    userMessage,
    context,
    priorMindMap,
    estimatedInputTokens,
    resolution,
    mode: actionMode,
  });

  if (!hasGeminiApiKey()) {
    return NextResponse.json(deterministicFallback);
  }

  try {
    const result = await generateWithModelRouter({
      prompt,
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.35,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      responseMimeType: "application/json",
    });
    return NextResponse.json(
      parseLlmDebateJson(result.text, deterministicFallback, result.model, userMessage, summon)
    );
  } catch {
    return NextResponse.json(deterministicFallback);
  }
}
