# Progress Log (`PROGRESS.md`)

## Current Phase
- **Phase 4 (RSS Audit, 6h GitHub Actions Cron & Live Supabase Cutover):** Completed (2026-12-27)

## Completed
- Wired `.github/workflows/ingest.yml` (`cron: "0 */6 * * *"` + `workflow_dispatch`, Python 3.11):
  - Runs `ingest.py` -> `score_stage1.py` -> `generate_stage3.py` -> `db_writer.py` sequentially
  - Reads `GEMINI_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) from GitHub Secrets
  - Gracefully executes offline `--dry-run` across all 4 stages when secrets are not yet configured
- Wired Next.js frontend (`web/src/app/page.tsx` and `web/src/app/facets/[story_id]/page.tsx`) to `web/src/lib/supabase.ts`:
  - Uses explicit column lists (`ARTICLE_FEED_COLUMNS`, `FACET_DETAIL_COLUMNS`) — zero `select('*')`
  - Uses Next.js ISR Data Cache (`next: { revalidate: 21600 }`), `export const revalidate = 21600`, `generateStaticParams()`, and `prefetch={false}` on all `<Link>` tags
  - Preserves automatic fallback to `data/seed_mock_data.json` when `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` are absent or when Supabase has 0 rows
  - Added `web/.env.example` documenting public Supabase env vars and linked `facets.article_id` to upserted `articles.id` in `pipeline/db_writer.py`
- Audited `.agent/context/sources_rss.md` via `python3 pipeline/ingest.py --parse-only` (`23` active feeds, `15` skipped `TODO_VERIFY_*` feeds summarized by region/outlet).
- Verified:
  - `.github/workflows/ingest.yml` YAML syntax -> valid (`YAML syntax OK`)
  - `./web/node_modules/.bin/tsc -p web/tsconfig.json --noEmit && npm --prefix web run lint` -> exit `0`
  - `.venv/bin/pytest pipeline/tests/ -q` -> `13 passed in 0.13s`

## Exact Next Steps — Phase 5 (Deploy to Vercel + Add Secrets + First Live Cron Run)
1. **Supabase Setup:** Apply `supabase/migrations/001_init.sql` in the Supabase SQL Editor and add read-only RLS `SELECT` policies on `articles` and `facets` for the `anon` role.
2. **GitHub Actions Secrets:** Configure `GEMINI_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_KEY` in GitHub Repository Settings -> Secrets and variables -> Actions.
3. **Vercel Deployment ($0 Hobby):** Import the repository into Vercel with **Root Directory** set to `web`, add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and deploy.
4. **First Live Cron Run & `TODO_VERIFY_*` Fill-In:** Trigger `SPLTNEWS 6-Hour Ingestion Pipeline` via `workflow_dispatch` in GitHub Actions, verify live rows render on `/` and `/facets/[story_id]`, and replace verified URLs for the 15 `TODO_VERIFY_*` feeds in `.agent/context/sources_rss.md`.
