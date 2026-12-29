"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  DebateFacetsContext,
  DebateHistoryMessage,
  DebateMindMap,
  DebateTurnResponse,
  StakeholderVoice,
} from "@/app/api/debate/route";

const STORAGE_KEY = "spltnews_roundtable_v1";
const MAX_TURNS = 5;

export interface TranscriptExchange {
  turn: number;
  userMessage: string;
  moderatorReply: string;
  stakeholderVoices: StakeholderVoice[];
  socraticQuestion: string;
  mode: "live" | "fallback";
  estimatedInputTokens: number;
}

interface StoredStoryDebate {
  turnsUsed: number;
  exchanges: TranscriptExchange[];
  mindMap: DebateMindMap;
  updatedAt: string;
}

type RoundtableStorageMap = Record<string, StoredStoryDebate>;

const EMPTY_MIND_MAP: DebateMindMap = {
  resolved_claims: [],
  open_rebuttals: [],
  user_stance: "No stance submitted yet — pick a starter or state a premise.",
};

function loadStoryDebate(storyId: string): StoredStoryDebate {
  const empty: StoredStoryDebate = {
    turnsUsed: 0,
    exchanges: [],
    mindMap: EMPTY_MIND_MAP,
    updatedAt: "",
  };
  if (typeof window === "undefined") return empty;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as RoundtableStorageMap;
    const entry = parsed?.[storyId];
    if (!entry || typeof entry !== "object") return empty;

    const exchanges = Array.isArray(entry.exchanges) ? entry.exchanges : [];
    const turnsUsed =
      typeof entry.turnsUsed === "number"
        ? Math.min(MAX_TURNS, Math.max(exchanges.length, entry.turnsUsed))
        : Math.min(MAX_TURNS, exchanges.length);

    return {
      turnsUsed,
      exchanges,
      mindMap:
        entry.mindMap && typeof entry.mindMap === "object"
          ? {
              resolved_claims: Array.isArray(entry.mindMap.resolved_claims)
                ? entry.mindMap.resolved_claims
                : [],
              open_rebuttals: Array.isArray(entry.mindMap.open_rebuttals)
                ? entry.mindMap.open_rebuttals
                : [],
              user_stance:
                typeof entry.mindMap.user_stance === "string"
                  ? entry.mindMap.user_stance
                  : EMPTY_MIND_MAP.user_stance,
            }
          : EMPTY_MIND_MAP,
      updatedAt: typeof entry.updatedAt === "string" ? entry.updatedAt : "",
    };
  } catch {
    return empty;
  }
}

function saveStoryDebate(storyId: string, state: StoredStoryDebate): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const map: RoundtableStorageMap = raw ? (JSON.parse(raw) as RoundtableStorageMap) : {};
    map[storyId] = state;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors in private browsing modes.
  }
}

export function deriveDebateStarters(context: DebateFacetsContext): string[] {
  const starters: string[] = [];

  if (context.facets.length >= 2) {
    const f1 = context.facets[0];
    const f2 = context.facets[1];
    starters.push(
      `Priority should go to ${f1.stakeholder.toLowerCase()}: ${f1.stance_summary}`
    );
    starters.push(
      `We are underestimating the impact on ${f2.stakeholder.toLowerCase()}: ${f2.stance_summary}`
    );
  } else if (context.facets.length === 1) {
    const f1 = context.facets[0];
    starters.push(
      `The strongest case here comes from ${f1.stakeholder.toLowerCase()}: ${f1.stance_summary}`
    );
  }

  if (context.facets.length >= 3) {
    const f3 = context.facets[2];
    starters.push(
      `${f3.stakeholder} have the most practical position: ${f3.stance_summary}`
    );
  } else if (context.disagreements && context.disagreements.length > 0) {
    starters.push(
      `On "${context.disagreements[0]}", faster execution matters more than waiting for perfect oversight.`
    );
  }

  const fallbacks = [
    `Regarding "${context.headline}", rapid adoption benefits outweigh short-term adjustment risks.`,
    `Strict accountability rules should come before scaling up the shift in "${context.headline}".`,
    `Students and entry-level workers bear disproportionate risk in "${context.headline}" compared to incumbents.`,
  ];

  for (const item of fallbacks) {
    if (starters.length >= 3) break;
    starters.push(item);
  }

  return starters.slice(0, 3).map((s) => (s.length > 190 ? `${s.slice(0, 187)}...` : s));
}

export interface RoundtableDrawerProps {
  storyId: string;
  facetsContext: DebateFacetsContext;
}

export function RoundtableDrawer({
  storyId,
  facetsContext,
}: RoundtableDrawerProps) {
  const [isOpen, setIsOpen] = useState(true);
  const [showRawMindMap, setShowRawMindMap] = useState(false);
  const [debateState, setDebateState] = useState<StoredStoryDebate>({
    turnsUsed: 0,
    exchanges: [],
    mindMap: EMPTY_MIND_MAP,
    updatedAt: "",
  });
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const starters = useMemo(
    () => deriveDebateStarters(facetsContext),
    [facetsContext]
  );

  useEffect(() => {
    setDebateState(loadStoryDebate(storyId));
    setDraft("");
    setErrorMsg(null);
  }, [storyId]);

  const turnsRemaining = Math.max(0, MAX_TURNS - debateState.turnsUsed);
  const isCapped = debateState.turnsUsed >= MAX_TURNS;

  async function submitTurn(premiseText: string) {
    const trimmed = premiseText.trim();
    if (!trimmed || loading) return;

    if (debateState.turnsUsed >= MAX_TURNS) {
      setErrorMsg("5-turn cap reached for this article.");
      return;
    }

    const nextTurn = debateState.turnsUsed + 1;
    setLoading(true);
    setErrorMsg(null);

    const compactHistory: DebateHistoryMessage[] = debateState.exchanges
      .slice(-2)
      .flatMap((ex) => [
        { role: "user" as const, text: ex.userMessage },
        { role: "moderator" as const, text: ex.moderatorReply },
      ]);

    try {
      const response = await fetch("/api/debate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          story_id: storyId,
          turn: nextTurn,
          messages: compactHistory,
          user_message: trimmed,
          facets_context: facetsContext,
          mind_map: debateState.mindMap,
        }),
      });

      if (response.status === 429) {
        const cappedState: StoredStoryDebate = {
          ...debateState,
          turnsUsed: MAX_TURNS,
          updatedAt: new Date().toISOString(),
        };
        setDebateState(cappedState);
        saveStoryDebate(storyId, cappedState);
        setErrorMsg("Roundtable 5-turn limit reached for this briefing.");
        return;
      }

      if (!response.ok) {
        const errPayload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errPayload.error || `Debate request failed (${response.status}).`
        );
      }

      const data = (await response.json()) as DebateTurnResponse;

      const newExchange: TranscriptExchange = {
        turn: data.turn,
        userMessage: trimmed,
        moderatorReply: data.moderator_reply,
        stakeholderVoices: data.stakeholder_voices ?? [],
        socraticQuestion: data.socratic_question,
        mode: data.mode,
        estimatedInputTokens: data.estimated_input_tokens,
      };

      const nextState: StoredStoryDebate = {
        turnsUsed: Math.min(MAX_TURNS, data.turn),
        exchanges: [...debateState.exchanges, newExchange],
        mindMap: data.mind_map ?? debateState.mindMap,
        updatedAt: new Date().toISOString(),
      };

      setDebateState(nextState);
      saveStoryDebate(storyId, nextState);
      setDraft("");
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to reach The Roundtable right now."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submitTurn(draft);
  }

  return (
    <section
      aria-label="The Roundtable Co-STORM Debate Room"
      className="rounded-xl border border-zinc-300 bg-white shadow-xs dark:border-zinc-700 dark:bg-zinc-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-zinc-900 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-white dark:bg-zinc-100 dark:text-zinc-900">
              The Roundtable · Co-STORM
            </span>
            <span className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              Anti-Sycophancy · &lt;800 tok/turn
            </span>
          </div>
          <h2 className="text-base font-bold tracking-tight sm:text-lg">
            Stress-Test Your Stance Against Stakeholder Facets
          </h2>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300">
            <span className="font-mono">
              Turn {debateState.turnsUsed}/{MAX_TURNS}
            </span>
            <div className="flex gap-1" aria-hidden="true">
              {Array.from({ length: MAX_TURNS }).map((_, idx) => (
                <span
                  key={idx}
                  className={`h-2 w-2 rounded-full ${
                    idx < debateState.turnsUsed
                      ? "bg-zinc-900 dark:bg-zinc-100"
                      : "bg-zinc-200 dark:bg-zinc-700"
                  }`}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            className="rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {isOpen ? "Hide Drawer" : "Open Drawer"}
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="space-y-5 p-5">
          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            A Socratic Moderator and Devil&apos;s Advocate stakeholders test your
            claim against competing Facets—never validating weak premises. Strict{" "}
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              {MAX_TURNS}-turn cap
            </span>{" "}
            stored locally in your browser.
          </p>

          {/* 3 Pre-Seeded Clickable Debate Starters */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                {debateState.turnsUsed === 0
                  ? "Start With a Stakeholder Premise (1-Click)"
                  : "Or Pivot With Another Facet Premise"}
              </h3>
              <span className="text-[11px] text-zinc-400">
                {turnsRemaining} {turnsRemaining === 1 ? "turn" : "turns"} left
              </span>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              {starters.map((starter, index) => (
                <button
                  key={index}
                  type="button"
                  disabled={isCapped || loading}
                  onClick={() => void submitTurn(starter)}
                  className="flex flex-col justify-between rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-left text-xs leading-snug text-zinc-800 transition-colors hover:border-zinc-400 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-800/80"
                >
                  <span>&ldquo;{starter}&rdquo;</span>
                  <span className="mt-2 font-mono text-[10px] font-semibold uppercase text-zinc-500 dark:text-zinc-400">
                    Starter {index + 1} →
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Debate Transcript */}
          {debateState.exchanges.length > 0 && (
            <div className="space-y-4">
              {debateState.exchanges.map((ex) => (
                <div
                  key={ex.turn}
                  className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/50"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded bg-zinc-200 px-2 py-0.5 font-mono text-[10px] font-semibold text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                      Turn {ex.turn} of {MAX_TURNS} · Your Premise
                    </span>
                    <span className="font-mono text-[10px] text-zinc-400">
                      ~{ex.estimatedInputTokens} in-tokens ·{" "}
                      {ex.mode === "live" ? "Gemini Router" : "Deterministic Co-STORM"}
                    </span>
                  </div>

                  <p className="rounded-lg border border-zinc-200 bg-white p-3 text-xs font-medium leading-relaxed text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
                    {ex.userMessage}
                  </p>

                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-xs dark:border-indigo-900/60 dark:bg-indigo-950/30">
                    <div className="font-mono text-[10px] font-semibold uppercase tracking-wide text-indigo-800 dark:text-indigo-300">
                      Socratic Moderator
                    </div>
                    <p className="mt-1 leading-relaxed text-indigo-950 dark:text-indigo-100">
                      {ex.moderatorReply}
                    </p>
                  </div>

                  {ex.stakeholderVoices.length > 0 && (
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {ex.stakeholderVoices.map((voice, vIdx) => {
                        const isDevil = voice.role === "devils_advocate";
                        return (
                          <div
                            key={`${voice.stakeholder}-${vIdx}`}
                            className={`rounded-lg border p-3 text-xs ${
                              isDevil
                                ? "border-rose-200 bg-rose-50/60 dark:border-rose-900/60 dark:bg-rose-950/25"
                                : "border-amber-200 bg-amber-50/60 dark:border-amber-900/60 dark:bg-amber-950/25"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                                {voice.stakeholder}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                                  isDevil
                                    ? "bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200"
                                    : "bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200"
                                }`}
                              >
                                {isDevil ? "Devil's Advocate" : "Counter-Facet"}
                              </span>
                            </div>
                            <p className="mt-1.5 leading-relaxed text-zinc-800 dark:text-zinc-200">
                              {voice.response}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      Socratic Challenge:{" "}
                    </span>
                    <span className="text-zinc-700 dark:text-zinc-300">
                      {ex.socraticQuestion}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Compact Co-STORM Mind Map */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-300">
                Co-STORM Debate Mind Map
              </h3>
              <button
                type="button"
                onClick={() => setShowRawMindMap((prev) => !prev)}
                className="font-mono text-[11px] font-medium text-zinc-500 underline underline-offset-2 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                {showRawMindMap ? "Structured View" : "Inspect JSON"}
              </button>
            </div>

            {showRawMindMap ? (
              <pre className="mt-2.5 overflow-x-auto rounded-lg border border-zinc-200 bg-white p-3 font-mono text-[11px] leading-relaxed text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
                {JSON.stringify(debateState.mindMap, null, 2)}
              </pre>
            ) : (
              <div className="mt-2.5 space-y-2.5 text-xs">
                <div>
                  <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                    Current User Stance:{" "}
                  </span>
                  <span className="text-zinc-600 dark:text-zinc-400">
                    {debateState.mindMap.user_stance}
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-zinc-200 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-900">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                      Grounded / Resolved Claims
                    </div>
                    {debateState.mindMap.resolved_claims.length === 0 ? (
                      <p className="mt-1 text-[11px] text-zinc-400">
                        Populates after Turn 1.
                      </p>
                    ) : (
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-[11px] text-zinc-700 dark:text-zinc-300">
                        {debateState.mindMap.resolved_claims.map((claim, i) => (
                          <li key={i}>{claim}</li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-lg border border-zinc-200 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-900">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-400">
                      Open Rebuttals & Trade-Offs
                    </div>
                    {debateState.mindMap.open_rebuttals.length === 0 ? (
                      <p className="mt-1 text-[11px] text-zinc-400">
                        Unanswered stakeholder counter-claims appear here.
                      </p>
                    ) : (
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-[11px] text-zinc-700 dark:text-zinc-300">
                        {debateState.mindMap.open_rebuttals.map((reb, i) => (
                          <li key={i}>{reb}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Input or 5-Turn Cap Banner */}
          {isCapped ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50/80 p-3.5 text-xs text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-100">
              <div className="font-semibold">
                5-Turn Roundtable Cap Reached for This Story
              </div>
              <p className="mt-1 leading-relaxed">
                SPLTNEWS caps each article debate at {MAX_TURNS} turns to prevent
                endless sycophantic loops and keep you anchored to verified
                stakeholder trade-offs. Review your Mind Map above or inspect the
                cited source chunks below.
              </p>
            </div>
          ) : (
            <form onSubmit={handleFormSubmit} className="space-y-2">
              <label
                htmlFor={`roundtable-input-${storyId}`}
                className="block text-[11px] font-semibold uppercase tracking-wide text-zinc-500"
              >
                Defend or Refine Your Position (Turn {debateState.turnsUsed + 1} of{" "}
                {MAX_TURNS})
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id={`roundtable-input-${storyId}`}
                  type="text"
                  maxLength={320}
                  value={draft}
                  disabled={loading}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="State a concrete claim or answer the Socratic challenge..."
                  className="flex-1 rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-300"
                />
                <button
                  type="submit"
                  disabled={loading || draft.trim().length === 0}
                  className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
                >
                  {loading ? "Challenging…" : "Challenge Premise"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
