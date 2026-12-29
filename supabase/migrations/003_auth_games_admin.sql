-- SPLTNEWS — Phase C: Auth Profiles, Scheduled Games, Cloud Attempts & Admin RLS
-- Run in the Supabase SQL Editor as `postgres`.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. Profiles (1:1 with auth.users, default role = 'user')
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT,
    display_name TEXT,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Auto-create a 'user' profile row whenever someone signs up in Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, display_name, role)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(
            NULLIF(TRIM(NEW.raw_user_meta_data->>'display_name'), ''),
            SPLIT_PART(COALESCE(NEW.email, ''), '@', 1)
        ),
        'user'
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- Backfill any pre-existing auth.users rows into public.profiles
INSERT INTO public.profiles (id, email, display_name, role)
SELECT
    u.id,
    u.email,
    COALESCE(
        NULLIF(TRIM(u.raw_user_meta_data->>'display_name'), ''),
        SPLIT_PART(COALESCE(u.email, ''), '@', 1)
    ),
    'user'
FROM auth.users u
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 2. Briefing Clusters Games (`cluster_games`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cluster_games (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    groups JSONB NOT NULL,
    publish_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cluster_games_publish_at
    ON public.cluster_games (publish_at DESC);

-- ============================================================================
-- 3. TWTW 10-Question Weekly Quiz Games (`twtw_games`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.twtw_games (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    week_label TEXT,
    questions JSONB NOT NULL,
    publish_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_twtw_games_publish_at
    ON public.twtw_games (publish_at DESC);

-- ============================================================================
-- 4. Per-User Cloud Game Attempts (`game_attempts`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.game_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    game_type TEXT NOT NULL CHECK (game_type IN ('clusters', 'twtw')),
    game_id UUID NOT NULL,
    score INTEGER NOT NULL,
    max_score INTEGER NOT NULL,
    mistakes INTEGER DEFAULT 0,
    completed_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_game_attempts_user_type_completed
    ON public.game_attempts (user_id, game_type, completed_at DESC);

-- ============================================================================
-- 5. Role Grants & Row Level Security (RLS)
-- ============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT ALL ON TABLE
    public.profiles,
    public.cluster_games,
    public.twtw_games,
    public.game_attempts
TO service_role;

GRANT SELECT ON TABLE public.cluster_games, public.twtw_games TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.cluster_games, public.twtw_games TO authenticated;
GRANT SELECT, INSERT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (display_name) ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT ON TABLE public.game_attempts TO authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cluster_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.twtw_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_attempts ENABLE ROW LEVEL SECURITY;

-- Profiles RLS: users read their own profile and cannot self-escalate role to 'admin'
DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
CREATE POLICY "Users read own profile"
    ON public.profiles
    FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users insert own user profile" ON public.profiles;
CREATE POLICY "Users insert own user profile"
    ON public.profiles
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = id AND role = 'user');

DROP POLICY IF EXISTS "Users update own display_name without role escalation" ON public.profiles;
CREATE POLICY "Users update own display_name without role escalation"
    ON public.profiles
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- cluster_games RLS:
-- Public & standard users can SELECT only published games (`publish_at <= now()`).
-- Admins can SELECT all (including future scheduled drafts), INSERT, UPDATE, and DELETE.
DROP POLICY IF EXISTS "Public read published cluster_games" ON public.cluster_games;
CREATE POLICY "Public read published cluster_games"
    ON public.cluster_games
    FOR SELECT
    TO anon, authenticated
    USING (publish_at <= NOW());

DROP POLICY IF EXISTS "Admins full access cluster_games" ON public.cluster_games;
CREATE POLICY "Admins full access cluster_games"
    ON public.cluster_games
    FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'admin'
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'admin'
        )
    );

-- twtw_games RLS:
-- Public & standard users can SELECT only published quizzes (`publish_at <= now()`).
-- Admins can SELECT all (including future scheduled drafts), INSERT, UPDATE, and DELETE.
DROP POLICY IF EXISTS "Public read published twtw_games" ON public.twtw_games;
CREATE POLICY "Public read published twtw_games"
    ON public.twtw_games
    FOR SELECT
    TO anon, authenticated
    USING (publish_at <= NOW());

DROP POLICY IF EXISTS "Admins full access twtw_games" ON public.twtw_games;
CREATE POLICY "Admins full access twtw_games"
    ON public.twtw_games
    FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'admin'
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'admin'
        )
    );

-- game_attempts RLS: users can SELECT and INSERT strictly their own rows
DROP POLICY IF EXISTS "Users read own game_attempts" ON public.game_attempts;
CREATE POLICY "Users read own game_attempts"
    ON public.game_attempts
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own game_attempts" ON public.game_attempts;
CREATE POLICY "Users insert own game_attempts"
    ON public.game_attempts
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

-- ============================================================================
-- 6. Seed Initial Published Games (Deterministic UUIDs for Day-1 Cloud Sync)
-- ============================================================================
INSERT INTO public.cluster_games (id, slug, title, groups, publish_at)
VALUES
(
    '11111111-1111-4111-8111-000000000001',
    'chips-models-and-the-singapore-dollar',
    'Chips, models and the Singapore dollar',
    '[
      {
        "tier": "Tier 1",
        "category": "AI building blocks",
        "items": ["TOKEN", "EMBEDDING", "INFERENCE", "TRANSFORMER"],
        "explanation": "Core concepts in how large language models process and generate text.",
        "link_url": "/facets/mock_ai_agents_001"
      },
      {
        "tier": "Tier 2",
        "category": "Inside a semiconductor fab",
        "items": ["WAFER", "LITHOGRAPHY", "CLEANROOM", "YIELD"],
        "explanation": "Chips are patterned by lithography on wafers in cleanrooms; yield is the share that work.",
        "link_url": "/"
      },
      {
        "tier": "Tier 3",
        "category": "Singapore policy abbreviations",
        "items": ["MAS", "S$NEER", "CPF", "GST"],
        "explanation": "Monetary Authority of Singapore, its exchange-rate band, Central Provident Fund, and Goods and Services Tax.",
        "link_url": "/facets/mock_sg_macro_001"
      },
      {
        "tier": "Tier 4",
        "category": "Can follow ''trade''",
        "items": ["WAR", "DEAL", "DEFICIT", "EMBARGO"],
        "explanation": "Trade war, trade deal, trade deficit and trade embargo.",
        "link_url": "/"
      }
    ]'::jsonb,
    '2026-12-27T00:00:00+08:00'
),
(
    '11111111-1111-4111-8111-000000000002',
    'matchday-across-four-sports',
    'Matchday across four sports',
    '[
      {
        "tier": "Tier 1",
        "category": "Football positions",
        "items": ["STRIKER", "WINGER", "FULLBACK", "GOALKEEPER"],
        "explanation": "Four roles in a football team, from attack to goal.",
        "link_url": "/facets/mock_sports_transfer_001"
      },
      {
        "tier": "Tier 2",
        "category": "Tennis Grand Slam tournaments",
        "items": ["WIMBLEDON", "ROLAND GARROS", "US OPEN", "AUSTRALIAN OPEN"],
        "explanation": "The four majors that make up the calendar Grand Slam.",
        "link_url": "/"
      },
      {
        "tier": "Tier 3",
        "category": "Ways a cricket batter is out",
        "items": ["BOWLED", "CAUGHT", "LBW", "RUN OUT"],
        "explanation": "Four dismissal methods; LBW is leg before wicket.",
        "link_url": "/"
      },
      {
        "tier": "Tier 4",
        "category": "Formula 1 race terms",
        "items": ["DRS", "PIT STOP", "POLE POSITION", "SAFETY CAR"],
        "explanation": "Drag Reduction System, tyre-change stop, first grid slot, and the car that neutralises a race.",
        "link_url": "/"
      }
    ]'::jsonb,
    '2026-12-28T00:00:00+08:00'
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.twtw_games (id, slug, title, week_label, questions, publish_at)
VALUES
(
    '22222222-2222-4222-8222-000000000001',
    'twtw-2026-week-52',
    'This Week That Was: Supervised Agents, S$NEER & Transfer Clauses',
    '2026 · Week 52',
    '[
      {
        "question": "What distinguishes the newly deployed workplace AI agents from standard single-prompt chatbots in this week''s briefing?",
        "options": [
          "They break a goal into multi-step tasks across workplace apps under human supervision",
          "They run autonomously with zero human approval or audit logs",
          "They replace neural language models with deterministic spreadsheet macros",
          "They are restricted exclusively to offline university servers"
        ],
        "correct_index": 0,
        "explanation": "The briefing highlights a shift from one-prompt chat replies to systems that plan multi-step workflows across workplace apps and report back for human approval.",
        "link_url": "/facets/mock_ai_agents_001"
      },
      {
        "question": "As software firms roll out multi-step AI agents, where is the core operational bottleneck shifting?",
        "options": [
          "From cloud storage capacity to keyboard typing speed",
          "From generating text or code to verifying multi-step outputs",
          "From hiring domain specialists to writing longer chat prompts",
          "From enterprise permissions to consumer social-media distribution"
        ],
        "correct_index": 1,
        "explanation": "Because errors can propagate across several steps before a human notices, audit trails, permissions, and verification tests become as commercially important as raw generation.",
        "link_url": "/facets/mock_ai_agents_001"
      },
      {
        "question": "In Facet 1 (Regulators and policymakers), how are regulators considering treating actions taken by a deployed AI agent?",
        "options": [
          "As legal force majeure with no corporate accountability",
          "As the personal liability of entry-level interns only",
          "As the responsibility of the deploying firm, with auditability required at scale",
          "As exempt from oversight whenever productivity speed gains exceed 10%"
        ],
        "correct_index": 2,
        "explanation": "Cited chunk [politico_eu_01:S2] notes regulators are considering attributing an agent''s actions directly to the deploying firm so accountability scales with deployment.",
        "link_url": "/facets/mock_ai_agents_001"
      },
      {
        "question": "How do employers and worker representatives frame the Gen Z impact of workplace AI agents across Facet 2?",
        "options": [
          "Routine tasks will expand entry-level headcount without changing required skills",
          "All universities have agreed on a permanent total ban on AI tools",
          "Agents only affect senior executives and leave first jobs untouched",
          "Routine tasks automate first, shifting internships toward supervised workflows and verification while raising hiring concerns"
        ],
        "correct_index": 3,
        "explanation": "Worker representatives warn routine task automation could shrink entry-level hiring ([ndtv_01:S4]), while employers say internships will test supervised agent workflows and judgement ([cna_02:S4]).",
        "link_url": "/facets/mock_ai_agents_001"
      },
      {
        "question": "Why do technical experts and civil-society auditors in Facet 4 argue single-answer accuracy benchmarks fall short for AI agents?",
        "options": [
          "Single-answer benchmarks take too much electricity to run",
          "Errors can compound across sequential steps before a person catches them, and benchmarks lag real workplace use",
          "Vendors refuse to market speed gains in coding or research",
          "Investors no longer fund evaluation or permission tooling"
        ],
        "correct_index": 1,
        "explanation": "Technical experts ([dw_01:S2], [guardian_01:S3]) point out that compounding errors across multi-step workflows make static single-turn accuracy an incomplete safety measure.",
        "link_url": "/facets/mock_ai_agents_001"
      },
      {
        "question": "Unlike most central banks that set a headline short-term interest rate, what is Singapore''s primary monetary policy lever?",
        "options": [
          "The Singapore dollar''s trade-weighted exchange-rate policy band (S$NEER)",
          "A fixed peg solely to the euro",
          "Quarterly caps on commercial bank mortgage approvals",
          "Direct price controls on all domestic restaurant menus"
        ],
        "correct_index": 0,
        "explanation": "Singapore manages monetary policy primarily by steering the trade-weighted Singapore dollar nominal effective exchange rate (S$NEER) band.",
        "link_url": "/facets/mock_sg_macro_001"
      },
      {
        "question": "What inflation balance led Singapore''s central bank to hold its policy band unchanged in the macro briefing?",
        "options": [
          "Both imported energy prices and domestic rents fell below zero",
          "Imported inflation spiked sharply while domestic wages collapsed",
          "Imported inflation had eased, while domestic services prices remained firm",
          "Global commodity markets closed for an extended holiday"
        ],
        "correct_index": 2,
        "explanation": "Keeping the S$NEER stance steady balances softer imported price pressures against sticky domestic services inflation.",
        "link_url": "/facets/mock_sg_macro_001"
      },
      {
        "question": "What trade-off does a relatively firm Singapore dollar create if neighbouring regional currencies weaken?",
        "options": [
          "It automatically doubles imported food and fuel bills",
          "It eliminates all foreign exchange trading in Asia",
          "It forces domestic universities to freeze tuition immediately",
          "It helps contain imported costs but can squeeze exporters and tourism-facing firms"
        ],
        "correct_index": 3,
        "explanation": "A strong currency dampens imported food, energy, and travel costs for residents, but makes local exports and visitor spending relatively pricier abroad.",
        "link_url": "/facets/mock_sg_macro_001"
      },
      {
        "question": "Why does the macro briefing warn new graduates that eventual monetary policy easing would only be ''half the story''?",
        "options": [
          "Central bank announcements never affect borrowing costs or rents",
          "If easing comes because growth weakens, cheaper money can arrive alongside a tougher first-job market",
          "Currency policy only applies to retired bondholders",
          "Lower global rates guarantee higher starting salaries across every sector"
        ],
        "correct_index": 1,
        "explanation": "When policy eases in response to slowing growth, softer financing costs often coincide with weaker graduate and internship hiring.",
        "link_url": "/facets/mock_sg_macro_001"
      },
      {
        "question": "In Northbridge United''s transfer briefing, how did the selling club keep future upside—and why did SPLTNEWS omit the Gen Z Implications block?",
        "options": [
          "Via a sell-on clause; omitted because routine sports transfers lack a structural youth policy, labour, or macro mechanism",
          "Via stadium naming rights; omitted to save word count above 1,000 words",
          "Via a loan-back swap; omitted because UK stories never include youth context",
          "Via broadcasting royalties; omitted due to missing source citations"
        ],
        "correct_index": 0,
        "explanation": "The selling club retained a sell-on clause on any future move, and SPLTNEWS strictly omits ''What This Means for Us'' for routine transfers without structural Gen Z impact.",
        "link_url": "/facets/mock_sports_transfer_001"
      }
    ]'::jsonb,
    '2026-12-29T00:00:00+08:00'
)
ON CONFLICT (slug) DO NOTHING;
