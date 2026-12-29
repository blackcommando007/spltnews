-- SPLTNEWS (Project Prism) — Live Supabase PostgreSQL Schema
-- Tables: articles, facets, eval_logs, dpo_pairs (with GIN indexes on tags)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Articles (Stage 3 verified briefings + Stage 2 bias metrics)
CREATE TABLE IF NOT EXISTS public.articles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id TEXT NOT NULL UNIQUE,
    headline TEXT NOT NULL,
    dek TEXT,
    domains TEXT[] NOT NULL DEFAULT '{}',
    regions TEXT[] NOT NULL DEFAULT '{}',
    tags TEXT[] NOT NULL DEFAULT '{}',
    body JSONB NOT NULL,
    include_gen_z_implications BOOLEAN NOT NULL DEFAULT FALSE,
    gen_z_implications TEXT,
    gen_z_mechanism TEXT,
    word_count_total INTEGER NOT NULL,
    citations JSONB NOT NULL DEFAULT '{}'::jsonb,
    uncertainties TEXT[] NOT NULL DEFAULT '{}',
    source_outlets TEXT[] NOT NULL DEFAULT '{}',
    significance_score INTEGER,
    mean_bias_prior REAL,
    stance_entropy_bits REAL,
    stance_entropy_normalized REAL,
    balance_status TEXT,
    published_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Facets (Orthogonal stakeholder rows per story)
CREATE TABLE IF NOT EXISTS public.facets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    article_id UUID REFERENCES public.articles(id) ON DELETE CASCADE,
    story_id TEXT NOT NULL,
    facet_id TEXT NOT NULL,
    stakeholder TEXT NOT NULL,
    interest TEXT NOT NULL,
    stance_summary TEXT NOT NULL,
    claims JSONB NOT NULL DEFAULT '[]'::jsonb,
    strongest_counterpoint JSONB,
    source_outlets TEXT[] NOT NULL DEFAULT '{}',
    points_of_agreement JSONB DEFAULT '[]'::jsonb,
    points_of_disagreement JSONB DEFAULT '[]'::jsonb,
    coverage_gaps TEXT[] DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (story_id, facet_id)
);

-- 3. Evaluation Logs (Passive Day-1 latency, JSON compliance, bias & NLI logs)
CREATE TABLE IF NOT EXISTS public.eval_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id TEXT NOT NULL,
    latency_ms INTEGER,
    json_compliant BOOLEAN NOT NULL DEFAULT TRUE,
    mean_bias_prior REAL,
    stance_entropy_bits REAL,
    stance_entropy_normalized REAL,
    balance_status TEXT,
    rejected_nli_claims JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. DPO Preference Pairs (Rejected NLI claims & regeneration pairs)
CREATE TABLE IF NOT EXISTS public.dpo_pairs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id TEXT,
    source TEXT NOT NULL DEFAULT 'nli_gate',
    prompt TEXT,
    chosen TEXT,
    rejected TEXT NOT NULL,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_articles_tags_gin ON public.articles USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_articles_domains_gin ON public.articles USING GIN (domains);
CREATE INDEX IF NOT EXISTS idx_articles_regions_gin ON public.articles USING GIN (regions);
CREATE INDEX IF NOT EXISTS idx_articles_published_at ON public.articles (published_at DESC);
CREATE INDEX IF NOT EXISTS idx_facets_story_id ON public.facets (story_id);
CREATE INDEX IF NOT EXISTS idx_eval_logs_story_id ON public.eval_logs (story_id, created_at DESC);
