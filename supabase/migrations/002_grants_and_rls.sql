-- SPLTNEWS (Project Prism) — Supabase Role Grants & RLS Policies
-- Run once as `postgres` in the Supabase SQL Editor to enable:
--   1. Pipeline writes (`sb_secret_*` -> `service_role`) on all 4 tables
--   2. Public ISR reads (`sb_publishable_*` -> `anon`) ONLY on `articles` and `facets`
--   3. Full lockdown of `eval_logs` and `dpo_pairs` from public/anon access

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Backend pipeline (`service_role` via `sb_secret_*`) full DML access
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.articles,
    public.facets,
    public.eval_logs,
    public.dpo_pairs
TO service_role;

-- Frontend (`anon` via `sb_publishable_*`) strictly read-only on public tables
GRANT SELECT ON TABLE public.articles, public.facets TO anon, authenticated;
REVOKE ALL ON TABLE public.eval_logs, public.dpo_pairs FROM anon, authenticated;

-- Enable Row Level Security on all 4 tables
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eval_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dpo_pairs ENABLE ROW LEVEL SECURITY;

-- Idempotent public read policies on `articles` and `facets`
DROP POLICY IF EXISTS "Public read articles" ON public.articles;
CREATE POLICY "Public read articles"
    ON public.articles
    FOR SELECT
    TO anon, authenticated
    USING (true);

DROP POLICY IF EXISTS "Public read facets" ON public.facets;
CREATE POLICY "Public read facets"
    ON public.facets
    FOR SELECT
    TO anon, authenticated
    USING (true);
