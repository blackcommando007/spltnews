"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from "chart.js";
import { Line } from "react-chartjs-2";
import { useAuth } from "@/components/AuthProvider";
import {
  fetchAdminTwtwGames,
  isScheduledFuture,
  mapAdminTwtwRecordToEdition,
} from "@/lib/adminGames";
import {
  type CloudGameAttempt,
  fetchUserGameAttempts,
  isValidUuid,
  recordUserGameAttempt,
} from "@/lib/auth";
import { formatPublishedDate, type TwtwEdition } from "@/lib/seed";

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend
);

const STORAGE_KEY = "spltnews_twtw_v1";
const TREND_WINDOW = 10;

interface EditionAttemptRecord {
  edition_id: string;
  week_label: string;
  score: number;
  total: number;
  answers: number[];
  completedAt: string;
}

interface TwtwTrendPoint {
  edition_id: string;
  week_label: string;
  score: number;
  total: number;
  completedAt: string;
}

interface TwtwStatsState {
  played: number;
  currentStreak: number;
  maxStreak: number;
  bestScore: number;
  editions: Record<string, EditionAttemptRecord>;
  trend: TwtwTrendPoint[];
}

const DEFAULT_STATS: TwtwStatsState = {
  played: 0,
  currentStreak: 0,
  maxStreak: 0,
  bestScore: 0,
  editions: {},
  trend: [],
};

function loadLocalTwtwStats(): TwtwStatsState {
  if (typeof window === "undefined") return DEFAULT_STATS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATS;
    const parsed = JSON.parse(raw) as Partial<TwtwStatsState>;
    return {
      played: typeof parsed.played === "number" ? parsed.played : 0,
      currentStreak:
        typeof parsed.currentStreak === "number" ? parsed.currentStreak : 0,
      maxStreak: typeof parsed.maxStreak === "number" ? parsed.maxStreak : 0,
      bestScore: typeof parsed.bestScore === "number" ? parsed.bestScore : 0,
      editions:
        parsed.editions && typeof parsed.editions === "object"
          ? parsed.editions
          : {},
      trend: Array.isArray(parsed.trend)
        ? parsed.trend.slice(-TREND_WINDOW)
        : [],
    };
  } catch {
    return DEFAULT_STATS;
  }
}

function saveLocalTwtwStats(stats: TwtwStatsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

function buildCloudTwtwStats(
  attempts: CloudGameAttempt[],
  editions: TwtwEdition[],
  localEditions: Record<string, EditionAttemptRecord>
): TwtwStatsState {
  const idToEdition = new Map<string, TwtwEdition>();
  for (const ed of editions) {
    if (ed.id) idToEdition.set(ed.id, ed);
  }

  const seenGames = new Set<string>();
  const ordered: CloudGameAttempt[] = [];
  for (const att of attempts) {
    if (!seenGames.has(att.game_id)) {
      seenGames.add(att.game_id);
      ordered.push(att);
    }
  }

  let played = 0;
  let currentStreak = 0;
  let maxStreak = 0;
  let bestScore = 0;
  const editionRecords: Record<string, EditionAttemptRecord> = {};
  const trend: TwtwTrendPoint[] = [];

  for (const att of ordered) {
    played += 1;
    currentStreak += 1;
    maxStreak = Math.max(maxStreak, currentStreak);
    bestScore = Math.max(bestScore, att.score);

    const matchedEd = idToEdition.get(att.game_id);
    const editionKey = matchedEd?.edition_id ?? att.game_id;
    const weekLabel =
      matchedEd?.week_label ??
      (formatPublishedDate(att.completed_at) || `Quiz ${played}`);

    const localMatch = localEditions[editionKey];
    let fallbackAnswers: number[] = [];
    if (matchedEd) {
      fallbackAnswers =
        localMatch && localMatch.answers.length === matchedEd.questions.length
          ? localMatch.answers
          : matchedEd.questions.map((q, idx) =>
              idx < att.score
                ? q.correct_index
                : (q.correct_index + 1) % Math.max(2, q.options.length)
            );
    }

    editionRecords[editionKey] = {
      edition_id: editionKey,
      week_label: weekLabel,
      score: att.score,
      total: att.max_score,
      answers: fallbackAnswers,
      completedAt: att.completed_at,
    };

    trend.push({
      edition_id: editionKey,
      week_label: weekLabel,
      score: att.score,
      total: att.max_score,
      completedAt: att.completed_at,
    });
  }

  return {
    played,
    currentStreak,
    maxStreak,
    bestScore,
    editions: editionRecords,
    trend: trend.slice(-TREND_WINDOW),
  };
}

export function TwtwQuiz({ editions }: { editions: TwtwEdition[] }) {
  const { session, user, isAdmin } = useAuth();

  const [adminEditionsState, setAdminEditionsState] = useState<{
    userId: string | null;
    items: TwtwEdition[];
  }>({ userId: null, items: [] });

  const displayEditions = useMemo(() => {
    if (
      isAdmin &&
      user &&
      adminEditionsState.userId === user.id &&
      adminEditionsState.items.length > 0
    ) {
      return adminEditionsState.items;
    }
    return editions;
  }, [isAdmin, user, adminEditionsState, editions]);

  const [editionIndex, setEditionIndex] = useState(0);
  const safeEditionIndex = Math.min(
    editionIndex,
    Math.max(0, displayEditions.length - 1)
  );
  const edition = displayEditions[safeEditionIndex];

  const [localStats, setLocalStats] = useState<TwtwStatsState>(DEFAULT_STATS);
  const [cloudState, setCloudState] = useState<{
    userId: string | null;
    attempts: CloudGameAttempt[];
  }>({ userId: null, attempts: [] });

  const [draftAnswers, setDraftAnswers] = useState<(number | null)[]>(() =>
    edition ? edition.questions.map(() => null) : []
  );
  const [currentIdx, setCurrentIdx] = useState(0);
  const [draftCompleted, setDraftCompleted] = useState(false);
  const [isPractice, setIsPractice] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setLocalStats(loadLocalTwtwStats());
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!session) return;
    const activeSession = session;
    let cancelled = false;

    async function loadCloud() {
      const rows = await fetchUserGameAttempts(activeSession, "twtw");
      if (cancelled) return;
      setCloudState({ userId: activeSession.user.id, attempts: rows });
    }

    void loadCloud();
    return () => {
      cancelled = true;
    };
  }, [session]);

  useEffect(() => {
    if (!session || !isAdmin) return;
    const activeSession = session;
    let cancelled = false;

    async function loadAdminEditions() {
      const rows = await fetchAdminTwtwGames(activeSession);
      if (cancelled || rows.length === 0) return;
      setAdminEditionsState({
        userId: activeSession.user.id,
        items: rows
          .map(mapAdminTwtwRecordToEdition)
          .filter((ed) => ed.questions.length > 0),
      });
    }

    void loadAdminEditions();
    return () => {
      cancelled = true;
    };
  }, [session, isAdmin]);

  const isCloudReady = Boolean(user && cloudState.userId === user.id);

  const activeStats = useMemo(() => {
    if (isCloudReady) {
      return buildCloudTwtwStats(
        cloudState.attempts,
        displayEditions,
        localStats.editions
      );
    }
    return localStats;
  }, [isCloudReady, cloudState.attempts, displayEditions, localStats]);

  const savedEditionRecord =
    edition && !isPractice
      ? activeStats.editions[edition.edition_id]
      : undefined;

  const hasSavedFullAnswers = Boolean(
    edition &&
      savedEditionRecord &&
      savedEditionRecord.answers.length === edition.questions.length
  );

  const answers: (number | null)[] = useMemo(() => {
    if (!edition) return [];
    if (hasSavedFullAnswers && savedEditionRecord) {
      return savedEditionRecord.answers;
    }
    if (draftAnswers.length === edition.questions.length) {
      return draftAnswers;
    }
    return edition.questions.map(() => null);
  }, [edition, hasSavedFullAnswers, savedEditionRecord, draftAnswers]);

  const completed = hasSavedFullAnswers || draftCompleted;
  const totalQuestions = edition?.questions.length ?? 0;

  const score = useMemo(() => {
    if (!edition) return 0;
    return edition.questions.reduce((acc, q, idx) => {
      return acc + (answers[idx] === q.correct_index ? 1 : 0);
    }, 0);
  }, [edition, answers]);

  const answeredCount = useMemo(
    () => answers.filter((a) => a !== null).length,
    [answers]
  );

  const trendChartData = useMemo(() => {
    const points = activeStats.trend.slice(-TREND_WINDOW);
    const padCount = Math.max(0, TREND_WINDOW - points.length);
    const paddedLabels = [
      ...Array.from({ length: padCount }).map((_, i) => `W-${padCount - i}`),
      ...points.map((pt) => pt.week_label.replace(/^20\d\d\s*·\s*/, "")),
    ];
    const paddedValues: (number | null)[] = [
      ...Array.from({ length: padCount }).map(() => null),
      ...points.map((pt) => pt.score),
    ];

    return {
      labels: paddedLabels,
      datasets: [
        {
          label: "Weekly Score (/10)",
          data: paddedValues,
          borderColor: "#10b981",
          backgroundColor: "rgba(16, 185, 129, 0.16)",
          pointBackgroundColor: "#10b981",
          pointRadius: 4,
          tension: 0.25,
          fill: true,
          spanGaps: true,
        },
      ],
    };
  }, [activeStats.trend]);

  if (!edition) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-6 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900">
        No TWTW weekly quiz edition available yet.
      </div>
    );
  }

  const safeIdx = Math.min(currentIdx, Math.max(0, totalQuestions - 1));
  const activeQuestion = edition.questions[safeIdx];
  const selectedForActive = answers[safeIdx];

  function handleSelectEdition(nextIdx: number) {
    const nextEd = displayEditions[nextIdx];
    setEditionIndex(nextIdx);
    setDraftAnswers(nextEd ? nextEd.questions.map(() => null) : []);
    setCurrentIdx(0);
    setDraftCompleted(false);
    setIsPractice(false);
    setCopied(false);
  }

  function finalizeQuiz(finalAnswers: number[]) {
    const finalScore = edition.questions.reduce(
      (acc, q, idx) => acc + (finalAnswers[idx] === q.correct_index ? 1 : 0),
      0
    );
    setDraftCompleted(true);

    if (isPractice) return;

    setLocalStats((prev) => {
      if (prev.editions[edition.edition_id]) return prev;

      const completedAt = new Date().toISOString();
      const nextStreak = prev.currentStreak + 1;
      const nextTrendPoint: TwtwTrendPoint = {
        edition_id: edition.edition_id,
        week_label: edition.week_label,
        score: finalScore,
        total: edition.questions.length,
        completedAt,
      };
      const filteredTrend = prev.trend.filter(
        (pt) => pt.edition_id !== edition.edition_id
      );
      const nextTrend = [...filteredTrend, nextTrendPoint].slice(-TREND_WINDOW);

      const updated: TwtwStatsState = {
        played: prev.played + 1,
        currentStreak: nextStreak,
        maxStreak: Math.max(prev.maxStreak, nextStreak),
        bestScore: Math.max(prev.bestScore, finalScore),
        editions: {
          ...prev.editions,
          [edition.edition_id]: {
            edition_id: edition.edition_id,
            week_label: edition.week_label,
            score: finalScore,
            total: edition.questions.length,
            answers: finalAnswers,
            completedAt,
          },
        },
        trend: nextTrend,
      };
      saveLocalTwtwStats(updated);
      return updated;
    });

    if (session && isValidUuid(edition.id)) {
      const gameId = edition.id;
      const alreadySynced = cloudState.attempts.some(
        (a) => a.game_id === gameId
      );
      if (!alreadySynced) {
        const total = edition.questions.length;
        const activeUid = session.user.id;
        void recordUserGameAttempt(session, {
          gameType: "twtw",
          gameId,
          score: finalScore,
          maxScore: total,
          mistakes: Math.max(0, total - finalScore),
        }).then((saved) => {
          if (saved) {
            setCloudState((prev) => ({
              userId: activeUid,
              attempts: prev.attempts.some((a) => a.id === saved.id)
                ? prev.attempts
                : [...prev.attempts, saved],
            }));
          }
        });
      }
    }
  }

  function handleSelectOption(optionIdx: number) {
    if (answers[safeIdx] !== null) return;
    const next = [...answers];
    next[safeIdx] = optionIdx;
    setDraftAnswers(next);

    if (next.every((val): val is number => val !== null)) {
      finalizeQuiz(next);
    }
  }

  function handleNextQuestion() {
    if (safeIdx < totalQuestions - 1) {
      setCurrentIdx(safeIdx + 1);
    }
  }

  function handlePrevQuestion() {
    if (safeIdx > 0) {
      setCurrentIdx(safeIdx - 1);
    }
  }

  function handlePracticeReplay() {
    setDraftAnswers(edition.questions.map(() => null));
    setCurrentIdx(0);
    setDraftCompleted(false);
    setIsPractice(true);
    setCopied(false);
  }

  function buildEmojiRow(): string {
    return edition.questions
      .map((q, idx) => (answers[idx] === q.correct_index ? "🟩" : "🟥"))
      .join("");
  }

  function buildShareCardText(): string {
    const emojiRow = buildEmojiRow();
    return [
      `SPLTNEWS TWTW (${edition.week_label}) — ${score}/${totalQuestions}`,
      `${emojiRow}`,
      `Weekly Streak: ${activeStats.currentStreak} · https://spltnews.vercel.app/games/twtw`,
    ].join("\n");
  }

  async function handleCopyScorecard() {
    try {
      await navigator.clipboard.writeText(buildShareCardText());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  }

  const shareTextEncoded = encodeURIComponent(buildShareCardText());
  const whatsappHref = `https://wa.me/?text=${shareTextEncoded}`;
  const xShareHref = `https://x.com/intent/tweet?text=${shareTextEncoded}`;

  return (
    <div className="space-y-6">
      {(displayEditions.length > 1 ||
        (isAdmin &&
          displayEditions.some((ed) => isScheduledFuture(ed.publish_at)))) && (
        <div className="flex flex-wrap items-center gap-2">
          {displayEditions.map((ed, idx) => {
            const scheduledDraft = isAdmin && isScheduledFuture(ed.publish_at);
            return (
              <button
                key={ed.id ?? ed.edition_id}
                type="button"
                onClick={() => handleSelectEdition(idx)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  idx === safeEditionIndex
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "border border-zinc-300 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                }`}
              >
                <span>{ed.week_label}</span>
                {scheduledDraft && (
                  <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold tracking-wide text-zinc-950 uppercase">
                    Scheduled / Draft
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Progress & Question Navigator */}
      <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-mono font-semibold text-zinc-700 dark:text-zinc-200">
            {edition.week_label} · {edition.title}
          </span>
          <span className="font-mono text-zinc-500">
            {answeredCount}/{totalQuestions} answered · Score: {score}/
            {totalQuestions}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-10 gap-1.5">
          {edition.questions.map((q, idx) => {
            const ans = answers[idx];
            const isCurrent = idx === safeIdx;
            let pillClass =
              "border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400";
            if (ans !== null) {
              pillClass =
                ans === q.correct_index
                  ? "border-emerald-400 bg-emerald-100 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  : "border-rose-400 bg-rose-100 text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200";
            }
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => setCurrentIdx(idx)}
                className={`rounded-md border py-1.5 text-center font-mono text-[11px] font-bold transition-all ${pillClass} ${
                  isCurrent ? "ring-2 ring-zinc-900 dark:ring-zinc-100" : ""
                }`}
              >
                {idx + 1}
              </button>
            );
          })}
        </div>

        {isPractice && (
          <p className="mt-2.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            Practice replay active — your saved weekly streak and 10-week trend
            remain intact.
          </p>
        )}
      </div>

      {/* Active Question Card */}
      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
          <span className="font-mono font-semibold text-zinc-700 uppercase dark:text-zinc-300">
            Question {safeIdx + 1} of {totalQuestions}
          </span>
          <div className="flex items-center gap-1.5">
            <span className="rounded bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              {activeQuestion.domain}
            </span>
            <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
              {activeQuestion.region}
            </span>
          </div>
        </div>

        <h2 className="mt-3 text-base leading-snug font-semibold sm:text-lg">
          {activeQuestion.prompt}
        </h2>

        <div className="mt-4 space-y-2.5">
          {activeQuestion.options.map((option, optIdx) => {
            const isLocked = selectedForActive !== null;
            const isSelected = selectedForActive === optIdx;
            const isCorrect = optIdx === activeQuestion.correct_index;

            let optionStyle =
              "border-zinc-200 bg-white text-zinc-900 hover:border-zinc-400 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-100 dark:hover:border-zinc-600";

            if (isLocked) {
              if (isCorrect) {
                optionStyle =
                  "border-emerald-500 bg-emerald-50 text-emerald-950 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-100";
              } else if (isSelected) {
                optionStyle =
                  "border-rose-500 bg-rose-50 text-rose-950 dark:border-rose-600 dark:bg-rose-950/40 dark:text-rose-100";
              } else {
                optionStyle =
                  "border-zinc-200 bg-zinc-50/60 text-zinc-400 dark:border-zinc-800/70 dark:bg-zinc-950/30 dark:text-zinc-500";
              }
            }

            return (
              <button
                key={optIdx}
                type="button"
                disabled={isLocked}
                onClick={() => handleSelectOption(optIdx)}
                className={`flex w-full items-start gap-3 rounded-lg border p-3.5 text-left text-xs leading-relaxed transition-colors sm:text-sm ${optionStyle}`}
              >
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current font-mono text-[11px] font-bold">
                  {String.fromCharCode(65 + optIdx)}
                </span>
                <span className="font-medium">{option}</span>
              </button>
            );
          })}
        </div>

        {/* Instant Explanation & Related Briefing/Facet Link */}
        {selectedForActive !== null && (
          <div
            className={`mt-4 rounded-xl border p-4 text-xs leading-relaxed ${
              selectedForActive === activeQuestion.correct_index
                ? "border-emerald-200 bg-emerald-50/70 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/25 dark:text-emerald-100"
                : "border-amber-200 bg-amber-50/70 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/25 dark:text-amber-100"
            }`}
          >
            <div className="font-semibold tracking-wide uppercase">
              {selectedForActive === activeQuestion.correct_index
                ? "Correct"
                : `Not quite — Option ${String.fromCharCode(
                    65 + activeQuestion.correct_index
                  )} is right`}
            </div>
            <p className="mt-1">{activeQuestion.explanation}</p>
            <p className="mt-2 font-medium">
              Read Context:{" "}
              <Link
                href={activeQuestion.related_href}
                prefetch={false}
                className="underline underline-offset-2 hover:opacity-80"
              >
                {activeQuestion.related_label} →
              </Link>
            </p>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between">
          <button
            type="button"
            onClick={handlePrevQuestion}
            disabled={safeIdx === 0}
            className="rounded-full border border-zinc-300 px-4 py-1.5 text-xs font-semibold hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            ← Previous
          </button>

          {safeIdx < totalQuestions - 1 ? (
            <button
              type="button"
              onClick={handleNextQuestion}
              className="rounded-full bg-zinc-900 px-5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              Next Question →
            </button>
          ) : (
            <span className="font-mono text-xs text-zinc-500">
              {completed ? "Edition Complete" : "Answer all 10 to lock score"}
            </span>
          )}
        </div>
      </section>

      {/* Shareable Scorecard Banner once all 10 are answered */}
      {completed && (
        <section className="rounded-xl border border-zinc-300 bg-white p-5 text-center shadow-xs dark:border-zinc-700 dark:bg-zinc-900">
          <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-900 uppercase dark:bg-emerald-950 dark:text-emerald-300">
            Weekly Scorecard
          </span>
          <h3 className="mt-2 text-2xl font-bold tracking-tight">
            {score} / {totalQuestions}
          </h3>
          <p className="mt-1 font-mono text-sm tracking-widest">
            {buildEmojiRow()}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {score >= 8
              ? "Sharp read across AI policy, Singapore macro, and deal structures."
              : score >= 5
              ? "Solid grasp of the week's briefings — check the linked Facets on any misses."
              : "Review the linked briefings above and run a practice replay!"}
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
            >
              Share on WhatsApp
            </a>
            <a
              href={xShareHref}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              Share on X
            </a>
            <button
              type="button"
              onClick={handleCopyScorecard}
              className="rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              {copied ? "Copied Scorecard!" : "Copy Scorecard"}
            </button>
            <button
              type="button"
              onClick={handlePracticeReplay}
              className="rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Practice Replay
            </button>
          </div>
        </section>
      )}

      {/* Your Stats & 10-Week Trend History */}
      <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
            Your Stats
          </h2>
          <span className="text-[11px] text-zinc-400">
            {user ? (
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                Synced to your account
              </span>
            ) : (
              "Progress saved automatically"
            )}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-2 text-center">
          <div>
            <div className="text-2xl font-bold">{activeStats.played}</div>
            <div className="text-[11px] text-zinc-500">Weeks</div>
          </div>
          <div>
            <div className="text-2xl font-bold">{activeStats.bestScore}/10</div>
            <div className="text-[11px] text-zinc-500">Best</div>
          </div>
          <div>
            <div className="text-2xl font-bold">
              {activeStats.currentStreak}
            </div>
            <div className="text-[11px] text-zinc-500">Streak</div>
          </div>
          <div>
            <div className="text-2xl font-bold">{activeStats.maxStreak}</div>
            <div className="text-[11px] text-zinc-500">Max Streak</div>
          </div>
        </div>

        <div className="mt-5 h-44">
          {activeStats.trend.length > 0 ? (
            <Line
              data={trendChartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                  y: {
                    min: 0,
                    max: 10,
                    ticks: { stepSize: 2, precision: 0 },
                  },
                },
              }}
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-zinc-200 text-xs text-zinc-400 dark:border-zinc-800">
              Complete all 10 questions to plot your 10-week score trend.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
