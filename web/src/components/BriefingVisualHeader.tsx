"use client";

import { useState } from "react";
import { type Briefing, formatPublishedDate } from "@/lib/seed";
import {
  type EditorialThemeId,
  estimateReadTime,
  findParentCategoryForSubTag,
  getEditorialCategoryLabel,
  inferEditorialTheme,
  inferStorySubTags,
  type PrimaryCategoryId,
} from "@/lib/taxonomy";

const THEME_GRADIENTS: Record<EditorialThemeId, string> = {
  tech: "bg-gradient-to-br from-slate-950 via-indigo-950 to-cyan-950",
  "markets-economy":
    "bg-gradient-to-br from-slate-950 via-emerald-950 to-teal-950",
  geopolitics: "bg-gradient-to-br from-zinc-950 via-stone-900 to-amber-950",
  sports: "bg-gradient-to-br from-zinc-950 via-rose-950 to-orange-950",
  "climate-science":
    "bg-gradient-to-br from-slate-950 via-sky-950 to-emerald-950",
  "culture-entertainment":
    "bg-gradient-to-br from-zinc-950 via-purple-950 to-fuchsia-950",
  "current-affairs":
    "bg-gradient-to-br from-zinc-950 via-slate-900 to-zinc-800",
};

const THEME_ACCENT_PILL: Record<EditorialThemeId, string> = {
  tech: "border-cyan-400/30 bg-cyan-400/15 text-cyan-100",
  "markets-economy":
    "border-emerald-400/30 bg-emerald-400/15 text-emerald-100",
  geopolitics: "border-amber-400/30 bg-amber-400/15 text-amber-100",
  sports: "border-orange-400/30 bg-orange-400/15 text-orange-100",
  "climate-science": "border-sky-400/30 bg-sky-400/15 text-sky-100",
  "culture-entertainment":
    "border-fuchsia-400/30 bg-fuchsia-400/15 text-fuchsia-100",
  "current-affairs": "border-zinc-400/30 bg-zinc-400/15 text-zinc-100",
};

function CategoryIcon({ theme }: { theme: EditorialThemeId }) {
  if (theme === "tech") {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="h-3.5 w-3.5"
        aria-hidden="true"
      >
        <rect x="5" y="5" width="10" height="10" rx="2" />
        <path d="M8 2v3M12 2v3M8 15v3M12 15v3M2 8h3M2 12h3M15 8h3M15 12h3" />
      </svg>
    );
  }
  if (theme === "markets-economy") {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        className="h-3.5 w-3.5"
        aria-hidden="true"
      >
        <path d="M3 14.5l4.2-4.2 3.2 2.8L17 6.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M13.5 6.5H17V10" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (theme === "sports") {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="h-3.5 w-3.5"
        aria-hidden="true"
      >
        <circle cx="10" cy="10" r="7" />
        <path d="M5.2 6.8c2.8 1.5 6.8 1.5 9.6 0M5.2 13.2c2.8-1.5 6.8-1.5 9.6 0M10 3v14" />
      </svg>
    );
  }
  if (theme === "climate-science") {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="h-3.5 w-3.5"
        aria-hidden="true"
      >
        <path d="M10 2.8v2.4M10 14.8v2.4M4.9 4.9l1.7 1.7M13.4 13.4l1.7 1.7M2.8 10h2.4M14.8 10h2.4M4.9 15.1l1.7-1.7M13.4 6.6l1.7-1.7" strokeLinecap="round" />
        <circle cx="10" cy="10" r="3.2" />
      </svg>
    );
  }
  if (theme === "culture-entertainment") {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="h-3.5 w-3.5"
        aria-hidden="true"
      >
        <rect x="3" y="4.5" width="14" height="11" rx="2" />
        <path d="M8.5 8l4 2-4 2V8z" fill="currentColor" />
      </svg>
    );
  }
  if (theme === "current-affairs") {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="h-3.5 w-3.5"
        aria-hidden="true"
      >
        <rect x="3.5" y="3.5" width="13" height="13" rx="2" />
        <path d="M6.5 7.5h7M6.5 10.5h7M6.5 13.5h4.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      className="h-3.5 w-3.5"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="7" />
      <ellipse cx="10" cy="10" rx="3.2" ry="7" />
      <path d="M3.3 10h13.4" />
    </svg>
  );
}

function GeometricBackdrop({ theme }: { theme: EditorialThemeId }) {
  if (theme === "tech") {
    return (
      <svg
        viewBox="0 0 600 180"
        fill="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <pattern
            id="tech-grid"
            width="36"
            height="36"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 36 0 L 0 0 0 36"
              stroke="rgba(103,232,249,0.16)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width="600" height="180" fill="url(#tech-grid)" />
        <circle
          cx="490"
          cy="52"
          r="64"
          stroke="rgba(129,140,248,0.35)"
          strokeWidth="1.5"
        />
        <circle
          cx="490"
          cy="52"
          r="34"
          stroke="rgba(34,211,238,0.4)"
          strokeDasharray="4 4"
          strokeWidth="1.5"
        />
        <path
          d="M360 135 L430 75 L515 75 L565 30"
          stroke="rgba(56,189,248,0.45)"
          strokeWidth="1.8"
        />
        <circle cx="430" cy="75" r="3.5" fill="rgba(103,232,249,0.8)" />
        <circle cx="515" cy="75" r="3.5" fill="rgba(129,140,248,0.8)" />
      </svg>
    );
  }

  if (theme === "markets-economy") {
    return (
      <svg
        viewBox="0 0 600 180"
        fill="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <path
          d="M0 140 H600 M0 100 H600 M0 60 H600"
          stroke="rgba(110,231,183,0.14)"
          strokeWidth="1"
        />
        <path
          d="M280 142 C340 134, 365 92, 415 98 C465 104, 495 52, 585 34"
          stroke="rgba(52,211,153,0.55)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          d="M310 156 C370 146, 405 118, 460 112 C510 106, 540 78, 595 66"
          stroke="rgba(45,212,191,0.3)"
          strokeWidth="1.5"
          strokeDasharray="5 5"
        />
        <circle cx="415" cy="98" r="3.5" fill="rgba(110,231,183,0.85)" />
        <circle cx="585" cy="34" r="4" fill="rgba(52,211,153,0.9)" />
      </svg>
    );
  }

  if (theme === "sports") {
    return (
      <svg
        viewBox="0 0 600 180"
        fill="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <circle
          cx="520"
          cy="90"
          r="82"
          stroke="rgba(251,146,60,0.32)"
          strokeWidth="1.6"
        />
        <circle
          cx="520"
          cy="90"
          r="46"
          stroke="rgba(251,113,133,0.35)"
          strokeWidth="1.4"
        />
        <path
          d="M330 165 L445 15 M375 165 L490 15"
          stroke="rgba(253,186,116,0.22)"
          strokeWidth="1.5"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 600 180"
      fill="none"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <ellipse
        cx="500"
        cy="95"
        rx="95"
        ry="68"
        stroke="rgba(251,191,36,0.28)"
        strokeWidth="1.4"
      />
      <ellipse
        cx="500"
        cy="95"
        rx="48"
        ry="68"
        stroke="rgba(245,158,11,0.26)"
        strokeWidth="1.2"
      />
      <path
        d="M390 95 H600 M415 58 H585 M415 132 H585"
        stroke="rgba(253,230,138,0.18)"
        strokeWidth="1"
      />
    </svg>
  );
}

export interface BriefingVisualHeaderProps {
  story: Briefing;
  variant?: "card" | "hero";
  onSelectFilter?: (categoryId: PrimaryCategoryId, subTag: string | null) => void;
}

export function BriefingVisualHeader({
  story,
  variant = "card",
  onSelectFilter,
}: BriefingVisualHeaderProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const theme = inferEditorialTheme(story);
  const categoryLabel = getEditorialCategoryLabel(theme);
  const subTags = inferStorySubTags(story, 3);
  const readTime = estimateReadTime(story);
  const formattedDate = formatPublishedDate(story.published_at);

  const imageUrl = story.image_url?.trim() || null;
  const showImage = Boolean(imageUrl && failedUrl !== imageUrl);

  const heightClass =
    variant === "hero"
      ? "min-h-[148px] sm:min-h-[168px]"
      : "min-h-[126px] sm:min-h-[138px]";

  return (
    <div
      className={`relative flex flex-col justify-between overflow-hidden px-5 py-4 text-white sm:px-6 ${heightClass} ${THEME_GRADIENTS[theme]}`}
    >
      {showImage && imageUrl ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt={story.headline}
            loading="lazy"
            decoding="async"
            onError={() => setFailedUrl(imageUrl)}
            className="absolute inset-0 h-full w-full object-cover opacity-55 transition-transform duration-500 group-hover:scale-[1.02]"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/45 to-black/40" />
        </>
      ) : (
        <GeometricBackdrop theme={theme} />
      )}

      {/* Top Row: Primary Category + Canonical Sub-tags + Read Time */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {onSelectFilter ? (
            <button
              type="button"
              onClick={() => onSelectFilter(theme, null)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide backdrop-blur-xs transition-opacity hover:opacity-90 ${THEME_ACCENT_PILL[theme]}`}
            >
              <CategoryIcon theme={theme} />
              <span>{categoryLabel}</span>
            </button>
          ) : (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide backdrop-blur-xs ${THEME_ACCENT_PILL[theme]}`}
            >
              <CategoryIcon theme={theme} />
              <span>{categoryLabel}</span>
            </span>
          )}

          {subTags.map((tag) => {
            const parentCat = findParentCategoryForSubTag(tag) ?? theme;
            return onSelectFilter ? (
              <button
                key={tag}
                type="button"
                onClick={() => onSelectFilter(parentCat, tag)}
                className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white/90 backdrop-blur-xs transition-colors hover:bg-white/20"
              >
                {tag}
              </button>
            ) : (
              <span
                key={tag}
                className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white/90 backdrop-blur-xs"
              >
                {tag}
              </span>
            );
          })}
        </div>

        <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/25 px-2.5 py-0.5 font-mono text-[11px] font-medium text-white/90 backdrop-blur-xs">
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="h-3 w-3 opacity-80"
            aria-hidden="true"
          >
            <circle cx="8" cy="8" r="6" />
            <path d="M8 4.8V8l2.2 1.4" strokeLinecap="round" />
          </svg>
          {readTime}
        </span>
      </div>

      {/* Bottom Row: Regions & Publication Date */}
      <div className="relative z-10 mt-6 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {story.regions.map((region) =>
            onSelectFilter ? (
              <button
                key={region}
                type="button"
                onClick={() => onSelectFilter("regions", region)}
                className="rounded bg-white/15 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-white uppercase backdrop-blur-xs transition-colors hover:bg-white/25"
              >
                {region}
              </button>
            ) : (
              <span
                key={region}
                className="rounded bg-white/15 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-white uppercase backdrop-blur-xs"
              >
                {region}
              </span>
            )
          )}
          <span className="text-[11px] text-white/70">
            {story.source_outlets.length}{" "}
            {story.source_outlets.length === 1 ? "outlet" : "outlets"}
          </span>
        </div>

        {formattedDate && (
          <time
            dateTime={story.published_at}
            className="text-xs font-medium text-white/85"
          >
            {formattedDate}
          </time>
        )}
      </div>
    </div>
  );
}
