"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DebateActionMode,
  DebateFacetsContext,
  DebateHistoryMessage,
  DebateMindMap,
  DebateTurnResponse,
  DebateVerdict,
  StakeholderVoice,
} from "@/app/api/debate/route";
import { MAX_DEBATE_TURNS, formatStakeholderName } from "@/lib/stakeholders";

const STORAGE_KEY = "spltnews_roundtable_v1";
const OPEN_DEBATE_EVENT = "spltnews-open-debate-room";
export const DEBATE_ROOM_HASH_ID = "roundtable-debate-room";
const MAX_TURNS = MAX_DEBATE_TURNS;

const ACTION_BUTTONS: {
  mode: DebateActionMode;
  label: string;
  message: string;
}[] = [
  {
    mode: "steelman",
    label: "Steelman them",
    message: "Give me the strongest case for the other side.",
  },
  {
    mode: "demand_proof",
    label: "Demand proof",
    message: "What is the weakest claim here, and what proves it?",
  },
  {
    mode: "pick_side",
    label: "Pick a side",
    message: "Make two stakeholders clash and make me choose.",
  },
];

export interface TranscriptExchange {
  turn: number;
  userMessage: string;
  moderatorReply: string;
  stakeholderVoices: StakeholderVoice[];
  socraticQuestion: string;
}

interface StoredStoryDebate {
  turnsUsed: number;
  exchanges: TranscriptExchange[];
  mindMap: DebateMindMap;
  updatedAt: string;
  verdict?: DebateVerdict | null;
}

type RoundtableStorageMap = Record<string, StoredStoryDebate>;

const EMPTY_MIND_MAP: DebateMindMap = {
  resolved_claims: [],
  open_rebuttals: [],
  user_stance: "",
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
                  : "",
            }
          : EMPTY_MIND_MAP,
      updatedAt: typeof entry.updatedAt === "string" ? entry.updatedAt : "",
      verdict:
        entry.verdict && typeof entry.verdict === "object" ? entry.verdict : null,
    };
  } catch {
    return empty;
  }
}

function saveStoryDebate(storyId: string, state: StoredStoryDebate): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const map: RoundtableStorageMap = raw
      ? (JSON.parse(raw) as RoundtableStorageMap)
      : {};
    map[storyId] = state;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors in private browsing modes.
  }
}

function firstSentence(text: string): string {
  const match = text.trim().match(/^[^.!?]+[.!?]/);
  return (match ? match[0] : text).trim();
}

function getAvatarInitials(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0 && w.toLowerCase() !== "and");
  if (words.length === 0) return "S";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

interface PersonaStyle {
  avatarClass: string;
  nameClass: string;
  bubbleClass: string;
}

const PERSONA_PALETTE: PersonaStyle[] = [
  {
    avatarClass:
      "bg-amber-100 text-amber-900 border-amber-300/80 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-800",
    nameClass: "text-amber-800 dark:text-amber-300",
    bubbleClass:
      "border-amber-200/90 bg-amber-50/55 text-zinc-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-zinc-100",
  },
  {
    avatarClass:
      "bg-emerald-100 text-emerald-900 border-emerald-300/80 dark:bg-emerald-950 dark:text-emerald-200 dark:border-emerald-800",
    nameClass: "text-emerald-800 dark:text-emerald-300",
    bubbleClass:
      "border-emerald-200/90 bg-emerald-50/55 text-zinc-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-zinc-100",
  },
  {
    avatarClass:
      "bg-sky-100 text-sky-900 border-sky-300/80 dark:bg-sky-950 dark:text-sky-200 dark:border-sky-800",
    nameClass: "text-sky-800 dark:text-sky-300",
    bubbleClass:
      "border-sky-200/90 bg-sky-50/55 text-zinc-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-zinc-100",
  },
  {
    avatarClass:
      "bg-rose-100 text-rose-900 border-rose-300/80 dark:bg-rose-950 dark:text-rose-200 dark:border-rose-800",
    nameClass: "text-rose-800 dark:text-rose-300",
    bubbleClass:
      "border-rose-200/90 bg-rose-50/55 text-zinc-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-zinc-100",
  },
];

function getPersonaStyle(label: string): PersonaStyle {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return PERSONA_PALETTE[hash % PERSONA_PALETTE.length];
}

export function deriveDebateStarters(context: DebateFacetsContext): string[] {
  const starters: string[] = [];

  if (context.facets.length >= 2) {
    const f1 = context.facets[0];
    const f2 = context.facets[1];
    starters.push(
      `${formatStakeholderName(f1.stakeholder)} have the stronger case here.`
    );
    starters.push(
      `We are not giving ${formatStakeholderName(f2.stakeholder)} enough weight.`
    );
  } else if (context.facets.length === 1) {
    const f1 = context.facets[0];
    starters.push(
      `${formatStakeholderName(f1.stakeholder)} make the most compelling argument.`
    );
  }

  if (context.facets.length >= 3) {
    const f3 = context.facets[2];
    starters.push(
      `${formatStakeholderName(f3.stakeholder)} have the most realistic view.`
    );
  } else if (context.disagreements && context.disagreements.length > 0) {
    starters.push(
      `On this point, moving quickly matters more than waiting: ${firstSentence(context.disagreements[0])}`
    );
  }

  const fallbacks = [
    `Faster execution on "${context.headline}" outweighs the short-term adjustment costs.`,
    `Clear accountability rules should come before scaling up "${context.headline}".`,
    `Students and early-career entrants carry the sharpest downside risk in "${context.headline}".`,
  ];

  for (const item of fallbacks) {
    if (starters.length >= 3) break;
    starters.push(item);
  }

  return starters.slice(0, 3);
}

export function triggerOpenDebateRoom(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(OPEN_DEBATE_EVENT));
  const target = document.getElementById(DEBATE_ROOM_HASH_ID);
  if (target) {
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  if (window.location.hash !== `#${DEBATE_ROOM_HASH_ID}`) {
    window.history.replaceState(null, "", `#${DEBATE_ROOM_HASH_ID}`);
  }
}

export function OpenDebateLink({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={`#${DEBATE_ROOM_HASH_ID}`}
      onClick={(e) => {
        e.preventDefault();
        triggerOpenDebateRoom();
      }}
      className={className}
    >
      {children}
    </a>
  );
}

export function JoinDebateCtaBanner({
  stakeholders,
}: {
  stakeholders?: string[];
}) {
  const previewVoices = (stakeholders ?? [])
    .slice(0, 3)
    .map(formatStakeholderName);

  return (
    <div className="flex flex-col justify-between gap-3.5 rounded-2xl border border-indigo-200/90 bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 p-4 text-white shadow-sm sm:flex-row sm:items-center sm:px-6 sm:py-4 dark:border-indigo-800/70">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/25 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-200 ring-1 ring-indigo-400/30">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-emerald-400"
            />
            6-Turn Live Newsroom Chat
          </span>
          {previewVoices.length > 0 && (
            <span className="text-xs text-slate-300">
              With Moderator &amp; {previewVoices.join(", ")}
            </span>
          )}
        </div>
        <p className="text-sm font-medium text-slate-100">
          Where do you stand? Test your take against competing stakeholders in
          under two minutes.
        </p>
      </div>

      <a
        href={`#${DEBATE_ROOM_HASH_ID}`}
        onClick={(e) => {
          e.preventDefault();
          triggerOpenDebateRoom();
        }}
        className="inline-flex shrink-0 items-center justify-center rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-slate-950 shadow-xs transition-transform hover:bg-indigo-50 active:scale-[0.99]"
      >
        Join the Debate — Challenge This Story →
      </a>
    </div>
  );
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
  const [showKeyPoints, setShowKeyPoints] = useState(false);
  const [debateState, setDebateState] = useState<StoredStoryDebate>({
    turnsUsed: 0,
    exchanges: [],
    mindMap: EMPTY_MIND_MAP,
    updatedAt: "",
  });
  const [draft, setDraft] = useState("");
  const [pendingUserMsg, setPendingUserMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const starters = useMemo(
    () => deriveDebateStarters(facetsContext),
    [facetsContext]
  );

  const activeParticipants = useMemo(() => {
    const names = facetsContext.facets
      .slice(0, 4)
      .map((f) => formatStakeholderName(f.stakeholder));
    return Array.from(new Set(names));
  }, [facetsContext]);

  const keyPointsCovered = useMemo(() => {
    const combined = [
      ...debateState.mindMap.resolved_claims,
      ...debateState.mindMap.open_rebuttals,
    ]
      .map((item) => item.trim())
      .filter(Boolean);
    return Array.from(new Set(combined)).slice(0, 5);
  }, [debateState.mindMap]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setDebateState(loadStoryDebate(storyId));
      setDraft("");
      setPendingUserMsg(null);
      setErrorMsg(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [storyId]);

  useEffect(() => {
    function handleOpenRequest() {
      setIsOpen(true);
      window.setTimeout(() => {
        inputRef.current?.focus({ preventScroll: true });
      }, 320);
    }

    function handleHashCheck() {
      if (window.location.hash === `#${DEBATE_ROOM_HASH_ID}`) {
        setIsOpen(true);
      }
    }

    handleHashCheck();
    window.addEventListener(OPEN_DEBATE_EVENT, handleOpenRequest);
    window.addEventListener("hashchange", handleHashCheck);
    return () => {
      window.removeEventListener(OPEN_DEBATE_EVENT, handleOpenRequest);
      window.removeEventListener("hashchange", handleHashCheck);
    };
  }, []);

  function scrollThreadToBottom() {
    window.requestAnimationFrame(() => {
      threadEndRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    });
  }

  const isCapped = debateState.turnsUsed >= MAX_TURNS;

  const stakeholderPills = useMemo(() => {
    const seen = new Set<string>();
    return facetsContext.facets
      .map((f) => ({ raw: f.stakeholder, label: formatStakeholderName(f.stakeholder) }))
      .filter((p) => {
        if (seen.has(p.label)) return false;
        seen.add(p.label);
        return true;
      });
  }, [facetsContext]);

  async function submitTurn(
    premiseText: string,
    opts: { requestedStakeholder?: string; actionMode?: DebateActionMode } = {}
  ) {
    const trimmed = premiseText.trim();
    if (!trimmed || loading) return;

    if (debateState.turnsUsed >= MAX_TURNS) {
      setErrorMsg(`You have completed all ${MAX_TURNS} turns for this story.`);
      return;
    }

    const nextTurn = debateState.turnsUsed + 1;
    setLoading(true);
    setPendingUserMsg(trimmed);
    setDraft("");
    setErrorMsg(null);
    scrollThreadToBottom();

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
          ...(opts.requestedStakeholder
            ? { requested_stakeholder: opts.requestedStakeholder }
            : {}),
          ...(opts.actionMode ? { action_mode: opts.actionMode } : {}),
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
        setErrorMsg(`All ${MAX_TURNS} turns have been used for this story.`);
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
      };

      const countsTowardCap = data.counts_toward_cap !== false;
      const nextState: StoredStoryDebate = {
        turnsUsed: countsTowardCap
          ? Math.min(MAX_TURNS, data.turn)
          : debateState.turnsUsed,
        exchanges: [...debateState.exchanges, newExchange],
        mindMap: data.mind_map ?? debateState.mindMap,
        updatedAt: new Date().toISOString(),
        verdict: data.verdict ?? debateState.verdict ?? null,
      };

      setDebateState(nextState);
      saveStoryDebate(storyId, nextState);
      scrollThreadToBottom();
    } catch (err) {
      setDraft(trimmed);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to reach the debate room right now."
      );
    } finally {
      setPendingUserMsg(null);
      setLoading(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submitTurn(draft);
  }

  function summonStakeholder(pill: { raw: string; label: string }) {
    const text = draft.trim() || `Over to ${pill.label}: where do you stand on this?`;
    void submitTurn(text, { requestedStakeholder: pill.raw });
  }

  function runActionMode(btn: (typeof ACTION_BUTTONS)[number]) {
    void submitTurn(draft.trim() || btn.message, { actionMode: btn.mode });
  }

  const [copied, setCopied] = useState(false);
  async function copyVerdict() {
    const v = debateState.verdict;
    if (!v) return;
    const text = [
      `My SPLTNEWS Roundtable verdict: ${v.badge}`,
      `Story: ${facetsContext.headline}`,
      `Strongest point: ${v.strongest_point}`,
      `Blind spot: ${v.blind_spot}`,
      `Stance: ${v.stance_shift}`,
    ].join("\n");
    try {
      if (navigator.share) {
        await navigator.share({ title: "SPLTNEWS Roundtable verdict", text });
      } else {
        await navigator.clipboard.writeText(text);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // User dismissed the share sheet or clipboard unavailable.
    }
  }

  const openingPrompt =
    facetsContext.question ||
    `Where do you come down on "${facetsContext.headline}" — and whose trade-off matters most?`;

  return (
    <section
      id={DEBATE_ROOM_HASH_ID}
      aria-label="The Roundtable Debate Room"
      className="scroll-mt-20 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
    >
      {/* Chat Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50/90 px-4 py-3.5 sm:px-5 dark:border-zinc-800 dark:bg-zinc-900/90">
        <div className="flex items-center gap-3">
          <div className="flex -space-x-1.5" aria-hidden="true">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-slate-800 text-[11px] font-bold text-white dark:border-zinc-900 dark:bg-slate-700">
              M
            </span>
            {activeParticipants.slice(0, 2).map((name) => {
              const style = getPersonaStyle(name);
              return (
                <span
                  key={name}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-white text-[10px] font-bold dark:border-zinc-900 ${style.avatarClass}`}
                >
                  {getAvatarInitials(name)}
                </span>
              );
            })}
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold tracking-tight text-zinc-950 sm:text-lg dark:text-zinc-50">
                The Roundtable
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                />
                Debate Room
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Moderator
              {activeParticipants.length > 0
                ? ` · ${activeParticipants.slice(0, 3).join(" · ")}`
                : " · Stakeholder Voices"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            {debateState.turnsUsed} of {MAX_TURNS} turns
          </span>

          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            {isOpen ? "Hide" : "Open Chat"}
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="flex flex-col">
          {/* Chat Messages Thread */}
          <div className="max-h-[560px] space-y-4 overflow-y-auto bg-zinc-50/50 px-4 py-5 sm:px-6 dark:bg-zinc-950/40">
            {/* Opening Moderator Bubble */}
            <div className="flex items-start gap-2.5">
              <span
                aria-hidden="true"
                className="mt-4 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[11px] font-bold text-white dark:bg-slate-700"
              >
                M
              </span>
              <div className="max-w-[85%] sm:max-w-[78%]">
                <div className="mb-1 pl-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Moderator
                </div>
                <div className="rounded-2xl rounded-tl-sm bg-slate-800 px-4 py-2.5 text-[13px] leading-relaxed text-slate-50 shadow-2xs dark:bg-slate-800/95">
                  {openingPrompt}
                </div>
              </div>
            </div>

            {/* 3 Clickable Conversation-Starter Chips on an Empty Chat */}
            {debateState.exchanges.length === 0 && !loading && (
              <div className="pl-9 sm:pl-10">
                <div className="mb-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Tap a take to jump in, or type your own below:
                </div>
                <div className="flex flex-col gap-2">
                  {starters.map((starter, index) => (
                    <button
                      key={index}
                      type="button"
                      disabled={isCapped || loading}
                      onClick={() => void submitTurn(starter)}
                      className="group w-fit max-w-full rounded-2xl rounded-br-sm border border-indigo-200/90 bg-white px-3.5 py-2.5 text-left text-xs leading-relaxed text-zinc-800 shadow-2xs transition-all hover:border-indigo-400 hover:bg-indigo-50/60 disabled:cursor-not-allowed disabled:opacity-45 dark:border-indigo-900/70 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-600 dark:hover:bg-indigo-950/40"
                    >
                      <span>{starter}</span>
                      <span className="ml-2 inline-block font-semibold text-indigo-600 transition-transform group-hover:translate-x-0.5 dark:text-indigo-400">
                        Send →
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Chat Exchanges */}
            {debateState.exchanges.map((ex, exIdx) => (
              <div key={`${ex.turn}-${exIdx}`} className="space-y-3.5">
                {/* Right Side: User Message Bubble */}
                <div className="flex flex-col items-end">
                  <div className="mb-1 pr-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                    You
                  </div>
                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-indigo-600 px-4 py-2.5 text-[13px] leading-relaxed text-white shadow-2xs sm:max-w-[75%] dark:bg-indigo-500">
                    {ex.userMessage}
                  </div>
                </div>

                {/* Left Side: Moderator Reply Bubble */}
                <div className="flex items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-4 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[11px] font-bold text-white dark:bg-slate-700"
                  >
                    M
                  </span>
                  <div className="max-w-[85%] sm:max-w-[78%]">
                    <div className="mb-1 pl-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Moderator
                    </div>
                    <div className="rounded-2xl rounded-tl-sm bg-slate-800 px-4 py-2.5 text-[13px] leading-relaxed text-slate-50 shadow-2xs dark:bg-slate-800/95">
                      {ex.moderatorReply}
                    </div>
                  </div>
                </div>

                {/* Left Side: Stakeholder Persona Bubbles */}
                {ex.stakeholderVoices.map((voice, vIdx) => {
                  const displayName = formatStakeholderName(voice.stakeholder);
                  const style = getPersonaStyle(displayName);
                  return (
                    <div
                      key={`${voice.stakeholder}-${vIdx}`}
                      className="flex items-start gap-2.5"
                    >
                      <span
                        aria-hidden="true"
                        className={`mt-4 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${style.avatarClass}`}
                      >
                        {getAvatarInitials(displayName)}
                      </span>
                      <div className="max-w-[85%] sm:max-w-[78%]">
                        <div
                          className={`mb-1 pl-1 text-[11px] font-semibold ${style.nameClass}`}
                        >
                          {displayName}
                        </div>
                        <div
                          className={`rounded-2xl rounded-tl-sm border px-4 py-2.5 text-[13px] leading-relaxed shadow-2xs ${style.bubbleClass}`}
                        >
                          {voice.response}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Left Side: Natural Follow-up Question from Moderator */}
                {ex.socraticQuestion && (
                  <div className="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className="mt-4 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[11px] font-bold text-white dark:bg-slate-700"
                    >
                      M
                    </span>
                    <div className="max-w-[85%] sm:max-w-[78%]">
                      <div className="mb-1 pl-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        Moderator
                      </div>
                      <div className="rounded-2xl rounded-tl-sm bg-slate-800 px-4 py-2.5 text-[13px] leading-relaxed font-medium text-slate-50 shadow-2xs dark:bg-slate-800/95">
                        {ex.socraticQuestion}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {/* Optimistic Pending User Message + Typing Bubble */}
            {loading && pendingUserMsg && (
              <div className="space-y-3.5">
                <div className="flex flex-col items-end">
                  <div className="mb-1 pr-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                    You
                  </div>
                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-indigo-600 px-4 py-2.5 text-[13px] leading-relaxed text-white shadow-2xs sm:max-w-[75%] dark:bg-indigo-500">
                    {pendingUserMsg}
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-4 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[11px] font-bold text-white dark:bg-slate-700"
                  >
                    M
                  </span>
                  <div>
                    <div className="mb-1 pl-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Moderator &amp; Stakeholders
                    </div>
                    <div className="inline-flex items-center gap-1.5 rounded-2xl rounded-tl-sm bg-slate-800 px-4 py-3 text-xs text-slate-200 dark:bg-slate-800/95">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-300" />
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-300 [animation-delay:150ms]" />
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-300 [animation-delay:300ms]" />
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div ref={threadEndRef} />

            {/* End-of-Debate Verdict Card */}
            {debateState.verdict && isCapped && (
              <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-white to-indigo-50/70 p-4 shadow-xs sm:p-5 dark:border-indigo-900/70 dark:from-zinc-900 dark:to-indigo-950/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-bold tracking-wider text-indigo-700 uppercase dark:text-indigo-300">
                    Debate Verdict
                  </div>
                  <span className="rounded-full bg-indigo-600 px-3 py-1 text-xs font-bold text-white dark:bg-indigo-500">
                    {debateState.verdict.badge}
                  </span>
                </div>
                <dl className="mt-3 space-y-2.5 text-[13px] leading-relaxed text-zinc-800 dark:text-zinc-200">
                  <div>
                    <dt className="text-[11px] font-semibold text-zinc-500 uppercase dark:text-zinc-400">
                      Strongest point
                    </dt>
                    <dd>{debateState.verdict.strongest_point}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold text-zinc-500 uppercase dark:text-zinc-400">
                      Blind spot
                    </dt>
                    <dd>{debateState.verdict.blind_spot}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold text-zinc-500 uppercase dark:text-zinc-400">
                      Stance shift
                    </dt>
                    <dd>{debateState.verdict.stance_shift}</dd>
                  </div>
                </dl>
                <button
                  type="button"
                  onClick={() => void copyVerdict()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
                >
                  {copied ? "Copied" : "Copy / Share"}
                </button>
              </div>
            )}
          </div>

          {/* Optional Collapsible "Key Points Covered" Pill Bar */}
          {keyPointsCovered.length > 0 && (
            <div className="border-t border-zinc-200/80 bg-zinc-50/90 px-4 py-2.5 sm:px-5 dark:border-zinc-800 dark:bg-zinc-900/80">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowKeyPoints((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-600 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white"
                >
                  <span>Key Points Covered ({keyPointsCovered.length})</span>
                  <span aria-hidden="true" className="text-[10px]">
                    {showKeyPoints ? "▴" : "▾"}
                  </span>
                </button>

                {!showKeyPoints && (
                  <div className="hidden truncate text-[11px] text-zinc-500 sm:block dark:text-zinc-400">
                    {keyPointsCovered[0]}
                  </div>
                )}
              </div>

              {showKeyPoints && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {keyPointsCovered.map((point, idx) => (
                    <span
                      key={idx}
                      className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] leading-snug text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                      {point}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="border-t border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-900 sm:px-5 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Sticky-Style Bottom Chat Input Bar */}
          <div className="border-t border-zinc-200 bg-white px-4 py-3 sm:px-5 dark:border-zinc-800 dark:bg-zinc-900">
            {isCapped ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300">
                <span>
                  <strong className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {MAX_TURNS} of {MAX_TURNS} turns complete.
                  </strong>{" "}
                  Each story debate wraps at {MAX_TURNS} turns to keep arguments tight
                  and grounded in reporting.
                </span>
                <span className="font-medium text-zinc-400">
                  {MAX_TURNS} of {MAX_TURNS} turns
                </span>
              </div>
            ) : (
              <form onSubmit={handleFormSubmit} className="space-y-1.5">
                {stakeholderPills.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pb-1">
                    <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Summon:
                    </span>
                    {stakeholderPills.map((pill) => (
                      <button
                        key={pill.label}
                        type="button"
                        disabled={loading}
                        onClick={() => summonStakeholder(pill)}
                        className="rounded-full border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-700 transition-colors hover:border-indigo-400 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-indigo-950/40"
                      >
                        + {pill.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-1.5 pb-1">
                  {ACTION_BUTTONS.map((btn) => (
                    <button
                      key={btn.mode}
                      type="button"
                      disabled={loading}
                      onClick={() => runActionMode(btn)}
                      className="rounded-full bg-zinc-900 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={inputRef}
                    id={`roundtable-input-${storyId}`}
                    type="text"
                    maxLength={320}
                    value={draft}
                    disabled={loading}
                    onChange={(e) => setDraft(e.target.value)}
                    aria-label="Reply to Moderator or challenge a point"
                    placeholder="Reply to Moderator or challenge a point..."
                    className="flex-1 rounded-full border border-zinc-300 bg-zinc-50 px-4 py-2.5 text-xs text-zinc-900 placeholder:text-zinc-400 transition-colors focus:border-indigo-500 focus:bg-white focus:outline-none disabled:opacity-50 sm:text-[13px] dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-indigo-400 dark:focus:bg-zinc-950"
                  />
                  <button
                    type="submit"
                    disabled={loading || draft.trim().length === 0}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-indigo-500 dark:hover:bg-indigo-400"
                  >
                    <span>{loading ? "Sending…" : "Send"}</span>
                    <svg
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    >
                      <path
                        d="M2.5 8h10.5M9 4l4 4-4 4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </div>

                <div className="flex items-center justify-between px-2 text-[11px] text-zinc-400 dark:text-zinc-500">
                  <span>
                    {debateState.turnsUsed === 0
                      ? "Challenge any angle — stakeholders push back with real trade-offs"
                      : " Saved in your browser"}
                  </span>
                  <span>
                    {debateState.turnsUsed} of {MAX_TURNS} turns
                  </span>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
