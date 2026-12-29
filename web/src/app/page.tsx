import { FeedFilterBar } from "@/components/FeedFilterBar";
import { fetchFeedData } from "@/lib/supabase";

export const revalidate = 21600;

export default async function HomePage() {
  const { briefings, facetStoryIds } = await fetchFeedData();

  return (
    <div className="space-y-6">
      <section className="space-y-2.5 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wider text-zinc-500 uppercase">
          <span>Updated Every 6 Hours</span>
          <span>·</span>
          <span>Under 500 Words</span>
          <span>·</span>
          <span>8 Global Regions</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-950 sm:text-3xl dark:text-zinc-50">
          Multi-Perspective Briefings
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
          Calibrated briefings across global outlets, paired with cited
          stakeholder Facets, conditional Gen Z impact analysis, and{" "}
          <span className="font-medium text-zinc-800 dark:text-zinc-200">
            The Roundtable — Devil&apos;s Advocate
          </span>
          .
        </p>
      </section>

      <FeedFilterBar
        briefings={briefings}
        facetStoryIdList={Array.from(facetStoryIds)}
      />
    </div>
  );
}
