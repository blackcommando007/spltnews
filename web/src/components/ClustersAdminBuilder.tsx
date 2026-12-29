"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import {
  type AdminClusterGameRecord,
  type ClusterGroupInput,
  fetchAdminClusterGames,
  isScheduledFuture,
  localDateTimeToIso,
  saveAdminClusterGame,
  slugifyTitle,
  toLocalDateTimeInputValue,
} from "@/lib/adminGames";
import { type ClusterTier, formatPublishedDate } from "@/lib/seed";

const TIER_META: Array<{
  tier: ClusterTier;
  colorLabel: string;
  cardBorder: string;
  badgeClass: string;
}> = [
  {
    tier: "Tier 1",
    colorLabel: "Green · Easiest",
    cardBorder: "border-emerald-300 dark:border-emerald-900/70",
    badgeClass: "bg-emerald-200 text-emerald-950",
  },
  {
    tier: "Tier 2",
    colorLabel: "Yellow · Moderate",
    cardBorder: "border-yellow-300 dark:border-yellow-900/70",
    badgeClass: "bg-yellow-200 text-yellow-950",
  },
  {
    tier: "Tier 3",
    colorLabel: "Orange · Tricky",
    cardBorder: "border-orange-300 dark:border-orange-900/70",
    badgeClass: "bg-orange-200 text-orange-950",
  },
  {
    tier: "Tier 4",
    colorLabel: "Red · Hardest",
    cardBorder: "border-rose-300 dark:border-rose-900/70",
    badgeClass: "bg-rose-300 text-rose-950",
  },
];

function createEmptyGroups(): ClusterGroupInput[] {
  return TIER_META.map((m) => ({
    tier: m.tier,
    category: "",
    items: ["", "", "", ""],
    explanation: "",
    link_url: "",
  }));
}

export function ClustersAdminBuilder() {
  const { session, user, isAdmin, loading } = useAuth();

  const [existingGames, setExistingGames] = useState<AdminClusterGameRecord[]>(
    []
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [publishAtLocal, setPublishAtLocal] = useState(() =>
    toLocalDateTimeInputValue()
  );
  const [groups, setGroups] = useState<ClusterGroupInput[]>(createEmptyGroups);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!session || !isAdmin) return;
    const activeSession = session;
    let cancelled = false;

    async function loadGames() {
      const rows = await fetchAdminClusterGames(activeSession);
      if (cancelled) return;
      setExistingGames(rows);
    }

    void loadGames();
    return () => {
      cancelled = true;
    };
  }, [session, isAdmin]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-10 w-56 animate-pulse rounded-xl bg-zinc-200 dark:bg-zinc-800" />
        <div className="h-64 animate-pulse rounded-2xl bg-zinc-100 dark:bg-zinc-900" />
      </div>
    );
  }

  if (!user || !isAdmin) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-xs dark:border-zinc-800 dark:bg-zinc-900 sm:p-8">
        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-amber-900 uppercase dark:bg-amber-950 dark:text-amber-300">
          Admin Access Required
        </span>
        <h1 className="mt-3 text-xl font-bold tracking-tight">
          Editor Permissions Needed
        </h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          {!user
            ? "Sign in with an admin account to create or schedule Briefing Clusters puzzles."
            : "Your signed-in account does not have admin privileges to publish or edit Briefing Clusters games."}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          {!user && (
            <Link
              href="/login"
              prefetch={false}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              Log in
            </Link>
          )}
          <Link
            href="/games/clusters"
            prefetch={false}
            className="rounded-xl border border-zinc-300 px-4 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            ← Back to Briefing Clusters
          </Link>
        </div>
      </div>
    );
  }

  function handleTitleChange(nextTitle: string) {
    setTitle(nextTitle);
    if (!slugTouched) {
      setSlug(slugifyTitle(nextTitle));
    }
  }

  function resetToNewGame() {
    setEditingId(null);
    setTitle("");
    setSlug("");
    setSlugTouched(false);
    setPublishAtLocal(toLocalDateTimeInputValue());
    setGroups(createEmptyGroups());
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  function loadRecordIntoEditor(record: AdminClusterGameRecord) {
    setEditingId(record.id);
    setTitle(record.title);
    setSlug(record.slug);
    setSlugTouched(true);
    setPublishAtLocal(toLocalDateTimeInputValue(record.publish_at));

    const loadedGroups: ClusterGroupInput[] = TIER_META.map((meta, idx) => {
      const src = record.groups?.[idx];
      const rawItems = Array.isArray(src?.items) ? src.items : [];
      return {
        tier: meta.tier,
        category: src?.category ?? "",
        items: [
          rawItems[0] ?? "",
          rawItems[1] ?? "",
          rawItems[2] ?? "",
          rawItems[3] ?? "",
        ],
        explanation: src?.explanation ?? "",
        link_url: src?.link_url ?? "",
      };
    });

    setGroups(loadedGroups);
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  function updateGroupField(
    groupIdx: number,
    field: "category" | "explanation" | "link_url",
    value: string
  ) {
    setGroups((prev) =>
      prev.map((g, idx) => (idx === groupIdx ? { ...g, [field]: value } : g))
    );
  }

  function updateTileWord(groupIdx: number, tileIdx: number, value: string) {
    setGroups((prev) =>
      prev.map((g, idx) => {
        if (idx !== groupIdx) return g;
        const nextItems: [string, string, string, string] = [...g.items];
        nextItems[tileIdx] = value;
        return { ...g, items: nextItems };
      })
    );
  }

  const previewPublishIso = (() => {
    try {
      return localDateTimeToIso(publishAtLocal);
    } catch {
      return undefined;
    }
  })();
  const isPreviewFuture = isScheduledFuture(previewPublishIso);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!session) return;

    setErrorMsg(null);
    setSuccessMsg(null);

    const cleanTitle = title.trim();
    const cleanSlug = slugifyTitle(slug);
    if (!cleanTitle) {
      setErrorMsg("Game Title is required.");
      return;
    }
    if (!cleanSlug) {
      setErrorMsg("A valid URL Slug is required.");
      return;
    }

    let publishAtIso: string;
    try {
      publishAtIso = localDateTimeToIso(publishAtLocal);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Invalid publish timestamp."
      );
      return;
    }

    const seenTiles = new Set<string>();
    const normalizedGroups: ClusterGroupInput[] = [];

    for (let gIdx = 0; gIdx < groups.length; gIdx += 1) {
      const grp = groups[gIdx];
      const cat = grp.category.trim();
      const exp = grp.explanation.trim();
      if (!cat) {
        setErrorMsg(`Please enter a Category Name for ${grp.tier}.`);
        return;
      }
      if (!exp) {
        setErrorMsg(`Please enter an Explanation for ${grp.tier}.`);
        return;
      }

      const cleanItems: string[] = [];
      for (let tIdx = 0; tIdx < 4; tIdx += 1) {
        const word = grp.items[tIdx].trim().toUpperCase();
        if (!word) {
          setErrorMsg(
            `Please fill Tile ${tIdx + 1} in ${grp.tier} (${cat}). All 16 tiles are required.`
          );
          return;
        }
        if (seenTiles.has(word)) {
          setErrorMsg(
            `Duplicate tile "${word}" detected. All 16 tiles across the 4 groups must be distinct.`
          );
          return;
        }
        seenTiles.add(word);
        cleanItems.push(word);
      }

      const linkUrl = grp.link_url?.trim();
      normalizedGroups.push({
        tier: grp.tier,
        category: cat,
        items: [cleanItems[0], cleanItems[1], cleanItems[2], cleanItems[3]],
        explanation: exp,
        ...(linkUrl ? { link_url: linkUrl } : {}),
      });
    }

    setSaving(true);
    try {
      const saved = await saveAdminClusterGame(session, {
        id: editingId,
        title: cleanTitle,
        slug: cleanSlug,
        publishAtIso,
        groups: normalizedGroups,
      });

      setSlug(saved.slug);
      setEditingId(saved.id);
      setExistingGames((prev) => {
        const without = prev.filter((item) => item.id !== saved.id);
        return [saved, ...without].sort(
          (a, b) => Date.parse(b.publish_at) - Date.parse(a.publish_at)
        );
      });

      const statusLabel = isScheduledFuture(saved.publish_at)
        ? "Saved as Scheduled / Draft — it will go live automatically at the scheduled time."
        : "Published live to Briefing Clusters!";
      setSuccessMsg(statusLabel);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save game."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/games/clusters"
          prefetch={false}
          className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          ← Back to Briefing Clusters
        </Link>
        {editingId && (
          <button
            type="button"
            onClick={resetToNewGame}
            className="rounded-full border border-zinc-300 px-3.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            + Start New Blank Puzzle
          </button>
        )}
      </div>

      <header className="space-y-1.5 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-amber-900 uppercase dark:bg-amber-950 dark:text-amber-300">
            Admin Game Studio
          </span>
          {isPreviewFuture ? (
            <span className="rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-zinc-950 uppercase">
              Scheduled / Draft
            </span>
          ) : (
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-emerald-900 uppercase dark:bg-emerald-950 dark:text-emerald-300">
              Publishes Immediately
            </span>
          )}
        </div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          {editingId
            ? "Edit Briefing Clusters Puzzle"
            : "New Briefing Clusters Puzzle"}
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Configure 4 thematic tiers (16 unique tiles) and schedule when the
          puzzle goes live for readers.
        </p>
      </header>

      {/* Existing & Scheduled Games List */}
      {existingGames.length > 0 && (
        <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 sm:p-5">
          <h2 className="text-xs font-bold tracking-wider text-zinc-500 uppercase">
            Existing & Scheduled Puzzles ({existingGames.length})
          </h2>
          <div className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800">
            {existingGames.map((item) => {
              const isDraft = isScheduledFuture(item.publish_at);
              const isActiveEdit = editingId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {item.title}
                      </span>
                      {isDraft ? (
                        <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold tracking-wide text-zinc-950 uppercase">
                          Scheduled / Draft
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900 uppercase dark:bg-emerald-950 dark:text-emerald-300">
                          Live
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-zinc-500">
                      /{item.slug} · Publish:{" "}
                      {formatPublishedDate(item.publish_at) || item.publish_at}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => loadRecordIntoEditor(item)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                      isActiveEdit
                        ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                        : "border border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    }`}
                  >
                    {isActiveEdit ? "Editing" : "Edit"}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
        >
          <span>{successMsg}</span>
          <Link
            href="/games/clusters"
            prefetch={false}
            className="font-bold underline underline-offset-2"
          >
            View on Briefing Clusters →
          </Link>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Metadata & Schedule Card */}
        <section className="grid gap-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs sm:grid-cols-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="space-y-1.5 sm:col-span-1">
            <label
              htmlFor="cluster-title"
              className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              Game Title
            </label>
            <input
              id="cluster-title"
              type="text"
              required
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="e.g. Chips, rates and trade"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-1">
            <label
              htmlFor="cluster-slug"
              className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              Slug (unique URL key)
            </label>
            <input
              id="cluster-slug"
              type="text"
              required
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
              }}
              placeholder="chips-rates-and-trade"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 font-mono text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-1">
            <label
              htmlFor="cluster-publish-at"
              className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              Scheduled Publish Date & Time
            </label>
            <input
              id="cluster-publish-at"
              type="datetime-local"
              required
              value={publishAtLocal}
              onChange={(e) => setPublishAtLocal(e.target.value)}
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
        </section>

        {/* 4 Tier Group Cards */}
        <div className="space-y-4">
          {groups.map((group, gIdx) => {
            const meta = TIER_META[gIdx];
            return (
              <section
                key={group.tier}
                className={`rounded-2xl border-2 bg-white p-5 shadow-xs dark:bg-zinc-900 ${meta.cardBorder}`}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`rounded-full px-3 py-0.5 text-xs font-bold ${meta.badgeClass}`}
                  >
                    {meta.tier} · {meta.colorLabel}
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    4 distinct tile words
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Category Name
                    </label>
                    <input
                      type="text"
                      required
                      value={group.category}
                      onChange={(e) =>
                        updateGroupField(gIdx, "category", e.target.value)
                      }
                      placeholder="e.g. Semiconductor fab terms"
                      className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Context Link URL{" "}
                      <span className="font-normal text-zinc-400">
                        (optional)
                      </span>
                    </label>
                    <input
                      type="text"
                      value={group.link_url ?? ""}
                      onChange={(e) =>
                        updateGroupField(gIdx, "link_url", e.target.value)
                      }
                      placeholder="/facets/story-slug or https://..."
                      className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                </div>

                <div className="mt-3 space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    4 Tile Words
                  </label>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {group.items.map((word, tIdx) => (
                      <input
                        key={tIdx}
                        type="text"
                        required
                        value={word}
                        onChange={(e) =>
                          updateTileWord(gIdx, tIdx, e.target.value)
                        }
                        placeholder={`TILE ${tIdx + 1}`}
                        className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-center font-mono text-xs font-bold uppercase text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    ))}
                  </div>
                </div>

                <div className="mt-3 space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Explanation
                  </label>
                  <input
                    type="text"
                    required
                    value={group.explanation}
                    onChange={(e) =>
                      updateGroupField(gIdx, "explanation", e.target.value)
                    }
                    placeholder="One-sentence explanation revealed when solved..."
                    className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </section>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Link
            href="/games/clusters"
            prefetch={false}
            className="rounded-xl border border-zinc-300 px-4 py-2.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-zinc-900 px-6 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-zinc-700 disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            {saving
              ? "Saving Puzzle…"
              : editingId
              ? "Update Puzzle"
              : isPreviewFuture
              ? "Save Scheduled Draft"
              : "Publish Puzzle Now"}
          </button>
        </div>
      </form>
    </div>
  );
}
