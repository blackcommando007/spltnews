import Link from "next/link";
import { AdminAddGameButton } from "@/components/AdminAddGameButton";
import { TwtwQuiz } from "@/components/TwtwQuiz";
import { fetchTwtwEditions } from "@/lib/supabase";

export const revalidate = 21600;

export default async function TwtwPage() {
  const editions = await fetchTwtwEditions();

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
          <AdminAddGameButton href="/games/twtw/new" label="+ Add New Game" />
          <span className="rounded bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            Weekly 10-Q Quiz
          </span>
        </div>
      </div>

      <section className="space-y-1 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          TWTW — This Week That Was
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          10 questions testing mechanisms, stakeholder trade-offs, and context
          from this week&apos;s briefings.
        </p>
      </section>

      <TwtwQuiz editions={editions} />
    </div>
  );
}
