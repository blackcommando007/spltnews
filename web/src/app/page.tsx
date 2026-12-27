import Link from "next/link";
import { formatMechanismLabel, getOutletUrl } from "@/lib/seed";
import { fetchFeedData } from "@/lib/supabase";

export const revalidate = 21600;

function formatDate(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString("en-SG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Singapore",
  });
}

export default async function HomePage() {
  const { briefings, facetStoryIds, isLive } = await fetchFeedData();

  return (
    <div className="space-y-6">
      <section className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wider text-zinc-500">
          <span>Every 6 Hours</span>
          <span>·</span>
          <span>Under 500 Words</span>
          <span>·</span>
          {isLive ? (
            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">
              Live Feed
            </span>
          ) : (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-300">
              Mock Seed
            </span>
          )}
        </div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Multi-Perspective Briefings
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Neutral summaries calibrated across regions and outlets, paired with
          cited stakeholder Facets and conditional Gen Z impact blocks.
        </p>
      </section>

      <div className="space-y-6">
        {briefings.map((story) => {
          const hasFacets = facetStoryIds.has(story.story_id);

          return (
            <article
              key={story.story_id}
              className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 sm:p-6"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {story.regions.map((region) => (
                    <span
                      key={region}
                      className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                    >
                      {region}
                    </span>
                  ))}
                  {story.domains.map((domain) => (
                    <span
                      key={domain}
                      className="rounded border border-zinc-200 px-2 py-0.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"
                    >
                      {domain}
                    </span>
                  ))}
                </div>
                <span className="font-mono text-[11px] text-zinc-500">
                  Sig {story.significance_score}/10 · {story.word_count_total}w
                </span>
              </div>

              <h2 className="text-xl font-semibold leading-snug tracking-tight text-zinc-950 dark:text-zinc-50">
                {story.headline}
              </h2>
              <p className="mt-1.5 text-sm font-medium text-zinc-600 dark:text-zinc-400">
                {story.dek}
              </p>

              <div className="mt-4 space-y-3 text-sm leading-relaxed text-zinc-800 dark:text-zinc-200">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    What Happened
                  </h3>
                  <p className="mt-1">{story.body.what_happened}</p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Why It Matters
                  </h3>
                  <p className="mt-1">{story.body.why_it_matters}</p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    What Happens Next
                  </h3>
                  <p className="mt-1">{story.body.what_happens_next}</p>
                </div>
              </div>

              {story.include_gen_z_implications && story.gen_z_implications && (
                <div className="mt-5 rounded-lg border border-indigo-200 bg-indigo-50/70 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/30">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-indigo-800 dark:text-indigo-300">
                      What This Means for Us
                    </h3>
                    {story.gen_z_mechanism && (
                      <span className="rounded bg-indigo-100 px-2 py-0.5 text-[11px] font-medium text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200">
                        {formatMechanismLabel(story.gen_z_mechanism)}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-indigo-950 dark:text-indigo-100">
                    {story.gen_z_implications}
                  </p>
                </div>
              )}

              {story.uncertainties.length > 0 && (
                <p className="mt-4 text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="font-semibold">Note:</span>{" "}
                  {story.uncertainties.join(" ")}
                </p>
              )}

              <div className="mt-5 flex flex-col gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-800 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
                    <span className="font-semibold text-zinc-500">Sources:</span>
                    {story.source_outlets.map((outlet, idx) => (
                      <span key={outlet}>
                        <a
                          href={getOutletUrl(outlet)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950 dark:decoration-zinc-700 dark:hover:text-zinc-100"
                        >
                          {outlet}
                        </a>
                        {idx < story.source_outlets.length - 1 ? "," : ""}
                      </span>
                    ))}
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {formatDate(story.published_at)} SGT
                  </div>
                </div>

                {hasFacets ? (
                  <Link
                    href={`/facets/${story.story_id}`}
                    prefetch={false}
                    className="inline-flex shrink-0 items-center justify-center rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
                  >
                    Explore Facets →
                  </Link>
                ) : (
                  <Link
                    href={`/facets/${story.story_id}`}
                    prefetch={false}
                    className="inline-flex shrink-0 items-center justify-center rounded-lg border border-zinc-300 px-3.5 py-2 text-xs font-medium text-zinc-600 transition-colors hover:border-zinc-400 hover:text-zinc-900 dark:border-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"
                  >
                    Facets Pending
                  </Link>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
