# Progress Log (`PROGRESS.md`)

## Current Phase
- **Phase 5B (Live Vercel Verification & First Ingestion Run):** [DONE] (2026-12-29) — live URL: `https://spltnews.vercel.app`

## Completed
- **Live Vercel Production Headers Verified (FOT/FDT CDN Safe):**
  - `https://spltnews.vercel.app/` -> `HTTP/2 200`, `cache-control: public, s-maxage=21600, stale-while-revalidate=86400`, `x-vercel-cache: PRERENDER`
  - `https://spltnews.vercel.app/games/clusters` -> `HTTP/2 200`, `cache-control: public, s-maxage=21600, stale-while-revalidate=86400`, `x-vercel-cache: PRERENDER`
  - `https://spltnews.vercel.app/facets/mock_ai_agents_001` -> `HTTP/2 200`, `cache-control: public, s-maxage=21600, stale-while-revalidate=86400`, `x-vercel-cache: PRERENDER`
  - `https://spltnews.vercel.app/facets/story-us-chip-export-2026` -> `HTTP/2 404` (ID not seeded yet; carries the same `cache-control: public, s-maxage=21600, stale-while-revalidate=86400` header)
- **First Live GitHub Actions Run Triggered & Diagnosed:**
  - Triggered `workflow_dispatch` on `ingest.yml` -> run `52477471999`.
  - Passed: `Set up job`, `Checkout repository`, `Set up Python 3.11`, `Install pipeline dependencies`.
  - Failed in `Run 4-Stage SPLTNEWS Pipeline` with Google AI Studio `404 NOT_FOUND`: `models/gemini-2.5-flash-lite is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite`.
- **Fix Committed Locally (`f7b8db1`):**
  - Upgraded `DEFAULT_MODEL` in `lib/model_router.py` (and `AGENTS.md` + `ADR-016` in `.agent/DECISIONS.md`) from `gemini-2.5-flash-lite` to `gemini-3.5-flash-lite`.
  - Note: `git push origin main` returned `403` from this environment's git credential helper; push commit `f7b8db1` locally and re-run `ingest.yml` (or set `GEMINI_MODEL=gemini-3.5-flash-lite` in GitHub Actions Secrets/Vars).

## Exact Next Steps — Phase 6
- **Push `f7b8db1` & re-trigger `ingest.yml`** so the first live `gemini-3.5-flash-lite` run populates Supabase.
- **Phase 6: The Roundtable (Co-STORM Debate Room) + TWTW 10-Q Weekly Quiz:**
  - Build the Socratic Moderator + 2–3 stakeholder agent debate room with JSON Mind Map, `<800` input tokens/turn anti-sycophancy cap, and strict **5-turn max cap** per article (`localStorage` + server rate check).
  - Build the **TWTW (This Week That Was)** 10-Q weekly quiz backed by `localStorage` + Chart.js.
