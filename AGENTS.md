# AGENTS.md — SPLTNEWS (Project Prism) Master Constitution

## 1. Mission & Product Flow
- **Project:** SPLTNEWS (Project Prism) — $0-cost, multi-perspective current-affairs platform for Gen Z (18–25) + NTU EEE ML/NLP FYP.
- **Core Flow:**
  1. **Automated Feed (every 6h):** Sub-500w briefings + conditional 50–100w "Gen Z Implications" (include for policy/labor/AI; omit for routine sports transfers).
  2. **Facets (~1,000w):** Orthogonal stakeholder matrices calibrated across Left (-1.0), Center (0.0), Right (+1.0) priors.
  3. **The Roundtable (Co-STORM):** Socratic Moderator + 2–3 stakeholder agents with a JSON Mind Map. Strict **5-turn max cap** per article (`localStorage` + server rate check).
- **Games ($0 Client-Side):** News Connections (16-tile 4x4 clustering, build first), TWTW (10-Q weekly quiz), Mini-Crossword. Streaks/stats in `localStorage` + Chart.js. No mandatory auth.
- **Scope:** 8 Regions (EU, UK, SG, TW, KR, CN, IN, US) | Geopolitics, Macro, Business, Markets, AI, Chips, Tech, Sports.

## 2. Tech Stack & Model Routing
- **Frontend:** Next.js (App Router), Tailwind CSS, Chart.js -> deployed on Vercel ($0).
- **Database:** Supabase PostgreSQL (GIN-indexed tags) -> tables: `articles`, `facets`, `eval_logs`, `dpo_pairs`.
- **Pipeline:** Python 3.11 in GitHub Actions (`0 */6 * * *`), `feedparser`, `trafilatura`, `sentence-transformers`, `cross-encoder/nli-deberta-v3-small`, Pydantic.
- **LLM Router (`lib/model_router.py`):** Default `gemini-2.5-flash-lite` via Google AI Studio. Never hardcode model strings in business logic.

## 3. Pipeline Gates & Non-Negotiables
- **Ingestion (Stage 1):** SHA-256 canonical URL dedup + embedding cosine similarity > 0.85 drop (7-day window). 4-step noise filter: drop <250w stubs/gossip, domain relevance gate, 2+ outlet clustering, LLM significance >= 7/10 (graceful empty allowed).
- **Bias Calibration (Stage 2):** AllSides/Ad Fontes priors `[-1.0, +1.0]`. If cluster mean < -0.35 or > +0.35, trigger rebalancing query. Track Stance Shannon Entropy.
- **Citation Gate (Stage 3):** Split sources into chunk IDs (`[ndtv_01:S4]`). Every `Claim` must pass `DeBERTa-v3` NLI (`entailment >= 0.70`, `contradiction <= 0.30`). Retry failed claim max 2–3 times; else drop.
- **Anti-Sycophancy (Stage 4):** Keep debate context < 800 input tokens/turn (400w summary + Facets + 3 pre-seeded starters).

## 4. Hard-Coded Anti-Patterns (NEVER DO)
- **NO** Playwright, Puppeteer, or Selenium scraping (use `feedparser` + `trafilatura` + free YouTube channel RSS).
- **NO** paywall bypassing or inline `<iframe>` embedding (use plain `<a href="...">` source links; Singapore Copyright Act 2021).
- **NO** paid backend state for games or debate turns (use `localStorage`).
- **NO** bloated context: keep this file < 150 lines; load `.agent/context/*.md` strictly just-in-time.
- **NO** printing verbose logs into chat: pipe shell output through `| tail -n 30`.

## 5. Memory & Context Protocol
- At task start, read `.agent/PROGRESS.md` and `.agent/DECISIONS.md`.
- Write active notes to `.agent/SCRATCHPAD.md`; clear it when the task completes.
- At ~60% context usage or session end, summarize state into `.agent/PROGRESS.md`, clear `.agent/SCRATCHPAD.md`, and start a fresh chat.

## 6. Just-In-Time Context Index
- SQL DDL & Pydantic models -> `.agent/context/schema.md`
- 8-Region Open RSS & Paywalled YouTube RSS registries -> `.agent/context/sources_rss.md`
- FYP 4-Tier Ablations, Co-STORM harness & QLoRA/DPO scripts -> `.agent/context/fyp_rl_pipeline.md`
