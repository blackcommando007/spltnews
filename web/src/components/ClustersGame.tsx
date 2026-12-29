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
import { useAuth } from "@/components/AuthProvider";
import {
  fetchAdminClusterGames,
  isScheduledFuture,
  mapAdminClusterRecordToPuzzle,
} from "@/lib/adminGames";
import {
  type CloudGameAttempt,
  fetchUserGameAttempts,
  isValidUuid,
  recordUserGameAttempt,
} from "@/lib/auth";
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

function loadLocalStats(): StatsState {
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

function saveLocalStats(stats: StatsState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

function buildCloudClusterStats(
  attempts: CloudGameAttempt[],
  puzzles: ClusterPuzzle[],
  localHistory: Record<string, PuzzleRecord>
): StatsState {
  const idToPuzzleKey = new Map<string, string>();
  for (const p of puzzles) {
    if (p.id) idToPuzzleKey.set(p.id, p.puzzle_id);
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
  let won = 0;
  let currentStreak = 0;
  let maxStreak = 0;
  const history: Record<string, PuzzleRecord> = {};

  for (const att of ordered) {
    played += 1;
    const isWin =
      att.score >= att.max_score && (att.mistakes ?? 0) < MAX_MISTAKES;
    if (isWin) {
      won += 1;
      currentStreak += 1;
      maxStreak = Math.max(maxStreak, currentStreak);
    } else {
      currentStreak = 0;
    }

    const puzzleKey = idToPuzzleKey.get(att.game_id) ?? att.game_id;
    const localMatch = localHistory[puzzleKey];
    history[puzzleKey] = {
      status: isWin ? "won" : "lost",
      mistakes: typeof att.mistakes === "number" ? att.mistakes : 0,
      guesses: localMatch?.guesses ?? [],
      completedAt: att.completed_at,
    };
  }

  return { played, won, currentStreak, maxStreak, history };
}

export function ClustersGame({ puzzles }: { puzzles: ClusterPuzzle[] }) {
  const { session, user, isAdmin } = useAuth();

  const [adminPuzzlesState, setAdminPuzzlesState] = useState<{
    userId: string | null;
    items: ClusterPuzzle[];
  }>({ userId: null, items: [] });

  const displayPuzzles = useMemo(() => {
    if (
      isAdmin &&
      user &&
      adminPuzzlesState.userId === user.id &&
      adminPuzzlesState.items.length > 0
    ) {
      return adminPuzzlesState.items;
    }
    return puzzles;
  }, [isAdmin, user, adminPuzzlesState, puzzles]);

  const [puzzleIndex, setPuzzleIndex] = useState(0);
  const safePuzzleIndex = Math.min(
    puzzleIndex,
    Math.max(0, displayPuzzles.length - 1)
  );
  const puzzle = displayPuzzles[safePuzzleIndex];

  const [localStats, setLocalStats] = useState<StatsState>(DEFAULT_STATS);
  const [cloudState, setCloudState] = useState<{
    userId: string | null;
    attempts: CloudGameAttempt[];
  }>({ userId: null, attempts: [] });

  const [remainingTiles, setRemainingTiles] = useState<string[]>(
    puzzle?.tiles ?? []
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [solvedGroups, setSolvedGroups] = useState<ClusterGroup[]>([]);
  const [guesses, setGuesses] = useState<ClusterTier[][]>([]);
  const [triedKeys, setTriedKeys] = useState<string[]>([]);
  const [mistakes, setMistakes] = useState(0);
  const [status, setStatus] = useState<"playing" | "won" | "lost">("playing");
  const [isPractice, setIsPractice] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setLocalStats(loadLocalStats());
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!session) return;
    const activeSession = session;
    let cancelled = false;

    async function loadCloud() {
      const rows = await fetchUserGameAttempts(activeSession, "clusters");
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

    async function loadAdminGames() {
      const rows = await fetchAdminClusterGames(activeSession);
      if (cancelled || rows.length === 0) return;
      setAdminPuzzlesState({
        userId: activeSession.user.id,
        items: rows
          .map(mapAdminClusterRecordToPuzzle)
          .filter((p) => p.tiles.length === 16),
      });
    }

    void loadAdminGames();
    return () => {
      cancelled = true;
    };
  }, [session, isAdmin]);

  const isCloudReady = Boolean(user && cloudState.userId === user.id);

  const activeStats = useMemo(() => {
    if (isCloudReady) {
      return buildCloudClusterStats(
        cloudState.attempts,
        displayPuzzles,
        localStats.history
      );
    }
    return localStats;
  }, [isCloudReady, cloudState.attempts, displayPuzzles, localStats]);

  const itemToTier = useMemo(() => {
    const map = new Map<string, ClusterTier>();
    if (!puzzle) return map;
    for (const group of puzzle.groups) {
      for (const item of group.items) {
        map.set(item, group.tier);
      }
    }
    return map;
  }, [puzzle]);

  const chartData = useMemo(() => {
    const counts = [0, 0, 0, 0, 0];
    for (const record of Object.values(activeStats.history)) {
      if (
        record.status === "won" &&
        record.mistakes >= 0 &&
        record.mistakes <= 3
      ) {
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
          backgroundColor: [
            "#10b981",
            "#facc15",
            "#fb923c",
            "#f87171",
            "#b91c1c",
          ],
          borderRadius: 6,
        },
      ],
    };
  }, [activeStats]);

  if (!puzzle) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-6 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900">
        No Briefing Clusters puzzle is published yet.
      </div>
    );
  }

  const savedRecord = !isPractice
    ? activeStats.history[puzzle.puzzle_id]
    : undefined;

  const displayStatus: "playing" | "won" | "lost" = savedRecord
    ? savedRecord.status
    : status;
  const displaySolvedGroups = savedRecord ? puzzle.groups : solvedGroups;
  const displayRemainingTiles = savedRecord
    ? []
    : remainingTiles.length > 0 &&
      remainingTiles.every((t) => puzzle.tiles.includes(t))
    ? remainingTiles
    : puzzle.tiles.filter(
        (t) => !solvedGroups.some((g) => g.items.includes(t))
      );
  const displayMistakes = savedRecord ? savedRecord.mistakes : mistakes;
  const displayGuesses =
    savedRecord && savedRecord.guesses.length > 0
      ? savedRecord.guesses
      : guesses;

  function handleSelectPuzzle(nextIdx: number) {
    const nextPuzzle = displayPuzzles[nextIdx];
    setPuzzleIndex(nextIdx);
    setSolvedGroups([]);
    setRemainingTiles(nextPuzzle?.tiles ?? []);
    setSelected([]);
    setGuesses([]);
    setTriedKeys([]);
    setMistakes(0);
    setStatus("playing");
    setIsPractice(false);
    setMessage(null);
    setCopied(false);
  }

  function toggleTile(tile: string) {
    if (displayStatus !== "playing") return;
    setMessage(null);
    setSelected((prev) => {
      if (prev.includes(tile)) return prev.filter((t) => t !== tile);
      if (prev.length >= 4) return prev;
      return [...prev, tile];
    });
  }

  function handleShuffle() {
    if (displayStatus !== "playing") return;
    setRemainingTiles((prev) => shuffleArray(prev));
  }

  function handleClearSelection() {
    setSelected([]);
    setMessage(null);
  }

  function finalizeGame(
    finalStatus: "won" | "lost",
    finalMistakes: number,
    finalGuesses: ClusterTier[][],
    solvedCount: number
  ) {
    setStatus(finalStatus);
    setSolvedGroups(puzzle.groups);
    setRemainingTiles([]);
    setSelected([]);

    if (isPractice) return;

    setLocalStats((prev) => {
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
      saveLocalStats(updated);
      return updated;
    });

    if (session && isValidUuid(puzzle.id)) {
      const gameId = puzzle.id;
      const alreadySynced = cloudState.attempts.some(
        (a) => a.game_id === gameId
      );
      if (!alreadySynced) {
        const scoreVal =
          finalStatus === "won" ? puzzle.groups.length : solvedCount;
        const activeUid = session.user.id;
        void recordUserGameAttempt(session, {
          gameType: "clusters",
          gameId,
          score: scoreVal,
          maxScore: puzzle.groups.length,
          mistakes: finalMistakes,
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

  function handleSubmit() {
    if (displayStatus !== "playing" || selected.length !== 4) return;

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
        finalizeGame("won", mistakes, nextGuesses, nextSolved.length);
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
      setMessage(
        "All 4 misses used — here is how today's briefing clusters map out."
      );
      finalizeGame("lost", nextMistakes, nextGuesses, solvedGroups.length);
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
      displayStatus === "won"
        ? `Cleared (${displayMistakes}/${MAX_MISTAKES} misses)`
        : "Unfinished";
    const grid = displayGuesses
      .map((row) => row.map((tier) => TIER_EMOJI[tier]).join(""))
      .join("\n");
    return grid ? `${header}\n${result}\n\n${grid}` : `${header}\n${result}`;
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
    setIsPractice(true);
    setMessage("Practice run (saved stats unchanged).");
    setCopied(false);
  }

  const winRate =
    activeStats.played > 0
      ? Math.round((activeStats.won / activeStats.played) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {displayPuzzles.map((p, idx) => {
          const scheduledDraft = isAdmin && isScheduledFuture(p.publish_at);
          return (
            <button
              key={p.id ?? p.puzzle_id}
              type="button"
              onClick={() => handleSelectPuzzle(idx)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                idx === safePuzzleIndex
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "border border-zinc-300 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              }`}
            >
              <span>
                {p.date} · {p.title}
              </span>
              {scheduledDraft && (
                <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold tracking-wide text-zinc-950 uppercase">
                  Scheduled / Draft
                </span>
              )}
            </button>
          );
        })}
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
        {displaySolvedGroups.map((group) => (
          <div
            key={group.category}
            className={`rounded-xl border p-3.5 text-center ${TIER_STYLES[group.tier]}`}
          >
            <div className="text-[11px] font-bold tracking-wider uppercase opacity-80">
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

        {displayRemainingTiles.length > 0 && (
          <div className="grid grid-cols-4 gap-2">
            {displayRemainingTiles.map((tile) => {
              const isSelected = selected.includes(tile);
              return (
                <button
                  key={tile}
                  type="button"
                  onClick={() => toggleTile(tile)}
                  className={`flex min-h-[60px] items-center justify-center rounded-lg border px-1.5 py-2 text-center text-[11px] leading-tight font-bold tracking-tight uppercase transition-all sm:min-h-[72px] sm:text-xs ${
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
                  i < MAX_MISTAKES - displayMistakes
                    ? "bg-zinc-800 dark:bg-zinc-200"
                    : "bg-zinc-200 dark:bg-zinc-800"
                }`}
              />
            ))}
          </div>
        </div>

        {displayStatus === "playing" ? (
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

        {displayGuesses.length > 0 && displayStatus !== "playing" && (
          <pre className="mt-1 rounded-lg border border-zinc-200 bg-white px-4 py-2.5 text-center text-sm leading-snug dark:border-zinc-800 dark:bg-zinc-900">
            {displayGuesses
              .map((row) => row.map((tier) => TIER_EMOJI[tier]).join(""))
              .join("\n")}
          </pre>
        )}
      </div>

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
            <div className="text-[11px] text-zinc-500">Played</div>
          </div>
          <div>
            <div className="text-2xl font-bold">{winRate}%</div>
            <div className="text-[11px] text-zinc-500">Win %</div>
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

        {activeStats.played > 0 && (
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
