import { NextResponse } from "next/server";
import {
  generateWithModelRouter,
  getConfiguredModel,
  hasGeminiApiKey,
} from "@/lib/modelRouter";

const MAX_DEBATE_TURNS = 5;
const MAX_INPUT_TOKEN_BUDGET = 800;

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
}

const SYSTEM_INSTRUCTION = [
  "You are The Roundtable Co-STORM Moderator for SPLTNEWS (audience: university students aged 18-25).",
  "Policy:",
  "1. ANTI-SYCOPHANCY: NEVER validate or flatter the user ('Great point!', 'You are right', 'I agree'). Immediately test premises against evidence and competing interests.",
  "2. SOCRATIC + DEVIL'S ADVOCATE: Channel 2 orthogonal stakeholders from the supplied Facets—one Counter-Stakeholder and one Devil's Advocate—to surface concrete trade-offs.",
  "3. GROUNDING: Use ONLY the supplied briefing summary and Facets. Never invent numbers, quotes, or facts.",
  "4. MIND MAP: Maintain a compact JSON mind_map tracking resolved_claims (<=3), open_rebuttals (<=3), and user_stance (<=18 words).",
  "5. Output STRICT JSON matching keys: moderator_reply (max 65 words), stakeholder_voices ([{stakeholder, role: 'counter_stakeholder'|'devils_advocate', response (max 45 words)}], 2 items), socratic_question (max 28 words), mind_map ({resolved_claims, open_rebuttals, user_stance}).",
].join("\n");

const SYCOPHANCY_OPENER_RE =
  /^(?:great\s+point|good\s+point|fair\s+point|you(?:'re|\s+are)\s+(?:absolutely\s+|completely\s+)?right|i\s+(?:completely\s+|totally\s+)?agree|that(?:'s|\s+is)\s+a\s+(?:great|good|valid)\s+(?:point|observation)|absolutely|exactly)[!.,:\s-]*/i;

function stripHtmlAndCollapse(input: string, maxChars: number): string {
  const withoutTags = input.replace(/<[^>]*>/g, " ");
  const collapsed = withoutTags.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, maxChars - 1).trimEnd()}…`;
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

function sanitizeFacetsContext(raw: unknown): DebateFacetsContext {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const headline = stripHtmlAndCollapse(
    typeof obj.headline === "string" ? obj.headline : "SPLTNEWS Briefing",
    120
  );
  // Strictly cap briefing summary well under 500 words (~720 chars / ~180 tokens)
  const summary = stripHtmlAndCollapse(
    typeof obj.summary === "string" ? obj.summary : "",
    720
  );
  const question =
    typeof obj.question === "string"
      ? stripHtmlAndCollapse(obj.question, 140)
      : undefined;

  const rawFacets = Array.isArray(obj.facets) ? obj.facets.slice(0, 4) : [];
  const facets: DebateStakeholderFacetInput[] = rawFacets
    .map((item): DebateStakeholderFacetInput | null => {
      if (!item || typeof item !== "object") return null;
      const f = item as Record<string, unknown>;
      const stakeholder = stripHtmlAndCollapse(
        typeof f.stakeholder === "string" ? f.stakeholder : "Stakeholder",
        60
      );
      const stance_summary = stripHtmlAndCollapse(
        typeof f.stance_summary === "string" ? f.stance_summary : "",
        160
      );
      const key_claim =
        typeof f.key_claim === "string"
          ? stripHtmlAndCollapse(f.key_claim, 140)
          : undefined;
      const counterpoint =
        typeof f.counterpoint === "string"
          ? stripHtmlAndCollapse(f.counterpoint, 140)
          : null;
      return { stakeholder, stance_summary, key_claim, counterpoint };
    })
    .filter((f): f is DebateStakeholderFacetInput => Boolean(f));

  const disagreements = Array.isArray(obj.disagreements)
    ? obj.disagreements
        .filter((d): d is string => typeof d === "string")
        .slice(0, 2)
        .map((d) => stripHtmlAndCollapse(d, 130))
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
    const text = typeof m.text === "string" ? stripHtmlAndCollapse(m.text, 180) : "";
    if (role && text) {
      parsed.push({ role, text });
    }
  }
  // Keep only the most recent 2 messages to prevent context bloat across turns.
  return parsed.slice(-2);
}

function sanitizeMindMap(raw: unknown): DebateMindMap | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const resolved_claims = Array.isArray(obj.resolved_claims)
    ? obj.resolved_claims
        .filter((c): c is string => typeof c === "string")
        .slice(0, 3)
        .map((c) => stripHtmlAndCollapse(c, 110))
    : [];
  const open_rebuttals = Array.isArray(obj.open_rebuttals)
    ? obj.open_rebuttals
        .filter((c): c is string => typeof c === "string")
        .slice(0, 3)
        .map((c) => stripHtmlAndCollapse(c, 110))
    : [];
  const user_stance =
    typeof obj.user_stance === "string"
      ? stripHtmlAndCollapse(obj.user_stance, 110)
      : "Exploring initial trade-offs";
  return { resolved_claims, open_rebuttals, user_stance };
}

function buildCompactPrompt(params: {
  turn: number;
  userMessage: string;
  context: DebateFacetsContext;
  history: DebateHistoryMessage[];
  priorMindMap: DebateMindMap | null;
}): { prompt: string; estimatedInputTokens: number } {
  const { turn, userMessage, context, history, priorMindMap } = params;

  const facetLines = context.facets
    .map((f, idx) => {
      const counter = f.counterpoint ? ` | Rebuttal: ${f.counterpoint}` : "";
      return `F${idx + 1} (${f.stakeholder}): ${f.stance_summary}${counter}`;
    })
    .join("\n");

  const historyLines =
    history.length > 0
      ? history.map((h) => `${h.role === "user" ? "U" : "M"}: ${h.text}`).join("\n")
      : "None";

  const mindMapLine = priorMindMap
    ? JSON.stringify(priorMindMap)
    : '{"resolved_claims":[],"open_rebuttals":[],"user_stance":"Unstated"}';

  let prompt = [
    `Turn: ${turn}/${MAX_DEBATE_TURNS}`,
    `Headline: ${context.headline}`,
    `Briefing: ${context.summary}`,
    `Facets:\n${facetLines || "No stakeholder facets supplied."}`,
    `PriorMindMap: ${mindMapLine}`,
    `RecentTurns:\n${historyLines}`,
    `UserPremise: ${userMessage}`,
  ].join("\n");

  const systemTokens = estimateTokens(SYSTEM_INSTRUCTION);
  const maxPromptChars = Math.max(
    800,
    (MAX_INPUT_TOKEN_BUDGET - systemTokens - 20) * 4
  );
  if (prompt.length > maxPromptChars) {
    prompt = `${prompt.slice(0, maxPromptChars - 1)}…`;
  }

  const estimatedInputTokens = Math.min(
    MAX_INPUT_TOKEN_BUDGET - 1,
    systemTokens + estimateTokens(prompt)
  );

  return { prompt, estimatedInputTokens };
}

function pickOpposingFacets(
  userMessage: string,
  facets: DebateStakeholderFacetInput[],
  turn: number
): {
  counterFacet: DebateStakeholderFacetInput;
  devilFacet: DebateStakeholderFacetInput;
} {
  const fallbackA: DebateStakeholderFacetInput = {
    stakeholder: "Institutional & Regulatory Reviewers",
    stance_summary:
      "Accountability and verifiable audit trails must precede wider deployment or policy loosening.",
    counterpoint:
      "Overly rigid rules can freeze practical efficiency gains and shift activity elsewhere.",
  };
  const fallbackB: DebateStakeholderFacetInput = {
    stakeholder: "Affected Entry-Level & Household Actors",
    stance_summary:
      "Efficiency gains at the top often shift adjustment risks onto students, first-job seekers, or households.",
    counterpoint:
      "Supervised adoption and steady macro anchors can create new oversight roles and price stability.",
  };

  if (facets.length === 0) {
    return { counterFacet: fallbackA, devilFacet: fallbackB };
  }
  if (facets.length === 1) {
    return { counterFacet: facets[0], devilFacet: fallbackB };
  }

  const lowerMsg = userMessage.toLowerCase();
  // Find which facet the user's message aligns with most by lexical overlap, then pick orthogonal ones
  let alignedIdx = 0;
  let bestScore = -1;
  facets.forEach((facet, idx) => {
    const words = `${facet.stakeholder} ${facet.stance_summary}`
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 4);
    let score = 0;
    for (const w of words) {
      if (lowerMsg.includes(w)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      alignedIdx = idx;
    }
  });

  const counterIdx = (alignedIdx + 1 + ((turn - 1) % (facets.length - 1))) % facets.length;
  let devilIdx = (counterIdx + 1) % facets.length;
  if (devilIdx === alignedIdx && facets.length > 2) {
    devilIdx = (devilIdx + 1) % facets.length;
  }

  return {
    counterFacet: facets[counterIdx],
    devilFacet: facets[devilIdx],
  };
}

function buildDeterministicFallback(params: {
  storyId: string;
  turn: number;
  userMessage: string;
  context: DebateFacetsContext;
  priorMindMap: DebateMindMap | null;
  estimatedInputTokens: number;
}): DebateTurnResponse {
  const {
    storyId,
    turn,
    userMessage,
    context,
    priorMindMap,
    estimatedInputTokens,
  } = params;

  const { counterFacet, devilFacet } = pickOpposingFacets(
    userMessage,
    context.facets,
    turn
  );

  const shortPremise = stripHtmlAndCollapse(userMessage, 95);
  const tension =
    context.disagreements?.[turn % Math.max(1, context.disagreements.length)] ??
    counterFacet.counterpoint ??
    "Who absorbs the downside risk when assumptions fail in practice?";

  const moderatorReply =
    turn === MAX_DEBATE_TURNS
      ? `Final turn synthesis: your premise prioritises one side of "${context.headline}", yet leaves unresolved how ${counterFacet.stakeholder.toLowerCase()} and ${devilFacet.stakeholder.toLowerCase()} split accountability when trade-offs bite.`
      : `Your premise leans on a single optimization path, which sidelines a core tension in "${context.headline}": ${counterFacet.stakeholder.toLowerCase()} face direct exposure if those assumptions miss.`;

  const counterResponse = counterFacet.key_claim
    ? `${counterFacet.stance_summary} Specifically: ${counterFacet.key_claim}`
    : counterFacet.stance_summary;

  const devilResponse = devilFacet.counterpoint
    ? `Even if we grant part of your premise, ${devilFacet.stakeholder.toLowerCase()} point to an uncomfortable trade-off: ${devilFacet.counterpoint}`
    : `${devilFacet.stance_summary}`;

  const socraticQuestion =
    turn === MAX_DEBATE_TURNS
      ? `Looking at the completed Mind Map, which concrete safeguard would you accept even if it slows your preferred outcome?`
      : `If ${counterFacet.stakeholder.toLowerCase()} bear the cost of that stance, what measurable safeguard or threshold would falsify your position?`;

  const resolvedBase = priorMindMap?.resolved_claims ?? [];
  const nextResolved = Array.from(
    new Set([
      ...resolvedBase,
      stripHtmlAndCollapse(
        context.facets[0]?.stance_summary ||
          `Multi-stakeholder trade-offs shape ${context.headline}.`,
        105
      ),
    ])
  ).slice(0, 3);

  const rebuttalBase = priorMindMap?.open_rebuttals ?? [];
  const nextRebuttals = Array.from(
    new Set([
      stripHtmlAndCollapse(
        `${counterFacet.stakeholder}: ${tension}`,
        105
      ),
      ...rebuttalBase,
    ])
  ).slice(0, 3);

  return {
    story_id: storyId,
    turn,
    max_turns: MAX_DEBATE_TURNS,
    moderator_reply: stripSycophancyOpener(moderatorReply),
    stakeholder_voices: [
      {
        stakeholder: counterFacet.stakeholder,
        role: "counter_stakeholder",
        response: stripHtmlAndCollapse(counterResponse, 240),
      },
      {
        stakeholder: devilFacet.stakeholder,
        role: "devils_advocate",
        response: stripHtmlAndCollapse(devilResponse, 240),
      },
    ],
    socratic_question: socraticQuestion,
    mind_map: {
      resolved_claims: nextResolved,
      open_rebuttals: nextRebuttals,
      user_stance: `Turn ${turn}: "${shortPremise}"`,
    },
    mode: "fallback",
    model: getConfiguredModel(),
    estimated_input_tokens: estimatedInputTokens,
  };
}

function parseLlmDebateJson(
  rawText: string,
  fallback: DebateTurnResponse,
  modelName: string
): DebateTurnResponse {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;

  const moderatorReply =
    typeof parsed.moderator_reply === "string" && parsed.moderator_reply.trim()
      ? stripSycophancyOpener(
          stripHtmlAndCollapse(parsed.moderator_reply, 360)
        )
      : fallback.moderator_reply;

  const socraticQuestion =
    typeof parsed.socratic_question === "string" &&
    parsed.socratic_question.trim()
      ? stripHtmlAndCollapse(parsed.socratic_question, 200)
      : fallback.socratic_question;

  const rawVoices = Array.isArray(parsed.stakeholder_voices)
    ? parsed.stakeholder_voices
    : [];
  const voices: StakeholderVoice[] = rawVoices
    .slice(0, 3)
    .map((v): StakeholderVoice | null => {
      if (!v || typeof v !== "object") return null;
      const item = v as Record<string, unknown>;
      const stakeholder =
        typeof item.stakeholder === "string" && item.stakeholder.trim()
          ? stripHtmlAndCollapse(item.stakeholder, 70)
          : null;
      const response =
        typeof item.response === "string" && item.response.trim()
          ? stripSycophancyOpener(stripHtmlAndCollapse(item.response, 260))
          : null;
      if (!stakeholder || !response) return null;
      const role =
        item.role === "devils_advocate"
          ? "devils_advocate"
          : "counter_stakeholder";
      return { stakeholder, role, response };
    })
    .filter((v): v is StakeholderVoice => Boolean(v));

  const mindMap = sanitizeMindMap(parsed.mind_map) ?? fallback.mind_map;

  return {
    ...fallback,
    moderator_reply: moderatorReply,
    stakeholder_voices:
      voices.length > 0 ? voices : fallback.stakeholder_voices,
    socratic_question: socraticQuestion,
    mind_map: mindMap,
    mode: "live",
    model: modelName,
  };
}

export async function POST(request: Request) {
  let body: DebateRequestPayload;
  try {
    body = (await request.json()) as DebateRequestPayload;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const storyId =
    typeof body.story_id === "string" && body.story_id.trim()
      ? stripHtmlAndCollapse(body.story_id, 80)
      : "";
  if (!storyId) {
    return NextResponse.json(
      { error: "story_id is required." },
      { status: 400 }
    );
  }

  const turn =
    typeof body.turn === "number" && Number.isInteger(body.turn)
      ? body.turn
      : Number.NaN;
  if (!Number.isInteger(turn) || turn < 1) {
    return NextResponse.json(
      { error: "turn must be an integer >= 1." },
      { status: 400 }
    );
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const priorUserTurnCount = rawMessages.filter(
    (m) =>
      m &&
      typeof m === "object" &&
      (m as Record<string, unknown>).role === "user"
  ).length;

  // Strict 5-turn max cap per article enforced server-side
  if (turn > MAX_DEBATE_TURNS || priorUserTurnCount >= MAX_DEBATE_TURNS) {
    return NextResponse.json(
      {
        error: `Roundtable cap reached: maximum ${MAX_DEBATE_TURNS} turns per article.`,
        max_turns: MAX_DEBATE_TURNS,
      },
      { status: 429 }
    );
  }

  const userMessage =
    typeof body.user_message === "string"
      ? stripHtmlAndCollapse(body.user_message, 360)
      : "";
  if (!userMessage) {
    return NextResponse.json(
      { error: "user_message is required." },
      { status: 400 }
    );
  }

  const context = sanitizeFacetsContext(body.facets_context);
  const history = sanitizeHistory(rawMessages);
  const priorMindMap = sanitizeMindMap(body.mind_map);

  const { prompt, estimatedInputTokens } = buildCompactPrompt({
    turn,
    userMessage,
    context,
    history,
    priorMindMap,
  });

  const deterministicFallback = buildDeterministicFallback({
    storyId,
    turn,
    userMessage,
    context,
    priorMindMap,
    estimatedInputTokens,
  });

  if (!hasGeminiApiKey()) {
    return NextResponse.json(deterministicFallback);
  }

  try {
    const result = await generateWithModelRouter({
      prompt,
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.25,
      maxOutputTokens: 420,
      responseMimeType: "application/json",
    });

    const structured = parseLlmDebateJson(
      result.text,
      deterministicFallback,
      result.model
    );
    return NextResponse.json(structured);
  } catch {
    return NextResponse.json(deterministicFallback);
  }
}
