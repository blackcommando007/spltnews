import Link from "next/link";

export function Navbar() {
  return (
    <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white/95 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
      <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3 sm:px-6">
        <Link
          href="/"
          prefetch={false}
          className="flex items-baseline gap-2 font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
        >
          <span className="text-lg">SPLTNEWS</span>
          <span className="text-xs font-normal uppercase tracking-widest text-zinc-500">
            Prism
          </span>
        </Link>

        <nav className="flex items-center gap-3 text-sm font-medium sm:gap-4">
          <Link
            href="/"
            prefetch={false}
            className="text-zinc-600 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            Briefings
          </Link>
          <Link
            href="/games/clusters"
            prefetch={false}
            className="rounded-full bg-zinc-900 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            Clusters
          </Link>
          <Link
            href="/games/twtw"
            prefetch={false}
            className="rounded-full border border-zinc-300 px-3 py-1 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            TWTW Quiz
          </Link>
        </nav>
      </div>
    </header>
  );
}
