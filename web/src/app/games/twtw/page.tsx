import Link from "next/link";
import { TwtwQuiz } from "@/components/TwtwQuiz";
import { getTwtwEditions } from "@/lib/seed";

export const revalidate = 21600;

export default function TwtwPage() {
  const editions = getTwtwEditions();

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
          Weekly 10-Q · $0 Client-Side
        </span>
      </div>

      <section className="space-y-1 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          TWTW — This Week That Was
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          10 questions testing mechanisms, stakeholder trade-offs, and context
          from this week&apos;s briefings. Streaks and your 10-week score trend stay
          in your browser.
        </p>
      </section>

      <TwtwQuiz editions={editions} />
    </div>
  );
}
