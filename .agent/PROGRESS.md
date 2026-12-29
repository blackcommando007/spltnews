# Progress Log (`PROGRESS.md`)

## Current Phase
- **Phase D (Admin Manual Game Builders with Scheduled Publishing):** [DONE] (2026-12-29)
- **Phase C (Supabase Auth, Profiles, Admin Permissions & Cloud Game Progress):** [DONE] (2026-12-29)
- **Phase B (2-Level Hierarchical Tag Search & Visual Card Redesign):** [DONE] (2026-12-29)
- **Phase A (Clean Consumer UI, Branding Cleanup & Verify/Restore Devil's Advocate Debate Room):** [DONE] (2026-12-29)
- **Phase 6 (The Roundtable Co-STORM Debate Room + TWTW 10-Q Weekly Quiz):** [DONE] (2026-12-29)

## Completed
- **Phase D — Admin Manual Game Builders with Scheduled Publishing:**
  - Created `web/src/lib/adminGames.ts` and `web/src/components/AdminAddGameButton.tsx` for authenticated admin CRUD (`cluster_games` & `twtw_games`), auto-slug generation, and `publish_at > now()` scheduled draft detection.
  - Built `/games/clusters/new` (`web/src/app/games/clusters/new/page.tsx` + `ClustersAdminBuilder.tsx`): Game Title, auto-generated/editable Slug, `publish_at` datetime scheduler, 4 tier group editors (Green/Yellow/Orange/Red, 16 distinct tiles validation, category, explanation, optional context link URL), existing/scheduled puzzle editor list, `"Scheduled / Draft"` badges (also shown to admins on `/games/clusters`), and non-admin access guard.
  - Built `/games/twtw/new` (`web/src/app/games/twtw/new/page.tsx` + `TwtwAdminBuilder.tsx`): Edition Title, Slug, Week Label, `publish_at` datetime scheduler, 10 question cards (question text, options A–D with correct-answer radio selector, explanation, optional link URL), strict 10-question validation before saving to `twtw_games`, `"Scheduled / Draft"` badges (also shown to admins on `/games/twtw`), and non-admin access guard.
- **Phase C — Supabase Auth, Profiles, Admin RLS & Cloud Game Progress:**
  - Migration `supabase/migrations/003_auth_games_admin.sql`, `auth.ts`, `AuthProvider.tsx`, `/login`, `/signup`, `NavbarAuthControls.tsx`, and per-user `game_attempts` cloud sync in `ClustersGame.tsx` and `TwtwQuiz.tsx`.
- **Verification Passed:**
  - `tsc -p web/tsconfig.json --noEmit` + `npm --prefix web run lint` -> clean (`0` errors/warnings).
  - `next build web --webpack` -> all 14 static/SSG routes (`/`, `/facets/[story_id]`, `/games/clusters`, `/games/clusters/new`, `/games/twtw`, `/games/twtw/new`, `/login`, `/signup`) compile with `Revalidate: 6h`, and `/api/debate` compiles cleanly.

## Exact Next Steps
- **Run `supabase/migrations/003_auth_games_admin.sql` in Supabase SQL Editor** (if not yet executed) and promote your account via `UPDATE public.profiles SET role = 'admin' WHERE email = '<your-email>';`.
- **Push `main` to GitHub/Vercel** to deploy Phases 6, A, B, C, and D, or start a fresh chat for **Phase 7 (FYP 4-Tier Ablations, Co-STORM Harness & QLoRA/DPO Scripts)**.
