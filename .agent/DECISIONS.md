# Architectural Decisions Log (`DECISIONS.md`)

## ADR-001: Next.js Frontend Placed in `web/` Subdirectory
- **Date:** 2026-12-27
- **Decision:** Scaffold the Next.js (App Router + TypeScript + Tailwind CSS + ESLint) frontend in `web/` rather than the repository root.
- **Rationale:** Keeps the polyglot monorepo clean (`web/` for Next.js/Vercel, `pipeline/` for Python 3.11, `lib/` for shared model routing, `supabase/` for SQL migrations, `data/` for seed JSON). In Vercel, set the project **Root Directory** to `web`.
- **Consequences:** All frontend npm scripts run via `npm --prefix web <script>` or from `web/`. Nested `web/.git` created by `create-next-app` was removed so the root repository owns version control.

## ADR-002: Centralized LLM Router in `lib/model_router.py`
- **Date:** 2026-12-27
- **Decision:** Route all Google AI Studio (`google-genai`) calls through `lib/model_router.py`, defaulting to `gemini-2.5-flash-lite` (overridable via `GEMINI_MODEL` env var) and reading `GEMINI_API_KEY` strictly from the environment.
- **Rationale:** Enforces zero hardcoded model strings or API keys in business logic and makes model swaps / FYP ablations trivial.

## ADR-003: Supabase PostgreSQL Schema & GIN Indexing
- **Date:** 2026-12-27
- **Decision:** Define `articles`, `facets`, `eval_logs`, and `dpo_pairs` in `supabase/migrations/001_init.sql` (mirrored in `.agent/context/schema.md`) with `GIN` indexes on `tags` (`TEXT[]`) and `CHECK` constraints on the 8 regions, 8 domains, and `[-1.0, +1.0]` bias priors.
- **Rationale:** Supports fast tag array containment queries (`@>`, `&&`), enforces region/domain/bias invariants at the DB layer, and supports full FYP evaluation + DPO pair logging.

## ADR-004: Client-Side Visualization Dependencies
- **Date:** 2026-12-27
- **Decision:** Installed `chart.js` and `react-chartjs-2` in `web/` for client-side game streak/stats visualizations backed by `localStorage` ($0 backend state).
- **Rationale:** Meets the $0-cost constraint with no mandatory auth or paid backend state.

## ADR-005: Mock Vertical Slice & Vercel Fast Origin Transfer Guards
- **Date:** 2026-12-27
- **Decision:** Wired `data/seed_mock_data.json` directly into `/`, `/facets/[story_id]`, and `/games/connections` via `web/src/lib/seed.ts`. Every page exports `revalidate = 21600` (6h ISR matching the cron schedule) and every `<Link>` sets `prefetch={false}`. No `force-dynamic` or `select('*')`.
- **Rationale:** Keeps Vercel Fast Origin Transfer minimal while supporting clean static/ISR rendering for Phase 2 UI development.

## ADR-006: Plain-Link Attribution & Paywall Rules
- **Date:** 2026-12-27
- **Decision:** Source outlets render strictly as plain `<a href="...">` links (no `<iframe>` embeds). `pipeline/ingest.py` uses `trafilatura` strictly on open RSS (`paywalled=False`), keeps YouTube RSS (`paywalled=True`) to title/description/video URL only, and automatically sets `enabled=False` for every `TODO_VERIFY_*` URL.
- **Rationale:** Complies with Singapore Copyright Act 2021 and `AGENTS.md` non-negotiables.

## ADR-007: News Connections Client-Side State
- **Date:** 2026-12-27
- **Decision:** Stored News Connections streaks, wins, and per-puzzle guess history in `localStorage` under `spltnews_connections_v1` with a Chart.js mistakes-distribution bar chart and emoji-grid share button.
- **Rationale:** Zero backend cost and no mandatory authentication.

## ADR-008: Strict Pydantic v2 Contracts, Word Count Enforcement & NLI Attempt Cap
- **Date:** 2026-12-27
- **Decision:** Placed strict Pydantic v2 models (`extra="forbid"`) in `pipeline/models.py`. `Briefing.word_count_total` is strictly enforced against the recomputed `str.split()` word count of `headline + dek + body + gen_z_implications` (`< 500` words; seed values calibrated to `229`, `233`, `131`). Set `NLI_MAX_ATTEMPTS = 3` (`1` initial attempt + up to `2` retries; exhausted claims are dropped, never published with a warning).
- **Rationale:** Prevents silent LLM schema drift, miscounted word budgets, filler Gen Z blocks when omitted, and unverified claim leakage past `cross-encoder/nli-deberta-v3-small`.

## ADR-009: Stage 2 Bias Calibration & 4-Step Fallback Ladder
- **Date:** 2026-12-27
- **Decision:** Implemented Stage 2 bias calibration in `pipeline/bias_calibration.py` per `.agent/context/bias_calibration_spec.md`: strict mean-bias trigger (`< -0.35` or `> +0.35` over event articles only; `context_only` background articles excluded), Stance Shannon Entropy across Left (`< -0.25`), Center (`[-0.25, +0.25]`), and Right (`> +0.25`) bins, and the 4-step fallback ladder (broaden query/wires -> 7–30d tagged background -> explicit skew disclaimer -> Stage 4 Devil's Advocate uncited trade-off questions).
- **Rationale:** Guarantees we never fake balance with irrelevant or old background articles while giving readers transparent skew disclosure and diversity diagnostics (`polarized`, `low_diversity`).

## ADR-010: Lazy-Loaded Local NLI Gate & Deterministic Mock Fallback
- **Date:** 2026-12-27
- **Decision:** Wrapped `cross-encoder/nli-deberta-v3-small` in `pipeline/nli_gate.py` with lazy loading via `sentence-transformers` (`CrossEncoder`) only when `mock_mode=False`. Enforces `entailment >= 0.70` and `contradiction <= 0.30` with `NLI_MAX_ATTEMPTS = 3`. Provided deterministic `mock_mode=True` (`--mock-nli`) with injectable `mock_scorer` for offline tests/dry-runs, plus a hard `context_only` rejection check (citations exclusively in `context_only_chunk_ids` always fail).
- **Rationale:** Keeps CI, local dev, and unit tests fast and offline-safe without downloading heavy transformer weights while preserving identical verification semantics.

## ADR-011: Stage 3 Drop/Coverage-Gap Rules & Passive Day-1 Telemetry
- **Date:** 2026-12-27
- **Decision:** In `pipeline/generate_stage3.py`, claims failing `NLI_MAX_ATTEMPTS = 3` are dropped and logged in `rejected_nli_claims` (never published with a warning). If a Facet drops below 2 verified claims, that Facet is dropped and a `coverage_gaps` entry is appended before re-validating `FacetBreakdown`. `pipeline/db_writer.py` persists briefings (`articles`), Facet matrices (`facets`), Day-1 eval telemetry (`eval_logs`: latency, JSON compliance, `mean_bias_prior`, `stance_entropy_bits`, `stance_entropy_normalized`, `balance_status`), and rejected NLI claims (`dpo_pairs`), with `--dry-run` fallback when Supabase credentials are unset.
- **Rationale:** Enforces strict epistemic integrity and passively captures DPO/ablation data from Day 1 for the NTU FYP.

## ADR-012: Vercel 100 GB FDT vs 10 GB FOT Hardening & Supabase 500 MB Guardrails
- **Date:** 2026-12-27
- **Decision:** Audited all routes and components under `web/src/` (zero `force-dynamic`, `noStore()`, `cookies()`, `headers()`, `setInterval`, or `select('*')`). Added `Cache-Control: public, s-maxage=21600, stale-while-revalidate=86400` headers in `web/next.config.ts` alongside `export const revalidate = 21600` on every page and `prefetch={false}` on every `<Link>`. Created `web/src/lib/supabase.ts` with explicit column lists (`ARTICLE_FEED_COLUMNS`, `FACET_DETAIL_COLUMNS`) and added `_assert_lean_payload()` in `pipeline/db_writer.py` to reject raw HTML or base64 image payloads.
- **Rationale:** Ensures 500+ MAU traffic is served from Vercel's 100 GB Fast Data Transfer CDN rather than the 10 GB Fast Origin Transfer cap and keeps Supabase well under the 500 MB free-tier database limit.

## ADR-013: Original Game Rebrand — Briefing Clusters
- **Date:** 2026-12-27
- **Decision:** Rebranded `News Connections` to **Briefing Clusters** (`/games/clusters`, `ClustersGame.tsx`, `localStorage` key `spltnews_clusters_v1`, seed key `briefing_clusters_puzzles`). Replaced NYT colors with **Green (Tier 1) → Yellow (Tier 2) → Orange (Tier 3) → Red (Tier 4)** (`🟩 🟨 🟧 🟥`), replaced `"One away!"` with `"Very close — 3 of 4 match!"`, and added a `"Context"` feed/Facet link inside each solved group card.
- **Rationale:** Avoids NYT Connections branding and trade dress while tying the game directly back to SPLTNEWS briefings and Facets.

## ADR-014: 6-Hour GitHub Actions Cron & Supabase-with-Seed-Fallback Strategy
- **Date:** 2026-12-27
- **Decision:** Wired `.github/workflows/ingest.yml` (`0 */6 * * *` + `workflow_dispatch`, Python 3.11) to run `ingest.py` -> `score_stage1.py` -> `generate_stage3.py` -> `db_writer.py` sequentially, reading `GEMINI_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_KEY` (with fallback to `SUPABASE_SERVICE_ROLE_KEY`) from GitHub Secrets and automatically falling back to offline `--dry-run` checks when secrets are not yet configured. Updated `web/src/lib/supabase.ts`, `web/src/app/page.tsx`, and `web/src/app/facets/[story_id]/page.tsx` to query Supabase PostgREST via native Next.js `fetch` (`next: { revalidate: 21600 }`) using strictly explicit column projections (`ARTICLE_FEED_COLUMNS`, `FACET_DETAIL_COLUMNS`), automatically falling back to `data/seed_mock_data.json` when `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` are unset or when the table is empty on Day 0. Linked `facets.article_id` to upserted `articles.id` in `pipeline/db_writer.py`.
- **Rationale:** Enables zero-downtime deployment to Vercel and GitHub before secrets or initial cron runs exist, adds zero extra npm bundle dependencies, and keeps every server fetch inside Next.js's 6-hour ISR Data Cache for Vercel's 100 GB Fast Data Transfer CDN.

## ADR-015: Live Supabase Schema Alignment, `sb_*` Opaque Key Auth & Next.js 16 ISR Fix
- **Date:** 2026-12-27
- **Decision:** Aligned `pipeline/db_writer.py`, `web/src/lib/supabase.ts`, `supabase/migrations/001_init.sql`, and `.agent/context/schema.md` with the live `spltnews` Supabase table definitions (`story_id`-keyed `articles`, per-stakeholder `facets` rows, `eval_logs`, and `dpo_pairs`). Updated PostgREST headers to pass `apikey` without `Authorization: Bearer` when using Supabase's modern opaque keys (`sb_secret_*` / `sb_publishable_*`), while keeping `Authorization: Bearer` compatibility for legacy 3-part JWT keys. Added `supabase/migrations/002_grants_and_rls.sql` to grant `service_role` DML on all 4 tables and `anon` read-only `SELECT` + RLS policies strictly on `articles` and `facets` (`eval_logs` and `dpo_pairs` locked down). Removed `cacheComponents: true` from `web/next.config.ts` so Next.js 16 compiles `export const revalidate = 21600;` (`6h` ISR) across `/`, `/facets/[story_id]`, and `/games/clusters`.
- **Rationale:** Prevents `PGRST204` schema cache mismatches, resolves `42501` role-grant errors with least-privilege RLS, and unblocks Vercel production builds with `6h` static/ISR caching.

## ADR-016: Model Router Default Upgraded to `gemini-3.5-flash-lite`
- **Date:** 2026-12-29
- **Decision:** Updated `DEFAULT_MODEL` in `lib/model_router.py` from `gemini-2.5-flash-lite` to `gemini-3.5-flash-lite` (still overridable via `GEMINI_MODEL`).
- **Rationale:** First live GitHub Actions run (`52477471999`) passed dependency install and Stage 1 RSS ingestion, then returned `404 NOT_FOUND` from Google AI Studio stating `models/gemini-2.5-flash-lite` is no longer available to new users and instructing migration to `models/gemini-3.5-flash-lite`.

## ADR-017: Co-STORM 5-Turn `localStorage` + Server-Capped `/api/debate` & TWTW Client-Side Weekly Quiz
- **Date:** 2026-12-29
- **Decision:** Added a thin TypeScript LLM router (`web/src/lib/modelRouter.ts` reading `GEMINI_API_KEY` and defaulting to `gemini-3.5-flash-lite` via `GEMINI_MODEL`) powering `POST /api/debate` (`web/src/app/api/debate/route.ts`). Enforced a `<800` input-token/turn budget (compact briefing summary + stakeholder Facets + last 2 exchanges, zero raw HTML), a strict 5-turn server cap (`HTTP 429` when `turn > 5`), an anti-sycophancy Socratic Moderator + Devil's Advocate policy with a compact JSON Mind Map (`resolved_claims`, `open_rebuttals`, `user_stance`), and a deterministic fallback mode when `GEMINI_API_KEY` is unset. Mounted `RoundtableDrawer.tsx` (`localStorage` key `spltnews_roundtable_v1`, 3 Facet-derived debate starters) on `/facets/[story_id]` while preserving `revalidate = 21600`. Built the 10-question TWTW weekly quiz (`/games/twtw`, `TwtwQuiz.tsx`, `twtw_editions` in `data/seed_mock_data.json`, `localStorage` key `spltnews_twtw_v1`, Chart.js 10-week trend chart, WhatsApp/X shareable scorecard, and `Navbar.tsx` link with `prefetch={false}`).
- **Rationale:** Delivers Co-STORM anti-sycophancy debate and weekly quiz engagement at `$0` backend state cost without degrading Vercel's `6h` static/ISR CDN caching across `/`, `/facets/[story_id]`, `/games/clusters`, and `/games/twtw`.

## ADR-018: Supabase Auth, Profiles, Scheduled Games & Cloud `game_attempts` Sync (`003_auth_games_admin.sql`)
- **Date:** 2026-12-29
- **Decision:** Added `supabase/migrations/003_auth_games_admin.sql` defining `profiles` (auto-populated via `on_auth_user_created` trigger on `auth.users`, column-level `UPDATE (display_name)` grant to prevent self-escalation of `role` to `'admin'`), `cluster_games`, `twtw_games` (`publish_at <= now()` public `SELECT` RLS; full DML + scheduled-draft `SELECT` RLS for `role = 'admin'`), and `game_attempts` (`auth.uid() = user_id` `SELECT`/`INSERT` RLS). Implemented zero-dependency Supabase GoTrue + authenticated PostgREST helpers in `web/src/lib/auth.ts`, `AuthProvider.tsx`, `/login`, `/signup`, `NavbarAuthControls.tsx`, and cloud `game_attempts` sync with signed-out fallback in `ClustersGame.tsx` and `TwtwQuiz.tsx`.
- **Rationale:** Enables optional reader accounts, cross-device streak/score syncing, and scheduled admin game publishing while keeping every route (`/`, `/facets/[story_id]`, `/games/clusters`, `/games/twtw`, `/login`, `/signup`) statically cached (`Revalidate: 6h`) on Vercel's CDN.

## ADR-019: Admin Manual Game Builders with Scheduled Publishing (`/games/clusters/new` & `/games/twtw/new`)
- **Date:** 2026-12-29
- **Decision:** Added `web/src/lib/adminGames.ts`, `AdminAddGameButton.tsx`, `ClustersAdminBuilder.tsx` (`/games/clusters/new`), and `TwtwAdminBuilder.tsx` (`/games/twtw/new`), both exporting `revalidate = 21600`. Authenticated writes pass the admin's `session.accessToken` directly to PostgREST (`cluster_games`, `twtw_games`), where Supabase RLS enforces `role = 'admin'` and `publish_at <= now()` public visibility. Admins see `+ Add New Game` buttons, add/edit switchers, and `"Scheduled / Draft"` badges on upcoming games (`publish_at > now()`), while non-admins see a clean access guard.
- **Rationale:** Lets editors author and pre-schedule Briefing Clusters puzzles and 10-question TWTW editions without a paid cron/CMS server or sacrificing Vercel's 6-hour static CDN caching.

## ADR-020: Consumer Newsroom Presentation, Direct Source URL Resolution & Stage 3 Editorial Voice
- **Date:** 2026-12-29
- **Decision:** Removed internal pipeline/NLI verification artifacts (`COVERAGE GAPS`, `SOURCE CHUNKS REFERENCE`, `Open Uncertainty`, inline `[chunk_id]` tags, `conf:` labels, and raw `FACT`/`CAUSAL`/`PREDICTION` badges) from all reader-facing views while keeping Stage 3 NLI gating and `eval_logs`/`dpo_pairs` telemetry intact in the backend pipeline. Enriched `pipeline/generate_stage3.py` and `pipeline/db_writer.py` to persist per-article RSS `canonical_url` links inside `articles.citations` (`sources` and `source_urls`, requiring zero SQL DDL changes) and wired `resolveStorySourceUrl()` / `resolveFacetSourceUrl()` across `/` and `/facets/[story_id]` with a 38-outlet homepage fallback. Upgraded `.agent/context/prompt_templates.md` Stage 3 system prompts to a *Reuters* / *Financial Times* / *The Economist* newsroom register forbidding ML/chunk terminology in prose.
- **Rationale:** Separates academic FYP evaluation telemetry from the reader experience, ensures direct `<a href="...">` attribution to source reporting without `<iframe>` embeds, and maintains crisp journalistic authority across briefings and stakeholder perspectives.

## ADR-021: DM-Style Roundtable Chat Thread & High-Visibility Debate CTAs (`#roundtable-debate-room`)
- **Date:** 2026-12-29
- **Decision:** Redesigned `RoundtableDrawer.tsx` (`id="roundtable-debate-room"`) into a left/right group-chat interface (incoming left-aligned `Moderator` and stakeholder persona bubbles with avatar initials; right-aligned user bubbles; 3 one-tap starter chips; compact collapsible `"Key Points Covered"` bar; bottom input with `"X of 5 turns"` counter). Added `JoinDebateCtaBanner` (**"Join the Debate — Challenge This Story →"**) immediately below the hero header on `/facets/[story_id]` and updated feed cards on `/` to **"Read Angles & Debate →"**. Tuned `/api/debate` system instructions for conversational newsroom pushback while keeping the 5-turn cap, `<800`-token context cap, and anti-sycophancy checks intact.
- **Rationale:** Replaces academic UI framing with an intuitive messaging layout familiar to 18–25 readers and makes the interactive debate room immediately discoverable from both the feed and story pages.

## ADR-022: Coherent 2+ Outlet Event Clustering, Strict Mock-Row Exclusion & Markdown-URL Secret Healing
- **Date:** 2026-12-30
- **Decision:** Upgraded `pipeline/ingest.py` from regional dry-run buckets (`dryrun_<region>_001`) to `sentence-transformers/all-MiniLM-L6-v2` + salient-token multi-outlet event clustering (`2+` distinct outlets, `S1`..`S5` sentence chunks with `source_url`, mega-event overflow absorption). Added LLM word-count/citation normalizers in `pipeline/score_stage1.py` and `pipeline/generate_stage3.py`, per-citation `chunk_urls` / `source_url` persistence plus automatic `mock_*` cleanup in `pipeline/db_writer.py`, Markdown-bracketed URL healing (`[https://...](...)`) in `db_writer.py` and `web/src/lib/auth.ts`, and strict `not.like.mock_*` filtering in `web/src/lib/supabase.ts`.
- **Rationale:** Unblocks live 6-hour GitHub Actions ingestion end-to-end (verified in run `52670592920`), heals bracketed environment secrets in both GitHub Actions and Vercel, and guarantees zero mock stories appear in production once real briefings exist.

## ADR-023: Dedicated Sports RSS Lane, Domain-Balanced Slot Quotas & Off-Peak `:17` Cron
- **Date:** 2026-12-30
- **Decision:** Added Table 3 (15 verified Football/PL, NBA, F1, Cricket, and Tennis Open RSS feeds -> 38 enabled sources) in `.agent/context/sources_rss.md`. Implemented 4-lane domain-balanced quota allocation (`sports`, `tech`, `markets`, `geopolitics`) across `ingest.py` (`MAX_CANDIDATE_CLUSTERS = 14`), `score_stage1.py`, and `generate_stage3.py` (`MAX_LIVE_STORIES_PER_RUN = 8`), added 1-line `[dropped]` reason telemetry for 100% of skipped publish-ready clusters, parsed Google AI Studio `429` `retryDelay` hints in `lib/model_router.py`, shifted `.github/workflows/ingest.yml` to `cron: "17 */6 * * *"`, and let Next.js native `revalidate = 21600` (`dynamicParams = true`) govern ISR freshness on Vercel.
- **Rationale:** Prevents breaking geopolitical stories from crowding out NBA, Premier League, F1, Cricket, Tennis, and Tech coverage, eliminates silent Stage 3 drops under Free Tier 15-RPM bursts, and avoids GitHub Actions top-of-hour `:00` cron queue congestion.

## ADR-024: 104-Feed Global/Radar/Sports Registry, `> 0.72` Event Merge, Non-Citable YouTube Radars & Max-2-Per-Region Cap
- **Date:** 2026-12-30
- **Decision:** Live-verified (`HTTP 200` + valid XML) and expanded `.agent/context/sources_rss.md` from 38 to **104 enabled feeds** (`89` Open RSS across Core 8 Regions, Sports/Leagues, Middle East & Gulf, South & SE Asia, Africa, Latin America, Spain/Hungary, Canada, and Australia + `15` YouTube Topic Radars including ET Now, TLDR Global/Business/EU/UK, How Money Works, Bloomberg Originals, Groww, StockEdge, and upGrad; `7` unverified/403 feeds kept strictly `TODO_VERIFY_*`). Isolated `youtube_rss` items (`topic_radar=True`, zero citable `chunk_ids`) strictly for upstream topic discovery and angle scouting so 100% of Stage 3 facts, citations, and `source_outlets` derive from open-text journalism. Added `merge_duplicate_clusters()` (`> 0.72` `all-MiniLM-L6-v2` cosine or top salient entity-anchor overlap) in both `ingest.py` and `generate_stage3.py` plus 48-hour Supabase recent-article deduplication, raised `MAX_CANDIDATE_CLUSTERS = 28` with a 1-outlet fallback strictly for verified Table 3 sports desks (PL, La Liga, Serie A, Bundesliga, UCL, NBA, F1, Cricket, Tennis), targeted ~400–485w briefings in `prompt_templates.md`, and enforced `MAX_STORIES_PER_PRIMARY_REGION = 2` per run (`US`, `RU_UA`, etc.).
- **Rationale:** Eliminates duplicate Kyiv/Cuba-style breaking briefings, prevents US or Russia/Ukraine stories from crowding out Sports, Business/Markets, Tech/AI, and Global South/APAC coverage, and scales SPLTNEWS cleanly to 10–20 distinct ~500-word briefings per day at $0 cost.

## ADR-025: 20-Briefing Stage 3 Cap, 2-Pass Min-2/Max-5 Lane Selector, Sports Region-Cap Exemption & 100-Min Workflow Timeout
- **Date:** 2026-12-30
- **Decision:** Raised `.github/workflows/ingest.yml` `timeout-minutes` to `100` and `MAX_CANDIDATE_CLUSTERS` in `pipeline/ingest.py` to `40` (`sports: 12`, `markets: 8`, `tech: 8`, `geopolitics: 12`). Upgraded `pipeline/generate_stage3.py` to `MAX_LIVE_STORIES_PER_RUN = 20`, `MIN_QUOTA_PER_LANE = 2`, `MAX_QUOTA_PER_LANE = 5` via a 2-pass `select_clusters_for_stage3()` selector ordered by composite score (`significance_score + min(outlet_count, 6) * 0.25`), exempted `sports` from `MAX_STORIES_PER_PRIMARY_REGION = 4`, added `time.sleep(1.5)` pacing between live Stage 3 cluster syntheses alongside `MIN_CALL_INTERVAL_S = 4.9` in `lib/model_router.py`, and logged 1-line per-lane selection telemetry.
- **Rationale:** Ensures busy morning sports slates (NBA, Premier League, La Liga, UCL, F1) receive full up-to-5-story coverage without regional truncation or crowding out Markets, Tech, and Geopolitics, while giving GitHub Actions ample headroom for 20-story Gemini + DeBERTa-v3 NLI verification runs.
