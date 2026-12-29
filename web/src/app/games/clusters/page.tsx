import Link from "next/link";
import { AdminAddGameButton } from "@/components/AdminAddGameButton";
import { ClustersGame } from "@/components/ClustersGame";
import { fetchClusterPuzzles } from "@/lib/supabase";

export const revalidate = 21600;

export default async function ClustersPage() {
  const puzzles = await fetchClusterPuzzles();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/"
          prefetch={false}
          className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          ← Back to Briefings
        </Link>
        <div className="flex items-center gap-2">
          <AdminAddGameButton href="/games/clusters/new" label="+ Add New Game" />
          <span className="rounded bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            4x4 Briefing Grid
          </span>
        </div>
      </div>

      <section className="space-y-1 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Briefing Clusters
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Sort 16 briefing terms into 4 thematic clusters across Tiers 1–4.
        </p>
      </section>

      <ClustersGame puzzles={puzzles} />
    </div>
  );
}
