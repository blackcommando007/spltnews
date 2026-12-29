# Progress Log (`PROGRESS.md`)

## Current Phase
- **Phase 6 (The Roundtable Co-STORM Debate Room + TWTW 10-Q Weekly Quiz):** [DONE] (2026-12-29)

## Completed
- **The Roundtable — Anti-Sycophancy Debate API (`web/src/lib/modelRouter.ts`, `web/src/app/api/debate/route.ts`):**
  - Centralized Google AI Studio calls in `web/src/lib/modelRouter.ts` reading `GEMINI_API_KEY` and defaulting to `gemini-3.5-flash-lite` (`GEMINI_MODEL` override).
  - Enforced `<800` input tokens/turn budget (compact briefing summary + stakeholder Facets + recent 2 turns, stripped of raw HTML), server-side **5-turn max cap** (`HTTP 429` if `turn > 5`), Co-STORM Socratic Moderator + Counter-Stakeholder/Devil's Advocate voices, JSON Mind Map (`resolved_claims`, `open_rebuttals`, `user_stance`), and deterministic fallback when `GEMINI_API_KEY` is unset.
- **The Roundtable UI Drawer (`web/src/components/RoundtableDrawer.tsx`, `web/src/app/facets/[story_id]/page.tsx`):**
  - Mounted below the stakeholder breakdown on `/facets/[story_id]` with 3 clickable Facet-derived debate starters, per-story 5-turn tracking & transcript persistence in `localStorage` (`spltnews_roundtable_v1`), and interactive JSON Mind Map inspection.
  - Preserved `export const revalidate = 21600;` and `prefetch={false}` across `/facets/[story_id]`.
- **TWTW 10-Question Weekly Quiz (`web/src/components/TwtwQuiz.tsx`, `web/src/app/games/twtw/page.tsx`, `data/seed_mock_data.json`):**
  - Added 10-question weekly edition (`mock_twtw_2026_w52`) in `twtw_editions` covering current seed stories & Facets with instant explanations and `<Link prefetch={false}>` back to each related briefing/Facet.
  - Persisted streaks, weekly scores, and Chart.js 10-week trend history in `localStorage` (`spltnews_twtw_v1`), added WhatsApp/X/clipboard scorecard sharing, and linked `/games/twtw` from `Navbar.tsx`.
- **Verification Passed:**
  - `tsc --noEmit` + `npm --prefix web run lint` -> clean (`0` warnings/errors).
  - `next build web --webpack` -> `/`, `/facets/[story_id]`, `/games/clusters`, and `/games/twtw` all Static/SSG (`Revalidate: 6h`), `/api/debate` Dynamic route compiled cleanly.
  - `.venv/bin/pytest pipeline/tests/ -q` -> `15 passed`.

## Exact Next Steps — Phase 7
- **Push latest commits (`main`) & trigger `ingest.yml`** so live `gemini-3.5-flash-lite` runs populate Supabase and redeploy Vercel with Phase 6 routes.
- **Phase 7: FYP 4-Tier Ablations, Co-STORM Evaluation Harness & QLoRA/DPO Scripts (+ Mini-Crossword):**
  - Load `.agent/context/fyp_rl_pipeline.md` just-in-time and implement the 4-tier ablation evaluation harness and DPO training/export scripts using `eval_logs` and `dpo_pairs`.
