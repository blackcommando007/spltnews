import Link from "next/link";
import { notFound } from "next/navigation";
import type { DebateFacetsContext } from "@/app/api/debate/route";
import { BriefingVisualHeader } from "@/components/BriefingVisualHeader";
import { RoundtableDrawer } from "@/components/RoundtableDrawer";
import { getOutletUrl } from "@/lib/seed";
import { fetchStaticStoryIds, fetchStoryWithFacets } from "@/lib/supabase";

export const revalidate = 21600;

export async function generateStaticParams() {
  return fetchStaticStoryIds();
}

const CLAIM_TYPE_STYLES: Record<string, string> = {
  fact: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900",
  causal: "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900",
  value: "bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-900",
  prediction:
    "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900",
};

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
        <a
          href="#roundtable-debate"
          className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          Challenge This Take · Open Debate Room ↓
        </a>
      </div>

      <section className="overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
        <BriefingVisualHeader story={briefing} variant="hero" />
        <div className="space-y-2.5 p-5 sm:p-7">
          <div className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">
            Stakeholder Facets & Debate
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
        </div>
      </section>

      {!breakdown ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="text-base font-semibold">Briefing Summary</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
              {briefing.body.what_happened} {briefing.body.why_it_matters}
            </p>
            <p className="mt-3 text-xs text-zinc-500">
              Full four-stakeholder Facet citations for this story are still
              being compiled. Jump into{" "}
              <a
                href="#roundtable-debate"
                className="font-semibold text-zinc-900 underline underline-offset-2 dark:text-zinc-100"
              >
                The Roundtable — Devil&apos;s Advocate
              </a>{" "}
              below to challenge this briefing now.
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
                className="flex flex-col rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    Facet {index + 1}
                  </span>
                  <div className="flex flex-wrap justify-end gap-1 text-[11px] text-zinc-500">
                    {facet.source_outlets.map((outlet) => (
                      <a
                        key={outlet}
                        href={getOutletUrl(outlet)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline decoration-zinc-300 underline-offset-2 hover:text-zinc-900 dark:decoration-zinc-700 dark:hover:text-zinc-100"
                      >
                        {outlet}
                      </a>
                    ))}
                  </div>
                </div>

                <h2 className="mt-2.5 text-lg font-semibold leading-snug">
                  {facet.stakeholder}
                </h2>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                    Interest:
                  </span>{" "}
                  {facet.interest}
                </p>
                <p className="mt-2.5 text-sm leading-relaxed text-zinc-800 dark:text-zinc-200">
                  {facet.stance_summary}
                </p>

                <div className="mt-4 space-y-2.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                    Cited Claims
                  </h3>
                  {facet.claims.map((claim) => (
                    <div
                      key={claim.claim_id}
                      className="rounded-lg border border-zinc-100 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-950/60"
                    >
                      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            CLAIM_TYPE_STYLES[claim.claim_type] ??
                            "border-zinc-200 bg-zinc-100 text-zinc-700"
                          }`}
                        >
                          {claim.claim_type}
                        </span>
                        <span className="text-[10px] text-zinc-500">
                          conf: {claim.confidence}
                        </span>
                      </div>
                      <p className="leading-relaxed text-zinc-800 dark:text-zinc-200">
                        {claim.claim_text}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {claim.citations.map((cid) => (
                          <a
                            key={cid}
                            href={`#chunk-${cid}`}
                            className="rounded bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-700 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-zinc-300"
                          >
                            [{cid}]
                          </a>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {facet.strongest_counterpoint && (
                  <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50/70 p-3 text-xs dark:border-rose-900/60 dark:bg-rose-950/25">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-rose-800 dark:text-rose-300">
                      Strongest Counterpoint
                    </h3>
                    <p className="mt-1 leading-relaxed text-rose-950 dark:text-rose-100">
                      {facet.strongest_counterpoint.counterpoint_text}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {facet.strongest_counterpoint.citations.map((cid) => (
                        <a
                          key={cid}
                          href={`#chunk-${cid}`}
                          className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[10px] text-rose-800 hover:bg-rose-200 dark:bg-rose-900/50 dark:text-rose-200"
                        >
                          [{cid}]
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            ))}
          </div>

          {(breakdown.points_of_agreement.length > 0 ||
            breakdown.points_of_disagreement.length > 0) && (
            <section className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                  Points of Agreement
                </h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {breakdown.points_of_agreement.map((pt, i) => (
                    <li key={i} className="leading-relaxed">
                      {pt.text}{" "}
                      <span className="inline-flex flex-wrap gap-1 align-middle">
                        {pt.citations.map((cid) => (
                          <a
                            key={cid}
                            href={`#chunk-${cid}`}
                            className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                          >
                            [{cid}]
                          </a>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                  Points of Disagreement
                </h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {breakdown.points_of_disagreement.map((pt, i) => (
                    <li key={i} className="leading-relaxed">
                      {pt.text}{" "}
                      <span className="inline-flex flex-wrap gap-1 align-middle">
                        {pt.citations.map((cid) => (
                          <a
                            key={cid}
                            href={`#chunk-${cid}`}
                            className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                          >
                            [{cid}]
                          </a>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          {breakdown.coverage_gaps.length > 0 && (
            <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
              <h3 className="font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                Coverage Gaps
              </h3>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                {breakdown.coverage_gaps.map((gap, idx) => (
                  <li key={idx}>{gap}</li>
                ))}
              </ul>
            </section>
          )}

          <RoundtableDrawer
            storyId={briefing.story_id}
            facetsContext={facetsContext}
          />

          {breakdown.source_chunks.length > 0 && (
            <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                Source Chunks Reference
              </h3>
              <div className="mt-3 space-y-2">
                {breakdown.source_chunks.map((chunk) => (
                  <div
                    key={chunk.chunk_id}
                    id={`chunk-${chunk.chunk_id}`}
                    className="scroll-mt-20 rounded-lg border border-zinc-100 bg-zinc-50 p-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/60"
                  >
                    <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                      [{chunk.chunk_id}]
                    </span>{" "}
                    <span className="font-medium text-zinc-500">
                      ({chunk.outlet})
                    </span>
                    <span className="ml-1 text-zinc-700 dark:text-zinc-300">
                      {chunk.text}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
