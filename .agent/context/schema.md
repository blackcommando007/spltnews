# Database Schema & Pydantic Contracts (`schema.md`)

Canonical DDL lives in [001_init.sql](file:///Users/avirajgoyle/Desktop/SPLTNEWS/supabase/migrations/001_init.sql), role grants & RLS policies live in [002_grants_and_rls.sql](file:///Users/avirajgoyle/Desktop/SPLTNEWS/supabase/migrations/002_grants_and_rls.sql), and strict Pydantic v2 models (`SignificanceResult`, `Briefing`, `FacetBreakdown`, `NLIVerdict`, and citation allowlist validators) live in [models.py](file:///Users/avirajgoyle/Desktop/SPLTNEWS/pipeline/models.py).

## Live Table Columns Summary

- **`articles`**: `id`, `story_id` (unique), `headline`, `dek`, `domains` (`text[]`), `regions` (`text[]`), `tags` (`text[]`, GIN-indexed), `body` (`jsonb`), `include_gen_z_implications`, `gen_z_implications`, `gen_z_mechanism`, `word_count_total`, `citations` (`jsonb`), `uncertainties` (`text[]`), `source_outlets` (`text[]`), `significance_score`, `mean_bias_prior`, `stance_entropy_bits`, `stance_entropy_normalized`, `balance_status`, `published_at`, `created_at`.
- **`facets`**: `id`, `article_id` (`uuid` FK), `story_id`, `facet_id`, `stakeholder`, `interest`, `stance_summary`, `claims` (`jsonb`), `strongest_counterpoint` (`jsonb`), `source_outlets` (`text[]`), `points_of_agreement` (`jsonb`), `points_of_disagreement` (`jsonb`), `coverage_gaps` (`text[]`), `created_at`.
- **`eval_logs`**: `id`, `story_id`, `latency_ms`, `json_compliant`, `mean_bias_prior`, `stance_entropy_bits`, `stance_entropy_normalized`, `balance_status`, `rejected_nli_claims` (`jsonb`), `created_at`.
- **`dpo_pairs`**: `id`, `story_id`, `source`, `prompt`, `chosen`, `rejected`, `metadata` (`jsonb`), `created_at`.
