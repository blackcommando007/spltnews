"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import {
  type AdminTwtwGameRecord,
  fetchAdminTwtwGames,
  isScheduledFuture,
  localDateTimeToIso,
  saveAdminTwtwGame,
  slugifyTitle,
  toLocalDateTimeInputValue,
  type TwtwQuestionInput,
} from "@/lib/adminGames";
import { formatPublishedDate } from "@/lib/seed";

const QUESTION_COUNT = 10;
const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

function createBlankQuestion(): TwtwQuestionInput {
  return {
    question: "",
    options: ["", "", "", ""],
    correct_index: 0,
    explanation: "",
    link_url: "",
  };
}

function createEmptyQuestions(): TwtwQuestionInput[] {
  return Array.from({ length: QUESTION_COUNT }, () => createBlankQuestion());
}

export function TwtwAdminBuilder() {
  const { session, user, isAdmin, loading } = useAuth();

  const [existingEditions, setExistingEditions] = useState<
    AdminTwtwGameRecord[]
  >([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [weekLabel, setWeekLabel] = useState("");
  const [publishAtLocal, setPublishAtLocal] = useState(() =>
    toLocalDateTimeInputValue()
  );
  const [questions, setQuestions] =
    useState<TwtwQuestionInput[]>(createEmptyQuestions);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!session || !isAdmin) return;
    const activeSession = session;
    let cancelled = false;

    async function loadEditions() {
      const rows = await fetchAdminTwtwGames(activeSession);
      if (cancelled) return;
      setExistingEditions(rows);
    }

    void loadEditions();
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
            ? "Sign in with an admin account to create or schedule TWTW 10-question weekly quizzes."
            : "Your signed-in account does not have admin privileges to publish or edit TWTW editions."}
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
            href="/games/twtw"
            prefetch={false}
            className="rounded-xl border border-zinc-300 px-4 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            ← Back to TWTW Quiz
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

  function resetToNewEdition() {
    setEditingId(null);
    setTitle("");
    setSlug("");
    setSlugTouched(false);
    setWeekLabel("");
    setPublishAtLocal(toLocalDateTimeInputValue());
    setQuestions(createEmptyQuestions());
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  function loadRecordIntoEditor(record: AdminTwtwGameRecord) {
    setEditingId(record.id);
    setTitle(record.title);
    setSlug(record.slug);
    setSlugTouched(true);
    setWeekLabel(record.week_label ?? "");
    setPublishAtLocal(toLocalDateTimeInputValue(record.publish_at));

    const loadedQuestions: TwtwQuestionInput[] = Array.from(
      { length: QUESTION_COUNT },
      (_, idx) => {
        const src = record.questions?.[idx] as
          | (Partial<TwtwQuestionInput> & { prompt?: string })
          | undefined;
        const opts = Array.isArray(src?.options) ? src.options : [];
        return {
          question: src?.question ?? src?.prompt ?? "",
          options: [
            opts[0] ?? "",
            opts[1] ?? "",
            opts[2] ?? "",
            opts[3] ?? "",
          ],
          correct_index:
            typeof src?.correct_index === "number" &&
            src.correct_index >= 0 &&
            src.correct_index <= 3
              ? src.correct_index
              : 0,
          explanation: src?.explanation ?? "",
          link_url: src?.link_url ?? "",
        };
      }
    );

    setQuestions(loadedQuestions);
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  function updateQuestionField(
    qIdx: number,
    field: "question" | "explanation" | "link_url",
    value: string
  ) {
    setQuestions((prev) =>
      prev.map((q, idx) => (idx === qIdx ? { ...q, [field]: value } : q))
    );
  }

  function updateQuestionOption(qIdx: number, optIdx: number, value: string) {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIdx) return q;
        const nextOptions: [string, string, string, string] = [...q.options];
        nextOptions[optIdx] = value;
        return { ...q, options: nextOptions };
      })
    );
  }

  function updateCorrectIndex(qIdx: number, correctIdx: number) {
    setQuestions((prev) =>
      prev.map((q, idx) =>
        idx === qIdx ? { ...q, correct_index: correctIdx } : q
      )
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

  const completedQuestionsCount = questions.filter(
    (q) =>
      q.question.trim().length > 0 &&
      q.explanation.trim().length > 0 &&
      q.options.every((opt) => opt.trim().length > 0)
  ).length;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!session) return;

    setErrorMsg(null);
    setSuccessMsg(null);

    const cleanTitle = title.trim();
    const cleanSlug = slugifyTitle(slug);
    const cleanWeek = weekLabel.trim();

    if (!cleanTitle) {
      setErrorMsg("Edition Title is required.");
      return;
    }
    if (!cleanSlug) {
      setErrorMsg("A valid URL Slug is required.");
      return;
    }
    if (!cleanWeek) {
      setErrorMsg("Week Label is required (e.g. '2027 · Week 01').");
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

    if (questions.length !== QUESTION_COUNT) {
      setErrorMsg(`Exactly ${QUESTION_COUNT} questions are required.`);
      return;
    }

    const normalizedQuestions: TwtwQuestionInput[] = [];
    for (let i = 0; i < QUESTION_COUNT; i += 1) {
      const q = questions[i];
      const qText = q.question.trim();
      if (!qText) {
        setErrorMsg(`Question ${i + 1}: question text is required.`);
        return;
      }

      const cleanOpts: string[] = [];
      for (let optIdx = 0; optIdx < 4; optIdx += 1) {
        const optText = q.options[optIdx].trim();
        if (!optText) {
          setErrorMsg(
            `Question ${i + 1}: Option ${OPTION_LETTERS[optIdx]} cannot be empty.`
          );
          return;
        }
        cleanOpts.push(optText);
      }

      if (
        !Number.isInteger(q.correct_index) ||
        q.correct_index < 0 ||
        q.correct_index > 3
      ) {
        setErrorMsg(`Question ${i + 1}: select a valid correct answer (A–D).`);
        return;
      }

      const expText = q.explanation.trim();
      if (!expText) {
        setErrorMsg(`Question ${i + 1}: explanation text is required.`);
        return;
      }

      const linkUrl = q.link_url?.trim();
      normalizedQuestions.push({
        question: qText,
        options: [cleanOpts[0], cleanOpts[1], cleanOpts[2], cleanOpts[3]],
        correct_index: q.correct_index,
        explanation: expText,
        ...(linkUrl ? { link_url: linkUrl } : {}),
      });
    }

    setSaving(true);
    try {
      const saved = await saveAdminTwtwGame(session, {
        id: editingId,
        title: cleanTitle,
        slug: cleanSlug,
        weekLabel: cleanWeek,
        publishAtIso,
        questions: normalizedQuestions,
      });

      setSlug(saved.slug);
      setEditingId(saved.id);
      setExistingEditions((prev) => {
        const without = prev.filter((item) => item.id !== saved.id);
        return [saved, ...without].sort(
          (a, b) => Date.parse(b.publish_at) - Date.parse(a.publish_at)
        );
      });

      const statusLabel = isScheduledFuture(saved.publish_at)
        ? "Saved as Scheduled / Draft — it will go live automatically at the scheduled time."
        : "Published live to TWTW Weekly Quiz!";
      setSuccessMsg(statusLabel);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save TWTW edition."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/games/twtw"
          prefetch={false}
          className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          ← Back to TWTW Quiz
        </Link>
        {editingId && (
          <button
            type="button"
            onClick={resetToNewEdition}
            className="rounded-full border border-zinc-300 px-3.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            + Start New Blank Quiz
          </button>
        )}
      </div>

      <header className="space-y-1.5 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div className="flex flex-wrap items-center gap-2">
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
          <span className="font-mono text-xs text-zinc-500">
            {completedQuestionsCount}/{QUESTION_COUNT} questions ready
          </span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          {editingId ? "Edit TWTW Weekly Quiz" : "New TWTW 10-Question Edition"}
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Author 10 multiple-choice questions with instant explanations and
          schedule when the edition goes live.
        </p>
      </header>

      {/* Existing & Scheduled Editions */}
      {existingEditions.length > 0 && (
        <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 sm:p-5">
          <h2 className="text-xs font-bold tracking-wider text-zinc-500 uppercase">
            Existing & Scheduled Editions ({existingEditions.length})
          </h2>
          <div className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800">
            {existingEditions.map((item) => {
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
                        {item.week_label ? `${item.week_label} · ` : ""}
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
            href="/games/twtw"
            prefetch={false}
            className="font-bold underline underline-offset-2"
          >
            View on TWTW Quiz →
          </Link>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Edition Metadata & Schedule */}
        <section className="grid gap-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs sm:grid-cols-2 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="space-y-1.5">
            <label
              htmlFor="twtw-title"
              className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              Edition Title
            </label>
            <input
              id="twtw-title"
              type="text"
              required
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="e.g. This Week That Was: Chips, S$NEER & AI Rules"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="twtw-slug"
              className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              Slug (unique URL key)
            </label>
            <input
              id="twtw-slug"
              type="text"
              required
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
              }}
              placeholder="twtw-2027-week-01"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 font-mono text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="twtw-week-label"
              className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              Week Label
            </label>
            <input
              id="twtw-week-label"
              type="text"
              required
              value={weekLabel}
              onChange={(e) => setWeekLabel(e.target.value)}
              placeholder="e.g. 2027 · Week 01"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="twtw-publish-at"
              className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              Scheduled Publish Date & Time
            </label>
            <input
              id="twtw-publish-at"
              type="datetime-local"
              required
              value={publishAtLocal}
              onChange={(e) => setPublishAtLocal(e.target.value)}
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
        </section>

        {/* 10 Question Builder Cards */}
        <div className="space-y-4">
          {questions.map((q, qIdx) => {
            const isCardComplete =
              q.question.trim().length > 0 &&
              q.explanation.trim().length > 0 &&
              q.options.every((opt) => opt.trim().length > 0);

            return (
              <section
                key={qIdx}
                className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold tracking-wider text-zinc-800 uppercase dark:text-zinc-200">
                    Question {qIdx + 1} of {QUESTION_COUNT}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                      isCardComplete
                        ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300"
                        : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                    }`}
                  >
                    {isCardComplete
                      ? `Ready · Correct: ${OPTION_LETTERS[q.correct_index]}`
                      : "Incomplete"}
                  </span>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Question Text
                    </label>
                    <input
                      type="text"
                      required
                      value={q.question}
                      onChange={(e) =>
                        updateQuestionField(qIdx, "question", e.target.value)
                      }
                      placeholder={`Enter question ${qIdx + 1}...`}
                      className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>

                  {/* 4 Options with Radio Button for Correct Answer */}
                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Answer Options (select the radio button next to the
                      correct answer)
                    </span>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {OPTION_LETTERS.map((letter, optIdx) => {
                        const isCorrect = q.correct_index === optIdx;
                        return (
                          <div
                            key={letter}
                            className={`flex items-center gap-2 rounded-xl border p-2 transition-colors ${
                              isCorrect
                                ? "border-emerald-500 bg-emerald-50/50 dark:border-emerald-600 dark:bg-emerald-950/25"
                                : "border-zinc-200 bg-zinc-50/50 dark:border-zinc-800 dark:bg-zinc-950/50"
                            }`}
                          >
                            <input
                              type="radio"
                              name={`twtw-correct-q${qIdx}`}
                              checked={isCorrect}
                              onChange={() => updateCorrectIndex(qIdx, optIdx)}
                              aria-label={`Mark Option ${letter} as correct for Question ${
                                qIdx + 1
                              }`}
                              className="h-4 w-4 accent-emerald-600"
                            />
                            <span className="font-mono text-xs font-bold text-zinc-700 dark:text-zinc-300">
                              {letter}.
                            </span>
                            <input
                              type="text"
                              required
                              value={q.options[optIdx]}
                              onChange={(e) =>
                                updateQuestionOption(
                                  qIdx,
                                  optIdx,
                                  e.target.value
                                )
                              }
                              placeholder={`Option ${letter}`}
                              className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1 sm:col-span-2">
                      <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Explanation Text
                      </label>
                      <input
                        type="text"
                        required
                        value={q.explanation}
                        onChange={(e) =>
                          updateQuestionField(
                            qIdx,
                            "explanation",
                            e.target.value
                          )
                        }
                        placeholder="Instant explanation shown after the reader answers..."
                        className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>

                    <div className="space-y-1 sm:col-span-1">
                      <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Link URL{" "}
                        <span className="font-normal text-zinc-400">
                          (optional)
                        </span>
                      </label>
                      <input
                        type="text"
                        value={q.link_url ?? ""}
                        onChange={(e) =>
                          updateQuestionField(qIdx, "link_url", e.target.value)
                        }
                        placeholder="/facets/story-slug"
                        className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Link
            href="/games/twtw"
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
              ? "Saving Edition…"
              : editingId
              ? "Update Quiz Edition"
              : isPreviewFuture
              ? "Save Scheduled Draft"
              : "Publish Quiz Now"}
          </button>
        </div>
      </form>
    </div>
  );
}
