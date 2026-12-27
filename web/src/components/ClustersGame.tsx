"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
} from "chart.js";
import { Bar } from "react-chartjs-2";
import type { ClusterGroup, ClusterPuzzle, ClusterTier } from "@/lib/seed";

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

const STORAGE_KEY = "spltnews_clusters_v1";
const MAX_MISTAKES = 4;

interface PuzzleRecord {
  status: "won" | "lost";
  mistakes: number;
  guesses: ClusterTier[][];
  completedAt: string;
}

interface StatsState {
  played: number;
  won: number;
  currentStreak: number;
  maxStreak: number;
  history: Record<string, PuzzleRecord>;
}

const DEFAULT_STATS: StatsState = {
  played: 0,
  won: 0,
  currentStreak: 0,
  maxStreak: 0,
  history: {},
};

const TIER_STYLES: Record<ClusterTier, string> = {
  "Tier 1": "bg-emerald-300 text-emerald-950 border-emerald-400",
  "Tier 2": "bg-yellow-300 text-yellow-950 border-yellow-400",
  "Tier 3": "bg-orange-300 text-orange-950 border-orange-400",
  "Tier 4": "bg-red-400 text-red-950 border-red-500",
};

const TIER_EMOJI: Record<ClusterTier, string> = {
  "Tier 1": "🟩",
  "Tier 2": "🟨",
  "Tier 3": "🟧",
  "Tier 4": "🟥",
};

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function loadStats(): StatsState {
  if (typeof window === "undefined") return DEFAULT_STATS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATS;
    const parsed = JSON.parse(raw) as Partial<StatsState>;
    return {
      played: typeof parsed.played === "number" ? parsed.played : 0,
      won: typeof parsed.won === "number" ? parsed.won : 0,
      currentStreak:
        typeof parsed.currentStreak === "number" ? parsed.currentStreak : 0,
      maxStreak: typeof parsed.maxStreak === "number" ? parsed.maxStreak : 0,
      history:
        parsed.history && typeof parsed.history === "object"
          ? parsed.history
          : {},
    };
  } catch {
    return DEFAULT_STATS;
  }
}

function saveStats(stats: StatsState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

export function ClustersGame({ puzzles }: { puzzles: ClusterPuzzle[] }) {
  const [puzzleIndex, setPuzzleIndex] = useState(0);
  const puzzle = puzzles[puzzleIndex];

  const [stats, setStats] = useState<StatsState>(DEFAULT_STATS);
  const [remainingTiles, setRemainingTiles] = useState<string[]>(puzzle.tiles);
  const [selected, setSelected] = useState<string[]>([]);
  const [solvedGroups, setSolvedGroups] = useState<ClusterGroup[]>([]);
  const [guesses, setGuesses] = useState<ClusterTier[][]>([]);
  const [triedKeys, setTriedKeys] = useState<string[]>([]);
  const [mistakes, setMistakes] = useState(0);
  const [status, setStatus] = useState<"playing" | "won" | "lost">("playing");
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const itemToTier = useMemo(() => {
    const map = new Map<string, ClusterTier>();
    for (const group of puzzle.groups) {
      for (const item of group.items) {
        map.set(item, group.tier);
      }
    }
    return map;
  }, [puzzle]);

  useEffect(() => {
    const loaded = loadStats();
    setStats(loaded);
    const existing = loaded.history[puzzle.puzzle_id];
    if (existing) {
      setSolvedGroups(puzzle.groups);
      setRemainingTiles([]);
      setSelected([]);
      setGuesses(existing.guesses);
      setMistakes(existing.mistakes);
      setStatus(existing.status);
    } else {
      setSolvedGroups([]);
      setRemainingTiles(puzzle.tiles);
      setSelected([]);
      setGuesses([]);
      setTriedKeys([]);
      setMistakes(0);
      setStatus("playing");
    }
    setMessage(null);
    setCopied(false);
  }, [puzzle]);

  function toggleTile(tile: string) {
    if (status !== "playing") return;
    setMessage(null);
    setSelected((prev) => {
      if (prev.includes(tile)) return prev.filter((t) => t !== tile);
      if (prev.length >= 4) return prev;
      return [...prev, tile];
    });
  }

  function handleShuffle() {
    if (status !== "playing") return;
    setRemainingTiles((prev) => shuffleArray(prev));
  }

  function handleClearSelection() {
    setSelected([]);
    setMessage(null);
  }

  function finalizeGame(
    finalStatus: "won" | "lost",
    finalMistakes: number,
    finalGuesses: ClusterTier[][]
  ) {
    setStatus(finalStatus);
    setSolvedGroups(puzzle.groups);
    setRemainingTiles([]);
    setSelected([]);

    setStats((prev) => {
      if (prev.history[puzzle.puzzle_id]) return prev;
      const nextStreak = finalStatus === "won" ? prev.currentStreak + 1 : 0;
      const updated: StatsState = {
        played: prev.played + 1,
        won: prev.won + (finalStatus === "won" ? 1 : 0),
        currentStreak: nextStreak,
        maxStreak: Math.max(prev.maxStreak, nextStreak),
        history: {
          ...prev.history,
          [puzzle.puzzle_id]: {
            status: finalStatus,
            mistakes: finalMistakes,
            guesses: finalGuesses,
            completedAt: new Date().toISOString(),
          },
        },
      };
      saveStats(updated);
      return updated;
    });
  }

  function handleSubmit() {
    if (status !== "playing" || selected.length !== 4) return;

    const sortedKey = [...selected].sort().join("|");
    if (triedKeys.includes(sortedKey)) {
      setMessage("You already tried that set of four.");
      return;
    }

    const rowTiers = selected.map((tile) => itemToTier.get(tile) ?? "Tier 1");
    const nextGuesses = [...guesses, rowTiers];

    const matchedGroup = puzzle.groups.find(
      (g) =>
        !solvedGroups.some((sg) => sg.category === g.category) &&
        g.items.every((item) => selected.includes(item))
    );

    if (matchedGroup) {
      const nextSolved = [...solvedGroups, matchedGroup];
      setSolvedGroups(nextSolved);
      setRemainingTiles((prev) => prev.filter((t) => !selected.includes(t)));
      setSelected([]);
      setGuesses(nextGuesses);
      setMessage(null);

      if (nextSolved.length === puzzle.groups.length) {
        finalizeGame("won", mistakes, nextGuesses);
      }
      return;
    }

    const isThreeOfFour = puzzle.groups.some(
      (g) =>
        !solvedGroups.some((sg) => sg.category === g.category) &&
        g.items.filter((item) => selected.includes(item)).length === 3
    );

    const nextMistakes = mistakes + 1;
    setTriedKeys((prev) => [...prev, sortedKey]);
    setGuesses(nextGuesses);
    setMistakes(nextMistakes);

    if (nextMistakes >= MAX_MISTAKES) {
      setMessage("All 4 misses used — here is how today's briefing clusters map out.");
      finalizeGame("lost", nextMistakes, nextGuesses);
    } else {
      setMessage(
        isThreeOfFour
          ? "Very close — 3 of 4 match!"
          : "Not a cluster yet. Re-check the theme and try again."
      );
    }
  }

  function buildShareText(): string {
    const header = `SPLTNEWS Briefing Clusters — ${puzzle.date} (${puzzle.title})`;
    const result =
      status === "won"
        ? `Cleared (${mistakes}/${MAX_MISTAKES} misses)`
        : "Unfinished";
    const grid = guesses
      .map((row) => row.map((tier) => TIER_EMOJI[tier]).join(""))
      .join("\n");
    return `${header}\n${result}\n\n${grid}`;
  }

  async function handleShare() {
    const text = buildShareText();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage("Copy failed — select and copy your emoji summary below.");
    }
  }

  function handleReplay() {
    setSolvedGroups([]);
    setRemainingTiles(shuffleArray(puzzle.tiles));
    setSelected([]);
    setGuesses([]);
    setTriedKeys([]);
    setMistakes(0);
    setStatus("playing");
    setMessage("Practice run (saved stats unchanged).");
    setCopied(false);
  }

  const chartData = useMemo(() => {
    const counts = [0, 0, 0, 0, 0];
    for (const record of Object.values(stats.history)) {
      if (record.status === "won" && record.mistakes >= 0 && record.mistakes <= 3) {
        counts[record.mistakes] += 1;
      } else if (record.status === "lost") {
        counts[4] += 1;
      }
    }
    return {
      labels: ["0 miss", "1 miss", "2 miss", "3 miss", "Missed"],
      datasets: [
        {
          label: "Clusters",
          data: counts,
          backgroundColor: ["#10b981", "#facc15", "#fb923c", "#f87171", "#b91c1c"],
          borderRadius: 6,
        },
      ],
    };
  }, [stats]);

  const winRate =
    stats.played > 0 ? Math.round((stats.won / stats.played) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {puzzles.map((p, idx) => (
          <button
            key={p.puzzle_id}
            type="button"
            onClick={() => setPuzzleIndex(idx)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              idx === puzzleIndex
                ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                : "border border-zinc-300 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            {p.date} · {p.title}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 text-[11px] text-zinc-500">
        <span>🟩 Tier 1</span>
        <span>🟨 Tier 2</span>
        <span>🟧 Tier 3</span>
        <span>🟥 Tier 4</span>
      </div>

      {message && (
        <div className="rounded-lg border border-zinc-200 bg-white px-4 py-2 text-center text-sm font-medium text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
          {message}
        </div>
      )}

      <div className="space-y-2">
        {solvedGroups.map((group) => (
          <div
            key={group.category}
            className={`rounded-xl border p-3.5 text-center ${TIER_STYLES[group.tier]}`}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-80">
              {group.tier} · {group.category}
            </div>
            <div className="mt-0.5 text-xs font-semibold">
              {group.items.join(" · ")}
            </div>
            <p className="mt-1 text-[11px] opacity-90">{group.explanation}</p>
            {group.context_label && group.context_href && (
              <p className="mt-1.5 text-[11px] font-medium">
                Context:{" "}
                <Link
                  href={group.context_href}
                  prefetch={false}
                  className="underline underline-offset-2 hover:opacity-75"
                >
                  {group.context_label}
                </Link>
              </p>
            )}
          </div>
        ))}

        {remainingTiles.length > 0 && (
          <div className="grid grid-cols-4 gap-2">
            {remainingTiles.map((tile) => {
              const isSelected = selected.includes(tile);
              return (
                <button
                  key={tile}
                  type="button"
                  onClick={() => toggleTile(tile)}
                  className={`flex min-h-[60px] items-center justify-center rounded-lg border px-1.5 py-2 text-center text-[11px] font-bold uppercase leading-tight tracking-tight transition-all sm:min-h-[72px] sm:text-xs ${
                    isSelected
                      ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                      : "border-zinc-200 bg-white text-zinc-900 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  {tile}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-col items-center gap-3">
        <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
          <span>Misses left:</span>
          <div className="flex gap-1.5">
            {Array.from({ length: MAX_MISTAKES }).map((_, i) => (
              <span
                key={i}
                className={`h-2.5 w-2.5 rounded-full ${
                  i < MAX_MISTAKES - mistakes
                    ? "bg-zinc-800 dark:bg-zinc-200"
                    : "bg-zinc-200 dark:bg-zinc-800"
                }`}
              />
            ))}
          </div>
        </div>

        {status === "playing" ? (
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={handleShuffle}
              className="rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Mix Grid
            </button>
            <button
              type="button"
              onClick={handleClearSelection}
              disabled={selected.length === 0}
              className="rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={selected.length !== 4}
              className="rounded-full bg-zinc-900 px-5 py-2 text-xs font-semibold text-white hover:bg-zinc-700 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              Check Cluster
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="rounded-full bg-zinc-900 px-5 py-2 text-xs font-semibold text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              {copied ? "Copied Emoji Grid!" : "Share Result"}
            </button>
            <button
              type="button"
              onClick={handleReplay}
              className="rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Practice Run
            </button>
          </div>
        )}

        {guesses.length > 0 && status !== "playing" && (
          <pre className="mt-1 rounded-lg border border-zinc-200 bg-white px-4 py-2.5 text-center text-sm leading-snug dark:border-zinc-800 dark:bg-zinc-900">
            {guesses
              .map((row) => row.map((tier) => TIER_EMOJI[tier]).join(""))
              .join("\n")}
          </pre>
        )}
      </div>

      <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
            Your Stats (Stored Locally)
          </h2>
          <span className="text-[11px] text-zinc-400">
            localStorage · $0 backend
          </span>
        </div>

        <div className="grid grid-cols-4 gap-2 text-center">
          <div>
            <div className="text-2xl font-bold">{stats.played}</div>
            <div className="text-[11px] text-zinc-500">Played</div>
          </div>
          <div>
            <div className="text-2xl font-bold">{winRate}%</div>
            <div className="text-[11px] text-zinc-500">Win %</div>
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

        {stats.played > 0 && (
          <div className="mt-5 h-44">
            <Bar
              data={chartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                  y: {
                    beginAtZero: true,
                    ticks: { stepSize: 1, precision: 0 },
                  },
                },
              }}
            />
          </div>
        )}
      </section>
    </div>
  );
}
