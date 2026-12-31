-- SPLTNEWS (Project Prism) — Backfill Mistagged Geopolitics Rows
-- Fixes primary domains[] and GIN-indexed tags[] on the 5 live misclassified articles:
--   1. Kering and Gucci Executives Face Backlash Over Leaked Customer Contempt Footage -> Business & Markets
--   2. Snapchat Parent Agrees to $500 Million Settlement With US States Over Teen Addiction -> Tech / Business & Markets
--   3. Record El Niño and Human-Driven Climate Change Drive Extreme Global Weather in 2026 -> Climate & Science / Current Affairs
--   4. Samsung SDI to Acquire Stellantis Stake in U.S. Battery Venture for €760M -> Business & Markets / Tech
--   5. Dune: Part Three Set for China Release Following Costume Controversy -> Culture & Entertainment / Business & Markets

BEGIN;

-- 1. Kering & Gucci -> Business & Markets
UPDATE public.articles
SET
    domains = ARRAY['Business & Markets', 'Business'],
    tags = ARRAY(
        SELECT DISTINCT t
        FROM unnest(
            array_cat(
                ARRAY(SELECT lower(r) FROM unnest(regions) AS r),
                ARRAY['business & markets', 'business', COALESCE(lower(balance_status), 'balanced')]
            )
        ) AS t
        WHERE t <> '' AND t NOT IN ('geopolitics', 'diplomacy', 'defense', 'defence')
        ORDER BY t
    )
WHERE headline ILIKE '%Kering and Gucci Executives Face Backlash%'
   OR (headline ILIKE '%Kering%' AND headline ILIKE '%Gucci%');

-- 2. Snapchat $500M US States Teen Addiction Settlement -> Tech / Business & Markets
UPDATE public.articles
SET
    domains = ARRAY['Tech', 'Business & Markets'],
    tags = ARRAY(
        SELECT DISTINCT t
        FROM unnest(
            array_cat(
                ARRAY(SELECT lower(r) FROM unnest(regions) AS r),
                ARRAY['tech', 'business & markets', COALESCE(lower(balance_status), 'balanced')]
            )
        ) AS t
        WHERE t <> '' AND t NOT IN ('geopolitics', 'diplomacy', 'defense', 'defence')
        ORDER BY t
    )
WHERE headline ILIKE '%Snapchat Parent Agrees to $500 Million Settlement%'
   OR (headline ILIKE '%Snapchat%' AND headline ILIKE '%Teen Addiction%');

-- 3. Record El Niño & Climate Change Extreme Global Weather -> Climate & Science / Current Affairs
UPDATE public.articles
SET
    domains = ARRAY['Climate & Science', 'Current Affairs'],
    tags = ARRAY(
        SELECT DISTINCT t
        FROM unnest(
            array_cat(
                ARRAY(SELECT lower(r) FROM unnest(regions) AS r),
                ARRAY['climate & science', 'current affairs', COALESCE(lower(balance_status), 'balanced')]
            )
        ) AS t
        WHERE t <> '' AND t NOT IN ('geopolitics', 'diplomacy', 'defense', 'defence')
        ORDER BY t
    )
WHERE headline ILIKE '%El Niño and Human-Driven Climate Change%'
   OR headline ILIKE '%El Nino and Human-Driven Climate Change%'
   OR (headline ILIKE '%El Ni%' AND headline ILIKE '%Extreme Global Weather%');

-- 4. Samsung SDI Acquires Stellantis Stake in U.S. Battery Venture -> Business & Markets / Tech
UPDATE public.articles
SET
    domains = ARRAY['Business & Markets', 'Tech', 'Business'],
    tags = ARRAY(
        SELECT DISTINCT t
        FROM unnest(
            array_cat(
                ARRAY(SELECT lower(r) FROM unnest(regions) AS r),
                ARRAY['business & markets', 'tech', 'business', COALESCE(lower(balance_status), 'balanced')]
            )
        ) AS t
        WHERE t <> '' AND t NOT IN ('geopolitics', 'diplomacy', 'defense', 'defence')
        ORDER BY t
    )
WHERE headline ILIKE '%Samsung SDI to Acquire Stellantis Stake%'
   OR (headline ILIKE '%Samsung SDI%' AND headline ILIKE '%Stellantis%');

-- 5. Dune: Part Three China Release Following Costume Controversy -> Culture & Entertainment / Business & Markets
UPDATE public.articles
SET
    domains = ARRAY['Culture & Entertainment', 'Business & Markets'],
    tags = ARRAY(
        SELECT DISTINCT t
        FROM unnest(
            array_cat(
                ARRAY(SELECT lower(r) FROM unnest(regions) AS r),
                ARRAY['culture & entertainment', 'business & markets', COALESCE(lower(balance_status), 'balanced')]
            )
        ) AS t
        WHERE t <> '' AND t NOT IN ('geopolitics', 'diplomacy', 'defense', 'defence')
        ORDER BY t
    )
WHERE headline ILIKE '%Dune: Part Three Set for China Release%'
   OR (headline ILIKE '%Dune: Part Three%' AND headline ILIKE '%China Release%');

COMMIT;

-- Verification query: confirm zero 'Geopolitics' / 'geopolitics' tags remain on the 5 rows
SELECT
    story_id,
    headline,
    domains,
    tags
FROM public.articles
WHERE headline ILIKE '%Kering%'
   OR headline ILIKE '%Snapchat%'
   OR headline ILIKE '%El Ni%'
   OR headline ILIKE '%Samsung SDI%'
   OR headline ILIKE '%Dune: Part Three%'
ORDER BY published_at DESC;
