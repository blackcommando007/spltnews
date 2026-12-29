# Progress Log (`PROGRESS.md`)

## Current Phase
- **Phase 5A (Local Env Wiring, Live DB Schema Sync, SQL Grants/RLS & Live Upsert Verification):** `[DONE]` (2026-12-29)
- **Phase 5B (Go-Live Checklist & Pre-Launch Automation):** `[IN PROGRESS — Standby for Secrets & Vercel URL]` (2026-12-29)

## Completed
- Created public GitHub repository `https://github.com/blackcommando007/spltnews` and pushed `main` with full commit-history secret scan (`0` secrets tracked; `.env` and `web/.env.local` ignored and untracked).
- Audited Phase 5B pre-launch readiness:
  - `git status --short`: clean working tree; `.env` and `web/.env.local` ignored.
  - `.github/workflows/ingest.yml`: validated YAML syntax and confirmed workflow `SPLTNEWS 6-Hour Ingestion Pipeline` is `active` on GitHub (`ID: 472634968`), referencing strictly `GEMINI_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_KEY`.
  - CLI availability: `gh` CLI is installed and authenticated as `blackcommando007` (via Antigravity GitHub plugin, scopes: `repo`, `workflow`); `vercel` CLI is **not** installed locally (`vercel not found`).
  - Live Supabase (`zmwijpgrnbvpvsfvbths`): `002_grants_and_rls.sql` applied, initial seed story (`story-us-chip-export-2026`) upserted (`1` article, `3` facets, `1` eval_log, `1` dpo_pair), and `anon` read-only RLS verified.

## Remaining Browser Actions (Phase 5B — Go-Live)
1. **Add GitHub Actions Secrets** (`https://github.com/blackcommando007/spltnews/settings/secrets/actions`):
   - `GEMINI_API_KEY`
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_KEY`
2. **Deploy Frontend to Vercel ($0 Hobby):**
   - Import `blackcommando007/spltnews` into Vercel with **Root Directory** = `web`.
   - Add ONLY public environment variables (NEVER add `SUPABASE_SERVICE_KEY` to Vercel):
     - `NEXT_PUBLIC_SUPABASE_URL`
     - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
3. **Post-Deploy Verification (Agent Standby):**
   - Once deployed, curl `/`, `/facets/[story_id]`, and `/games/clusters` on the live Vercel URL to confirm `HTTP 200` and `s-maxage=21600` cache headers, and trigger/verify the first `workflow_dispatch` run.
