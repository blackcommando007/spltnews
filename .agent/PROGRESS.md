# Progress Log (`PROGRESS.md`)

## Current Phase
- **Phase G.1 (Domain-Balanced Sports/Tech/Macro Slots, 8-Story Cap, 1-Line Drop Telemetry & Off-Peak `:17` Cron):** [DONE] (2026-12-30)
- **Phase G (Remove Mock Articles From Production & Verify Real 6-Hour RSS Ingestion):** [DONE] (2026-12-30)
- **Phase F (Conversational Chat Redesign & High Visibility for the Debate Room):** [DONE] (2026-12-29)
- **Phase E (Newsroom Editorial Voice, Hide Internal Technical Metadata & Wire Real Source Links):** [DONE] (2026-12-29)
- **Phase D (Admin Manual Game Builders with Scheduled Publishing):** [DONE] (2026-12-29)
- **Phase C (Supabase Auth, Profiles, Admin Permissions & Cloud Game Progress):** [DONE] (2026-12-29)
- **Phase B (2-Level Hierarchical Tag Search & Visual Card Redesign):** [DONE] (2026-12-29)
- **Phase A (Clean Consumer UI, Branding Cleanup & Verify/Restore Devil's Advocate Debate Room):** [DONE] (2026-12-29)
- **Phase 6 (The Roundtable Co-STORM Debate Room + TWTW 10-Q Weekly Quiz):** [DONE] (2026-12-29)

## Completed
- **Phase G.1 — Domain-Balanced Sports Lane, 8-Story Stage 3 Cap, Explicit Drop Logging & `:17` Cron:**
  - Added 15 verified dedicated Sports Open RSS feeds in `.agent/context/sources_rss.md` (Table 3: BBC Sport Football, Sky Sports Football, ESPN FC, The Guardian Football, CBS Sports Soccer; ESPN NBA, CBS Sports NBA, The Guardian NBA, Yahoo Sports NBA; BBC/Guardian F1; ESPNcricinfo + BBC Cricket; BBC + ESPN Tennis -> `38` total enabled feeds) and calibrated Stage 1 rubric scoring for corroborated multi-outlet sports events.
  - Reserved domain-balanced slots across `sports`, `tech`, `markets`, and `geopolitics` in `pipeline/ingest.py` (`MAX_CANDIDATE_CLUSTERS = 14`), `pipeline/score_stage1.py`, and `pipeline/generate_stage3.py` (`MAX_LIVE_STORIES_PER_RUN = 8`), logged a concise 1-line `[dropped]` reason for every unchosen/failed publish-ready cluster, and parsed `429` `retryDelay` hints in `lib/model_router.py`.
  - Shifted `.github/workflows/ingest.yml` cron to `"17 */6 * * *"` and removed manual `Cache-Control` overrides on data-backed routes in `web/next.config.ts` (`dynamicParams = true` on `/facets/[story_id]`) so Vercel's native 6-hour ISR refreshes Supabase stories reliably.
- **Phase G — Remove Mock Articles From Production & Verify Real 6-Hour RSS Ingestion:**
  - Updated `web/src/lib/supabase.ts` (`fetchFeedData`, `fetchStaticStoryIds`) to query `story_id=not.like.mock_*&story_id=not.like.dryrun_*` and strictly exclude mock/seed rows whenever real articles exist in Supabase.
  - Replaced the Phase 1 regional dry-run bucketing in `pipeline/ingest.py` with parallel RSS/trafilatura fetching, `S1`..`S5` sentence chunking with preserved `source_url` links, 7-day recency + `> 0.85` same-outlet cosine deduplication, and `all-MiniLM-L6-v2` 2+ outlet coherent event clustering (absorbing mega-event overflow so each run covers distinct stories).
  - Hardened `pipeline/score_stage1.py`, `pipeline/generate_stage3.py`, `pipeline/nli_gate.py`, `pipeline/db_writer.py`, and `web/src/lib/auth.ts` to preserve `source_url` / `chunk_urls` inside `articles.citations` and `facets.claims`, normalize LLM word-count arithmetic, heal Markdown-bracketed `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL` secrets (`[https://...](...)`), and auto-delete `mock_*` rows on live upsert.
  - Triggered and verified live GitHub Actions run `52670592920` (`workflow_dispatch` on `ingest.yml`): all 4 stages passed end-to-end (`{'articles': 2, 'facets': 5, 'eval_logs': 2, 'dpo_pairs': 10}` upserted in newsroom tone with 9 real source URLs, and stale `mock_*` rows cleaned from `public.articles` and `public.facets`).
- **Phase F — Conversational Chat Redesign & High Visibility for the Debate Room:**
  - Added prominent `JoinDebateCtaBanner` (**"Join the Debate — Challenge This Story →"**) directly under the headline/visual header on `/facets/[story_id]/page.tsx` (`OpenDebateLink` + `triggerOpenDebateRoom()` smoothly scrolls to and opens `#roundtable-debate-room`), and updated feed cards on `/` (`FeedFilterBar.tsx`) to display **"Read Angles & Debate →"**.
  - Redesigned `web/src/components/RoundtableDrawer.tsx` as a WhatsApp / Instagram DM-style group chat thread: incoming left-aligned bubbles for **`Moderator`** (dark slate) and each **Stakeholder persona** (`Policy Makers`, `Students & Young Workers`, `Employers & Investors`, `Independent Auditors`, etc.) with circular avatar initials and subtle persona accents; right-aligned indigo bubbles for the user's messages; 3 one-tap conversation-starter chips on an empty chat; a compact collapsible `"Key Points Covered"` pill bar replacing the old academic argument map; and a bottom input bar (`"Reply to Moderator or challenge a point..."` + **Send** + `"X of 5 turns"` counter).
  - Updated `web/src/app/api/debate/route.ts` system prompt and deterministic fallback so responses sound conversational, firm, sharp, and newsroom-polished while preserving the strict 5-turn cap, `<800`-token input budget, and anti-sycophancy guard.
- **Phase E — Newsroom Editorial Voice, Hide Internal Technical Metadata & Wire Real Source Links:**
  - Removed all internal ML/debugging UI from user-facing pages (`/` and `/facets/[story_id]`): stripped `COVERAGE GAPS`, `SOURCE CHUNKS REFERENCE`, `Open Uncertainty` debug boxes, inline bracketed chunk IDs (`[politico_eu_01:S2]`, etc.), `conf:` confidence tags, and raw `FACT`/`CAUSAL`/`PREDICTION` badges; redesigned stakeholder cards with clean editorial layout (`Perspective`, `At Stake`, `Viewpoint`, `Key Points`, `Counterpoint`, `Common Ground`, `Core Tensions`) plus read-time sanitization (`cleanEditorialText`) for older database rows.
  - Wired every source outlet pill on `/` and `/facets/[story_id]` to `<a href="..." target="_blank" rel="noopener noreferrer">` resolving the direct source article URL stored in `citations` / `sources` (persisted via `extract_cluster_sources()` in `pipeline/generate_stage3.py` and `citations.sources` / `citations.source_urls` in `pipeline/db_writer.py`), with a complete 38-outlet homepage fallback table and zero `<iframe>` embeds.
  - Upgraded Stage 3 Briefing & Facet system prompts in `.agent/context/prompt_templates.md` and polished `data/seed_mock_data.json` to an authoritative *Reuters* / *Financial Times* / *The Economist* newsroom voice with zero pipeline/ML jargon; also hardened `web/src/lib/auth.ts` URL normalization, `apikey` + `Authorization: Bearer` headers, and Supabase error surfacing.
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
- **Start a fresh chat for Phase 7 (FYP 4-Tier Ablations, Co-STORM Harness & QLoRA/DPO Scripts)** — live 6-hour RSS ingestion (`0 */6 * * *`) and Vercel production frontend are now fully active on `main`.
