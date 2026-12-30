import Link from "next/link";
import { notFound } from "next/navigation";
import type { DebateFacetsContext } from "@/app/api/debate/route";
import { BriefingVisualHeader } from "@/components/BriefingVisualHeader";
import {
  JoinDebateCtaBanner,
  OpenDebateLink,
  RoundtableDrawer,
} from "@/components/RoundtableDrawer";
import { resolveFacetSourceUrl, resolveStorySourceUrl } from "@/lib/seed";
import { fetchStaticStoryIds, fetchStoryWithFacets } from "@/lib/supabase";

export const revalidate = 21600;
export const dynamicParams = true;

export async function generateStaticParams() {
  return fetchStaticStoryIds();
}

export default async function FacetsPage({
  params,
}: {
  params: Promise<{ story_id: string }>;
}) {
  const { story_id } = await params;
  const { briefing, breakdown } = await fetchStoryWithFacets(story_id);

  if (!briefing) {
    notFound();
  }

  const facetsContext: DebateFacetsContext = {
    headline: briefing.headline,
    summary: `${briefing.dek} ${briefing.body.what_happened} ${briefing.body.why_it_matters}`.trim(),
    question: breakdown?.question,
    facets: (breakdown?.facets ?? []).map((f) => ({
      stakeholder: f.stakeholder,
      stance_summary: f.stance_summary,
      key_claim: f.claims[0]?.claim_text,
      counterpoint: f.strongest_counterpoint?.counterpoint_text ?? null,
    })),
    disagreements: (breakdown?.points_of_disagreement ?? []).map((d) => d.text),
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/"
          prefetch={false}
          className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          ← Back to Briefings
        </Link>
        <OpenDebateLink className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300">
          Join the Debate — Challenge This Story →
        </OpenDebateLink>
      </div>

      <section className="overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
        <BriefingVisualHeader story={briefing} variant="hero" />
        <div className="space-y-3 p-5 sm:p-7">
          <div className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">
            Stakeholder Perspectives & Debate
          </div>
          <h1 className="text-2xl leading-snug font-bold tracking-tight sm:text-3xl">
            {briefing.headline}
          </h1>
          {breakdown ? (
            <p className="text-sm leading-relaxed font-medium text-zinc-700 sm:text-[15px] dark:text-zinc-300">
              Central Question: {breakdown.question}
            </p>
          ) : (
            <p className="text-sm leading-relaxed text-zinc-600 sm:text-[15px] dark:text-zinc-400">
              {briefing.dek}
            </p>
          )}

          {briefing.source_outlets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-3 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
              <span className="mr-0.5 font-semibold text-zinc-500">
                Sources:
              </span>
              {briefing.source_outlets.map((outlet) => (
                <a
                  key={outlet}
                  href={resolveStorySourceUrl(briefing, outlet)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-400 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:text-white"
                >
                  {outlet} ↗
                </a>
              ))}
            </div>
          )}
        </div>
      </section>

      <JoinDebateCtaBanner
        stakeholders={(breakdown?.facets ?? []).map((f) => f.stakeholder)}
      />

      {!breakdown ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="text-base font-semibold">Briefing Summary</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
              {briefing.body.what_happened} {briefing.body.why_it_matters}
            </p>
            <p className="mt-3 text-xs text-zinc-500">
              Stakeholder perspectives for this briefing are being compiled.
              Jump into{" "}
              <OpenDebateLink className="font-semibold text-zinc-900 underline underline-offset-2 dark:text-zinc-100">
                The Roundtable
              </OpenDebateLink>{" "}
              below to challenge this story now.
            </p>
          </div>

          <RoundtableDrawer
            storyId={briefing.story_id}
            facetsContext={facetsContext}
          />
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {breakdown.facets.map((facet, index) => (
              <section
                key={facet.facet_id}
                className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                      Perspective {index + 1}
                    </span>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {facet.source_outlets.map((outlet) => (
                        <a
                          key={outlet}
                          href={resolveFacetSourceUrl(briefing, facet, outlet)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-400 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:text-white"
                        >
                          {outlet} ↗
                        </a>
                      ))}
                    </div>
                  </div>

                  <h2 className="mt-2.5 text-lg leading-snug font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
                    {facet.stakeholder}
                  </h2>

                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                    <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                      At Stake:
                    </span>{" "}
                    {facet.interest}
                  </p>

                  <div className="mt-3 border-l-2 border-zinc-900 pl-3 dark:border-zinc-200">
                    <div className="text-[10px] font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                      Viewpoint
                    </div>
                    <p className="mt-0.5 text-sm leading-relaxed font-medium text-zinc-900 dark:text-zinc-100">
                      {facet.stance_summary}
                    </p>
                  </div>

                  <div className="mt-4">
                    <h3 className="text-[11px] font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                      Key Points
                    </h3>
                    <ul className="mt-2 space-y-2">
                      {facet.claims.map((claim) => (
                        <li
                          key={claim.claim_id}
                          className="flex gap-2.5 rounded-lg border border-zinc-100 bg-zinc-50/80 px-3 py-2.5 text-xs leading-relaxed text-zinc-800 dark:border-zinc-800/80 dark:bg-zinc-950/50 dark:text-zinc-200"
                        >
                          <span
                            aria-hidden="true"
                            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-400 dark:bg-zinc-500"
                          />
                          <span>{claim.claim_text}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {facet.strongest_counterpoint && (
                  <div className="mt-4 rounded-lg border border-rose-200/80 bg-rose-50/60 p-3.5 text-xs dark:border-rose-900/60 dark:bg-rose-950/25">
                    <h3 className="text-[11px] font-bold tracking-wider text-rose-800 uppercase dark:text-rose-300">
                      Counterpoint
                    </h3>
                    <p className="mt-1 leading-relaxed text-rose-950 dark:text-rose-100">
                      {facet.strongest_counterpoint.counterpoint_text}
                    </p>
                  </div>
                )}
              </section>
            ))}
          </div>

          {(breakdown.points_of_agreement.length > 0 ||
            breakdown.points_of_disagreement.length > 0) && (
            <section className="grid gap-4 sm:grid-cols-2">
              {breakdown.points_of_agreement.length > 0 && (
                <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
                  <h3 className="text-xs font-bold tracking-wider text-emerald-700 uppercase dark:text-emerald-400">
                    Common Ground
                  </h3>
                  <ul className="mt-2.5 space-y-2 text-sm text-zinc-800 dark:text-zinc-200">
                    {breakdown.points_of_agreement.map((pt, i) => (
                      <li key={i} className="flex gap-2.5 leading-relaxed">
                        <span
                          aria-hidden="true"
                          className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                        />
                        <span>{pt.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {breakdown.points_of_disagreement.length > 0 && (
                <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
                  <h3 className="text-xs font-bold tracking-wider text-amber-700 uppercase dark:text-amber-400">
                    Core Tensions
                  </h3>
                  <ul className="mt-2.5 space-y-2 text-sm text-zinc-800 dark:text-zinc-200">
                    {breakdown.points_of_disagreement.map((pt, i) => (
                      <li key={i} className="flex gap-2.5 leading-relaxed">
                        <span
                          aria-hidden="true"
                          className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                        />
                        <span>{pt.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          <RoundtableDrawer
            storyId={briefing.story_id}
            facetsContext={facetsContext}
          />
        </>
      )}
    </div>
  );
}
