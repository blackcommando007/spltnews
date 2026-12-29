"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { BriefingVisualHeader } from "@/components/BriefingVisualHeader";
import {
  type Briefing,
  formatMechanismLabel,
  getOutletUrl,
} from "@/lib/seed";
import {
  matchesBriefingFilter,
  type PrimaryCategoryId,
  storyMatchesCategory,
  storyMatchesSubTag,
  TAXONOMY_CATEGORIES,
} from "@/lib/taxonomy";

export interface FeedFilterBarProps {
  briefings: Briefing[];
  facetStoryIdList: string[];
}

export function FeedFilterBar({
  briefings,
  facetStoryIdList,
}: FeedFilterBarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] =
    useState<PrimaryCategoryId | null>(null);
  const [activeSubTag, setActiveSubTag] = useState<string | null>(null);

  const facetStoryIds = useMemo(
    () => new Set(facetStoryIdList),
    [facetStoryIdList]
  );

  const activeCategoryObj = useMemo(
    () => TAXONOMY_CATEGORIES.find((c) => c.id === activeCategory) ?? null,
    [activeCategory]
  );

  const filteredBriefings = useMemo(() => {
    return briefings.filter((story) =>
      matchesBriefingFilter({
        story,
        categoryId: activeCategory,
        subTag: activeSubTag,
        query: searchQuery,
      })
    );
  }, [briefings, activeCategory, activeSubTag, searchQuery]);

  const hasActiveFilters =
    activeCategory !== null ||
    activeSubTag !== null ||
    searchQuery.trim().length > 0;

  function handleSelectCategory(catId: PrimaryCategoryId | null) {
    if (catId === null || catId === activeCategory) {
      setActiveCategory(catId === activeCategory ? null : null);
      setActiveSubTag(null);
      return;
    }
    setActiveCategory(catId);
    setActiveSubTag(null);
  }

  function handleCardJumpFilter(
    catId: PrimaryCategoryId,
    subTag: string | null
  ) {
    setActiveCategory(catId);
    setActiveSubTag(subTag);
  }

  function clearFilters() {
    setSearchQuery("");
    setActiveCategory(null);
    setActiveSubTag(null);
  }

  return (
    <div className="space-y-6">
      {/* 2-Level Search & Category Filter Bar */}
      <section
        aria-label="Filter briefings by keyword, category, and sub-tag"
        className="rounded-2xl border border-zinc-200/90 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 sm:p-5"
      >
        {/* Keyword Search Input */}
        <div className="relative">
          <svg
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400"
            aria-hidden="true"
          >
            <circle cx="9" cy="9" r="5.8" />
            <path d="M13.5 13.5L17 17" strokeLinecap="round" />
          </svg>
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search briefings, topics, outlets, or regions..."
            aria-label="Search briefings"
            className="w-full rounded-xl border border-zinc-200 bg-zinc-50/80 py-2.5 pr-9 pl-10 text-sm text-zinc-900 placeholder:text-zinc-400 transition-colors focus:border-zinc-900 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-100 dark:focus:border-zinc-300 dark:focus:bg-zinc-950"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search text"
              className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1 text-xs text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              ✕
            </button>
          )}
        </div>

        {/* Level 1: Primary Category Pills */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleSelectCategory(null)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
              activeCategory === null
                ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900"
                : "border border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            All
          </button>

          {TAXONOMY_CATEGORIES.map((category) => {
            const isSelected = activeCategory === category.id;
            const categoryCount = briefings.filter((s) =>
              storyMatchesCategory(s, category.id)
            ).length;

            return (
              <button
                key={category.id}
                type="button"
                onClick={() => handleSelectCategory(category.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  isSelected
                    ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900"
                    : "border border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
                }`}
              >
                <span>{category.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                    isSelected
                      ? "bg-white/20 text-white dark:bg-zinc-900/15 dark:text-zinc-900"
                      : "bg-zinc-200/80 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                  }`}
                >
                  {categoryCount}
                </span>
              </button>
            );
          })}
        </div>

        {/* Level 2: Expandable Nested Sub-Tag Pills */}
        {activeCategoryObj && (
          <div className="mt-3 rounded-xl border border-zinc-200/80 bg-zinc-50/90 p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="font-semibold tracking-wide text-zinc-500 uppercase">
                {activeCategoryObj.label} Sub-Tags
              </span>
              {activeSubTag && (
                <button
                  type="button"
                  onClick={() => setActiveSubTag(null)}
                  className="font-medium text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  All {activeCategoryObj.label}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveSubTag(null)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  activeSubTag === null
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "border border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                }`}
              >
                All {activeCategoryObj.label}
              </button>

              {activeCategoryObj.subTags.map((subTag) => {
                const isSubSelected = activeSubTag === subTag;
                const subCount = briefings.filter((s) =>
                  storyMatchesSubTag(s, activeCategoryObj.id, subTag)
                ).length;

                return (
                  <button
                    key={subTag}
                    type="button"
                    onClick={() =>
                      setActiveSubTag((prev) =>
                        prev === subTag ? null : subTag
                      )
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      isSubSelected
                        ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                        : "border border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    }`}
                  >
                    <span>{subTag}</span>
                    <span
                      className={`font-mono text-[10px] ${
                        isSubSelected
                          ? "text-white/80 dark:text-zinc-700"
                          : "text-zinc-400"
                      }`}
                    >
                      {subCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Live Story Count & Clear Filters */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-3 text-xs text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
          <div>
            Showing{" "}
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              {filteredBriefings.length}
            </span>{" "}
            of {briefings.length}{" "}
            {briefings.length === 1 ? "briefing" : "briefings"}
            {activeCategoryObj && (
              <span>
                {" "}
                in{" "}
                <span className="font-medium text-zinc-800 dark:text-zinc-200">
                  {activeCategoryObj.label}
                  {activeSubTag ? ` → ${activeSubTag}` : ""}
                </span>
              </span>
            )}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 font-semibold text-zinc-800 underline underline-offset-2 hover:text-zinc-950 dark:text-zinc-200 dark:hover:text-white"
            >
              Clear filters
            </button>
          )}
        </div>
      </section>

      {/* Editorial Briefing Cards */}
      {filteredBriefings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-10 text-center dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            No briefings match this filter yet
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Try broadening your sub-tag selection or clearing the active search
            filter.
          </p>
          <button
            type="button"
            onClick={clearFilters}
            className="mt-4 rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="space-y-7">
          {filteredBriefings.map((story) => {
            const hasFacets = facetStoryIds.has(story.story_id);

            return (
              <article
                key={story.story_id}
                className="group overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-xs transition-shadow hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900"
              >
                <BriefingVisualHeader
                  story={story}
                  variant="card"
                  onSelectFilter={handleCardJumpFilter}
                />

                <div className="p-5 sm:p-7">
                  {/* Headline & Editorial Dek */}
                  <header className="space-y-2 border-b border-zinc-100 pb-4 dark:border-zinc-800/80">
                    <h2 className="text-xl leading-snug font-bold tracking-tight text-zinc-950 sm:text-2xl dark:text-zinc-50">
                      <Link
                        href={`/facets/${story.story_id}`}
                        prefetch={false}
                        className="decoration-zinc-400 underline-offset-4 hover:underline"
                      >
                        {story.headline}
                      </Link>
                    </h2>
                    <p className="text-sm leading-relaxed font-medium text-zinc-600 sm:text-[15px] dark:text-zinc-300">
                      {story.dek}
                    </p>
                  </header>

                  {/* 3-Part Structured Briefing Body */}
                  <div className="mt-5 space-y-4 text-sm leading-relaxed text-zinc-800 sm:text-[15px] sm:leading-7 dark:text-zinc-200">
                    <div className="border-l-2 border-zinc-900 pl-3.5 dark:border-zinc-200">
                      <h3 className="text-[11px] font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                        What Happened
                      </h3>
                      <p className="mt-1">{story.body.what_happened}</p>
                    </div>

                    <div className="border-l-2 border-zinc-300 pl-3.5 dark:border-zinc-700">
                      <h3 className="text-[11px] font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                        Why It Matters
                      </h3>
                      <p className="mt-1">{story.body.why_it_matters}</p>
                    </div>

                    <div className="border-l-2 border-zinc-200 pl-3.5 dark:border-zinc-800">
                      <h3 className="text-[11px] font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                        What Happens Next
                      </h3>
                      <p className="mt-1">{story.body.what_happens_next}</p>
                    </div>
                  </div>

                  {/* Conditional Gen Z Structural Implications Callout */}
                  {story.include_gen_z_implications &&
                    story.gen_z_implications && (
                      <div className="mt-6 rounded-xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/90 via-indigo-50/40 to-sky-50/50 p-4 sm:p-5 dark:border-indigo-900/60 dark:from-indigo-950/40 dark:via-indigo-950/25 dark:to-sky-950/20">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-bold tracking-wider text-indigo-900 uppercase dark:text-indigo-300">
                            What This Means for Us
                          </h3>
                          {story.gen_z_mechanism && (
                            <span className="rounded-full border border-indigo-200 bg-white/80 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/80 dark:text-indigo-200">
                              {formatMechanismLabel(story.gen_z_mechanism)}
                            </span>
                          )}
                        </div>
                        <p className="mt-2 text-sm leading-relaxed text-indigo-950 dark:text-indigo-100">
                          {story.gen_z_implications}
                        </p>
                      </div>
                    )}

                  {story.uncertainties.length > 0 && (
                    <p className="mt-4 rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-950/60 dark:text-zinc-400">
                      <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                        Open Uncertainty:
                      </span>{" "}
                      {story.uncertainties.join(" ")}
                    </p>
                  )}

                  {/* Footer: Source Attribution & Facets / Debate CTA */}
                  <footer className="mt-6 flex flex-col gap-3.5 border-t border-zinc-100 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                      <span className="mr-0.5 font-semibold text-zinc-500">
                        Sources:
                      </span>
                      {story.source_outlets.map((outlet) => (
                        <a
                          key={outlet}
                          href={getOutletUrl(outlet)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-400 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:text-white"
                        >
                          {outlet} ↗
                        </a>
                      ))}
                    </div>

                    <Link
                      href={`/facets/${story.story_id}`}
                      prefetch={false}
                      className={`inline-flex shrink-0 items-center justify-center rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors ${
                        hasFacets
                          ? "bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
                          : "border border-zinc-300 text-zinc-800 hover:border-zinc-500 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      }`}
                    >
                      {hasFacets
                        ? "Explore Facets & Debate →"
                        : "Open Briefing & Debate →"}
                    </Link>
                  </footer>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
