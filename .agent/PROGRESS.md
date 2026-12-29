# Progress Log (`PROGRESS.md`)

## Current Phase
- **Phase 5A (Local Env Wiring, Live DB Schema Sync, SQL Grants/RLS & Live Upsert Verification):** `[DONE]` (2026-12-29)

## Completed
- Created git-ignored local env files (zero secrets tracked by Git):
  - Root `.env` (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `DATABASE_URL`, `GEMINI_API_KEY=` placeholder)
  - `web/.env.local` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` — no `SUPABASE_SERVICE_KEY` or `DATABASE_URL` in `web/`)
- Applied `supabase/migrations/002_grants_and_rls.sql` directly to live Supabase (`zmwijpgrnbvpvsfvbths`) via `psql`:
  - Granted `service_role` (`sb_secret_*`) DML on `articles`, `facets`, `eval_logs`, and `dpo_pairs`.
  - Granted `anon` (`sb_publishable_*`) read-only `SELECT` + RLS public read policies strictly on `articles` and `facets`, and revoked/locked down `eval_logs` and `dpo_pairs`.
- Executed live Supabase upsert & RLS verification:
  - `.venv/bin/python pipeline/db_writer.py` -> `upserted` (`{'articles': 1, 'facets': 3, 'eval_logs': 1, 'dpo_pairs': 1}`) with zero permission errors.
  - Verified `anon` PostgREST access via `web/.env.local`: `SELECT` returns `HTTP 200` on `articles` (`1` row) and `facets` (`3` rows), and is blocked (`HTTP 401` / `42501 permission denied`) on `eval_logs` and `dpo_pairs`.
- Verified Next.js 16 production build, Python test suite, and Git hygiene:
  - `./web/node_modules/.bin/tsc -p web/tsconfig.json --noEmit && npm --prefix web run lint` -> exit `0`
  - `./web/node_modules/.bin/next build web --webpack` -> exit `0` (`8/8` static/SSG pages generated with `6h` / `21600s` revalidate, zero `force-dynamic`, zero `select('*')`)
  - `.venv/bin/pytest pipeline/tests/ -q` -> `13 passed`
  - `git status --short` -> confirmed `.env` and `web/.env.local` are ignored and untracked.

## Remaining Browser-Only Actions (Phase 5B — Go-Live)
1. **Add GitHub Actions Secrets:**
   - In GitHub Repository -> **Settings -> Secrets and variables -> Actions**, add:
     - `GEMINI_API_KEY`
     - `SUPABASE_URL`
     - `SUPABASE_SERVICE_KEY`
2. **Deploy Frontend to Vercel ($0 Hobby):**
   - Import the `spltnews` GitHub repo into Vercel, set **Root Directory** to `web`, and add Environment Variables:
     - `NEXT_PUBLIC_SUPABASE_URL`
     - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
3. **Trigger First Live 6h Pipeline Run:**
   - In GitHub -> **Actions -> SPLTNEWS 6-Hour Ingestion Pipeline**, click **Run workflow** (`workflow_dispatch`) once and verify live rows appear in Supabase and on `/`.
