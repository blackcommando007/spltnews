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
import type { TwtwEdition } from "@/lib/seed";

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

function loadTwtwStats(): TwtwStatsState {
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

function saveTwtwStats(stats: TwtwStatsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

export function TwtwQuiz({ editions }: { editions: TwtwEdition[] }) {
  const [editionIndex, setEditionIndex] = useState(0);
  const edition = editions[editionIndex];

  const [stats, setStats] = useState<TwtwStatsState>(DEFAULT_STATS);
  const [answers, setAnswers] = useState<(number | null)[]>(() =>
    edition ? edition.questions.map(() => null) : []
  );
  const [currentIdx, setCurrentIdx] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [isPractice, setIsPractice] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!edition) return;
    const loaded = loadTwtwStats();
    setStats(loaded);
    const saved = loaded.editions[edition.edition_id];
    if (saved && saved.answers.length === edition.questions.length) {
      setAnswers(saved.answers);
      setCurrentIdx(edition.questions.length - 1);
      setCompleted(true);
      setIsPractice(false);
    } else {
      setAnswers(edition.questions.map(() => null));
      setCurrentIdx(0);
      setCompleted(false);
      setIsPractice(false);
    }
    setCopied(false);
  }, [edition]);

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
    const points = stats.trend.slice(-TREND_WINDOW);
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
  }, [stats.trend]);

  if (!edition) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-6 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900">
        No TWTW weekly quiz edition available yet.
      </div>
    );
  }

  const activeQuestion = edition.questions[currentIdx];
  const selectedForActive = answers[currentIdx];

  function finalizeQuiz(finalAnswers: number[]) {
    const finalScore = edition.questions.reduce(
      (acc, q, idx) => acc + (finalAnswers[idx] === q.correct_index ? 1 : 0),
      0
    );
    setCompleted(true);

    if (isPractice) return;

    setStats((prev) => {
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
      saveTwtwStats(updated);
      return updated;
    });
  }

  function handleSelectOption(optionIdx: number) {
    if (answers[currentIdx] !== null) return;
    const next = [...answers];
    next[currentIdx] = optionIdx;
    setAnswers(next);

    if (next.every((val): val is number => val !== null)) {
      finalizeQuiz(next);
    }
  }

  function handleNextQuestion() {
    if (currentIdx < totalQuestions - 1) {
      setCurrentIdx((prev) => prev + 1);
    }
  }

  function handlePrevQuestion() {
    if (currentIdx > 0) {
      setCurrentIdx((prev) => prev - 1);
    }
  }

  function handlePracticeReplay() {
    setAnswers(edition.questions.map(() => null));
    setCurrentIdx(0);
    setCompleted(false);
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
      `Weekly Streak: ${stats.currentStreak} | Play free: https://spltnews.vercel.app/games/twtw`,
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
      {editions.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          {editions.map((ed, idx) => (
            <button
              key={ed.edition_id}
              type="button"
              onClick={() => setEditionIndex(idx)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                idx === editionIndex
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "border border-zinc-300 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              }`}
            >
              {ed.week_label}
            </button>
          ))}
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
            const isCurrent = idx === currentIdx;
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
          <span className="font-mono font-semibold uppercase text-zinc-700 dark:text-zinc-300">
            Question {currentIdx + 1} of {totalQuestions}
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

        <h2 className="mt-3 text-base font-semibold leading-snug sm:text-lg">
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
            <div className="font-semibold uppercase tracking-wide">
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
            disabled={currentIdx === 0}
            className="rounded-full border border-zinc-300 px-4 py-1.5 text-xs font-semibold hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            ← Previous
          </button>

          {currentIdx < totalQuestions - 1 ? (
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
          <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">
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

      {/* Local Stats & Chart.js 10-Week Trend History */}
      <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
            10-Week TWTW Trend & Streaks
          </h2>
          <span className="text-[11px] text-zinc-400">
            localStorage · $0 backend
          </span>
        </div>

        <div className="grid grid-cols-4 gap-2 text-center">
          <div>
            <div className="text-2xl font-bold">{stats.played}</div>
            <div className="text-[11px] text-zinc-500">Weeks</div>
          </div>
          <div>
            <div className="text-2xl font-bold">{stats.bestScore}/10</div>
            <div className="text-[11px] text-zinc-500">Best</div>
          </div>
          <div>
            <div className="text-2xl font-bold">{stats.currentStreak}</div>
            <div className="text-[11px] text-zinc-500">Streak</div>
          </div>
          <div>
            <div className="text-2xl font-bold">{stats.maxStreak}</div>
            <div className="text-[11px] text-zinc-500">Max Streak</div>
          </div>
        </div>

        <div className="mt-5 h-44">
          {stats.trend.length > 0 ? (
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
