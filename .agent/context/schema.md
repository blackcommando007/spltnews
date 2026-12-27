# Database Schema & Pydantic Contracts (`schema.md`)

Canonical DDL lives in [001_init.sql](file:///Users/avirajgoyle/Desktop/SPLTNEWS/supabase/migrations/001_init.sql) and strict Pydantic v2 models (`SignificanceResult`, `Briefing`, `FacetBreakdown`, `NLIVerdict`, and citation allowlist validators) live in [models.py](file:///Users/avirajgoyle/Desktop/SPLTNEWS/pipeline/models.py).

## Supabase PostgreSQL DDL (`001_init.sql`)

```sql
-- SPLTNEWS (Project Prism) — Initial Supabase PostgreSQL Schema
-- Tables: articles, facets, eval_logs, dpo_pairs (with GIN indexes on tags)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Articles (Stage 1 & Stage 2 outputs)
CREATE TABLE IF NOT EXISTS articles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    url_hash TEXT NOT NULL UNIQUE,
    canonical_url TEXT NOT NULL,
    title TEXT NOT NULL,
    source_name TEXT NOT NULL,
    region TEXT NOT NULL CHECK (region IN ('EU', 'UK', 'SG', 'TW', 'KR', 'CN', 'IN', 'US')),
    domain TEXT NOT NULL CHECK (domain IN ('Geopolitics', 'Macro', 'Business', 'Markets', 'AI', 'Chips', 'Tech', 'Sports')),
    bias_prior DOUBLE PRECISION NOT NULL DEFAULT 0.0 CHECK (bias_prior >= -1.0 AND bias_prior <= 1.0),
    summary TEXT,
    genz_implications TEXT,
    word_count INTEGER NOT NULL DEFAULT 0,
    significance_score DOUBLE PRECISION,
    stance_entropy DOUBLE PRECISION,
    cluster_id UUID,
    tags TEXT[] NOT NULL DEFAULT '{}',
    citations JSONB NOT NULL DEFAULT '[]'::jsonb,
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Facets (~1,000w orthogonal stakeholder matrices + Co-STORM Mind Map)
CREATE TABLE IF NOT EXISTS facets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    article_id UUID REFERENCES articles(id) ON DELETE CASCADE,
    cluster_id UUID,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    stakeholders JSONB NOT NULL DEFAULT '[]'::jsonb,
    mind_map JSONB NOT NULL DEFAULT '{}'::jsonb,
    debate_starters JSONB NOT NULL DEFAULT '[]'::jsonb,
    stance_entropy DOUBLE PRECISION,
    mean_bias DOUBLE PRECISION CHECK (mean_bias IS NULL OR (mean_bias >= -1.0 AND mean_bias <= 1.0)),
    tags TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Evaluation Logs (NLI Citation Gate, Bias Calibration, FYP 4-Tier Ablations)
CREATE TABLE IF NOT EXISTS eval_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    article_id UUID REFERENCES articles(id) ON DELETE SET NULL,
    facet_id UUID REFERENCES facets(id) ON DELETE SET NULL,
    pipeline_stage TEXT NOT NULL,
    model_name TEXT NOT NULL,
    tier TEXT,
    entailment_score DOUBLE PRECISION,
    contradiction_score DOUBLE PRECISION,
    stance_entropy DOUBLE PRECISION,
    input_tokens INTEGER,
    output_tokens INTEGER,
    passed BOOLEAN NOT NULL DEFAULT FALSE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    tags TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. DPO Preference Pairs (QLoRA / DPO alignment dataset)
CREATE TABLE IF NOT EXISTS dpo_pairs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    article_id UUID REFERENCES articles(id) ON DELETE SET NULL,
    prompt TEXT NOT NULL,
    chosen TEXT NOT NULL,
    rejected TEXT NOT NULL,
    chosen_score DOUBLE PRECISION,
    rejected_score DOUBLE PRECISION,
    source TEXT NOT NULL DEFAULT 'pipeline',
    tags TEXT[] NOT NULL DEFAULT '{}',
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- GIN indexes on tags for fast array containment queries (@>, &&)
CREATE INDEX IF NOT EXISTS idx_articles_tags_gin ON articles USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_facets_tags_gin ON facets USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_eval_logs_tags_gin ON eval_logs USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_dpo_pairs_tags_gin ON dpo_pairs USING GIN (tags);

-- Supporting B-tree indexes for common feed, cluster, and evaluation queries
CREATE INDEX IF NOT EXISTS idx_articles_region_domain ON articles (region, domain);
CREATE INDEX IF NOT EXISTS idx_articles_published_at ON articles (published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_cluster_id ON articles (cluster_id);
CREATE INDEX IF NOT EXISTS idx_facets_article_id ON facets (article_id);
CREATE INDEX IF NOT EXISTS idx_eval_logs_stage ON eval_logs (pipeline_stage, created_at DESC);
```
