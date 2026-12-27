import Link from "next/link";
import { ClustersGame } from "@/components/ClustersGame";
import { getClusterPuzzles } from "@/lib/seed";

export const revalidate = 21600;

export default function ClustersPage() {
  const puzzles = getClusterPuzzles();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link
          href="/"
          prefetch={false}
          className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          ← Back to Briefings
        </Link>
        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-900 dark:bg-amber-950 dark:text-amber-300">
          Client-Side · $0
        </span>
      </div>

      <section className="space-y-1 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Briefing Clusters
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Sort 16 briefing terms into 4 thematic clusters across Tiers 1–4.
          Streaks and stats stay in your browser.
        </p>
      </section>

      <ClustersGame puzzles={puzzles} />
    </div>
  );
}
