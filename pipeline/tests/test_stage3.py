"""Tests for Stage 3 local NLI gate, generator dry-run, and DB writer dry-run."""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from pipeline.db_writer import build_upsert_records, write_to_supabase
from pipeline.generate_stage3 import run_stage3, verify_and_filter_facets
from pipeline.models import (
    NLI_MAX_ATTEMPTS,
    Briefing,
    FacetBreakdown,
    NLIVerdict,
)
from pipeline.nli_gate import NLIGate

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SEED_PATH = REPO_ROOT / "data" / "seed_mock_data.json"


def _fixed_scorer(ent: float, neutral: float, contra: float):
    def _score(_premise: str, _hypothesis: str) -> tuple[float, float, float]:
        return (ent, neutral, contra)

    return _score


def test_nli_gate_pass_fail_and_context_only() -> None:
    chunks = {
        "cna_01:S1": "Regulators are considering making deploying firms responsible for agent actions.",
        "bg_01:S1": "Historical automation debates began in the 1960s.",
    }

    # Passing claim
    gate_pass = NLIGate(mock_mode=True, mock_scorer=_fixed_scorer(0.85, 0.10, 0.05))
    v_pass = gate_pass.verify(
        claim_id="c1",
        claim_text="Firms may be held responsible for agent actions.",
        citations=["cna_01:S1"],
        chunk_texts=chunks,
        attempt=1,
    )
    assert isinstance(v_pass, NLIVerdict)
    assert v_pass.passed and not v_pass.exhausted

    # Failing entailment (< 0.70)
    gate_low_ent = NLIGate(mock_mode=True, mock_scorer=_fixed_scorer(0.55, 0.35, 0.10))
    v_low = gate_low_ent.verify(
        claim_id="c2",
        claim_text="Firms will definitely face fines.",
        citations=["cna_01:S1"],
        chunk_texts=chunks,
        attempt=1,
    )
    assert not v_low.passed and not v_low.exhausted

    # Failing contradiction (> 0.30) even if entailment >= 0.70 (hypothetical boundary)
    gate_high_contra = NLIGate(mock_mode=True, mock_scorer=_fixed_scorer(0.65, 0.00, 0.35))
    v_contra = gate_high_contra.verify(
        claim_id="c3",
        claim_text="Regulators banned all firms.",
        citations=["cna_01:S1"],
        chunk_texts=chunks,
        attempt=2,
    )
    assert not v_contra.passed

    # context_only violation fails regardless of high mock score
    v_ctx = gate_pass.verify(
        claim_id="c4",
        claim_text="Historical automation debates began in the 1960s.",
        citations=["bg_01:S1"],
        chunk_texts=chunks,
        attempt=1,
        context_only_chunk_ids={"bg_01:S1"},
    )
    assert not v_ctx.passed
    assert v_ctx.entailment == 0.0 and v_ctx.contradiction == 1.0

    # Exhaustion at NLI_MAX_ATTEMPTS = 3
    v_exhaust = gate_low_ent.verify(
        claim_id="c5",
        claim_text="Unsupported claim.",
        citations=["cna_01:S1"],
        chunk_texts=chunks,
        attempt=NLI_MAX_ATTEMPTS,
    )
    assert not v_exhaust.passed and v_exhaust.exhausted


def test_verify_and_filter_facets_drops_claim_and_facet_with_coverage_gap() -> None:
    seed = json.loads(SEED_PATH.read_text(encoding="utf-8"))
    raw_fb = copy.deepcopy(seed["facet_breakdown"])
    chunks = {c["chunk_id"]: c["text"] for c in raw_fb["source_chunks"]}
    cleaned = {
        k: v for k, v in raw_fb.items() if k not in {"is_mock", "source_chunks", "question"}
    }

    # Fail every claim in facet_4 -> facet_4 drops (< 2 claims) and adds coverage_gaps
    attempts_seen: list[str] = []

    def _scorer(premise: str, hypothesis: str) -> tuple[float, float, float]:
        if "benchmarks" in hypothesis.lower() or "single-answer" in hypothesis.lower():
            attempts_seen.append(hypothesis)
            return (0.40, 0.35, 0.25)
        return (0.88, 0.08, 0.04)

    def _regen(claim: dict, _verdict: NLIVerdict, _chunks: dict) -> str:
        return claim["claim_text"]

    gate = NLIGate(mock_mode=True, mock_scorer=_scorer)
    breakdown, rejected, _verdicts = verify_and_filter_facets(
        cleaned,
        chunk_texts=chunks,
        allowed_chunk_ids=set(chunks.keys()),
        nli_gate=gate,
        regenerate_claim_fn=_regen,
    )

    assert len(breakdown.facets) == 3
    assert len(rejected) == 2
    assert len(attempts_seen) == 2 * NLI_MAX_ATTEMPTS
    assert any("facet_4" in gap for gap in breakdown.coverage_gaps)


def test_stage3_dry_run_end_to_end_and_db_writer_dry_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_KEY", raising=False)

    out_path = tmp_path / "stage3_output.json"
    result = run_stage3(output_path=out_path, dry_run=True)

    assert out_path.exists()
    assert result["story_count"] >= 1

    for story in result["stories"]:
        briefing = Briefing.model_validate(story["briefing"])
        breakdown = FacetBreakdown.model_validate(story["facet_breakdown"])
        assert briefing.story_id == breakdown.story_id
        assert "balance_status" in story["bias_metrics"]
        assert "stance_entropy_bits" in story["bias_metrics"]
        assert "latency_ms" in story["telemetry"]

    records = build_upsert_records(result)
    expected_facets = sum(
        len(s["facet_breakdown"]["facets"]) for s in result["stories"]
    )
    assert len(records["articles"]) == result["story_count"]
    assert len(records["facets"]) == expected_facets
    assert len(records["eval_logs"]) == result["story_count"]

    summary = write_to_supabase(result, dry_run=True)
    assert summary["mode"] == "dry_run"
    assert summary["counts"]["articles"] == result["story_count"]


def test_event_clustering_and_citation_source_url_preservation() -> None:
    from pipeline.generate_stage3 import (
        build_chunks_from_cluster,
        extract_cluster_sources,
        normalize_live_briefing_payload,
    )
    from pipeline.ingest import build_candidate_clusters, split_into_chunks

    url_a = "https://www.bbc.com/news/articles/c1234567890o"
    url_b = "https://www.politico.eu/article/eu-semiconductor-export-controls-review/"
    url_noise = "https://www.ndtv.com/cricket/domestic-trophy-roundup-999999"

    chunks_a = split_into_chunks(
        "bbc_01",
        "European Union ministers debate new semiconductor export controls",
        "European Union trade ministers met in Brussels to review semiconductor export controls on advanced lithography equipment. Officials warned chip supply chains face tighter licensing rules next quarter.",
        url_a,
    )
    chunks_b = split_into_chunks(
        "politico_01",
        "Brussels weighs tighter semiconductor export controls on lithography gear",
        "Policymakers in Brussels are weighing semiconductor export controls targeting lithography tools across European Union suppliers. Industry groups urged harmonized licensing rules.",
        url_b,
    )
    chunks_noise = split_into_chunks(
        "ndtv_01",
        "Domestic cricket final postponed after heavy monsoon rain in Mumbai",
        "Organizers postponed the domestic cricket final in Mumbai after heavy monsoon rainfall waterlogged the outfield.",
        url_noise,
    )

    items = [
        {
            "source_id": "bbc_01",
            "outlet": "BBC News — World",
            "region": "UK",
            "bias_prior": -0.10,
            "canonical_url": url_a,
            "source_url": url_a,
            "url": url_a,
            "title": "European Union ministers debate new semiconductor export controls",
            "summary": "European Union trade ministers met in Brussels to review semiconductor export controls on lithography equipment.",
            "word_count": 320,
            "published_at": "2026-12-29T10:00:00+00:00",
            "domains": ["Geopolitics", "Technology"],
            "chunk_ids": [c["chunk_id"] for c in chunks_a],
            "chunks": chunks_a,
        },
        {
            "source_id": "politico_01",
            "outlet": "POLITICO Europe",
            "region": "EU",
            "bias_prior": -0.05,
            "canonical_url": url_b,
            "source_url": url_b,
            "url": url_b,
            "title": "Brussels weighs tighter semiconductor export controls on lithography gear",
            "summary": "Policymakers in Brussels are weighing semiconductor export controls targeting lithography tools across European Union suppliers.",
            "word_count": 340,
            "published_at": "2026-12-29T10:20:00+00:00",
            "domains": ["Geopolitics", "AI"],
            "chunk_ids": [c["chunk_id"] for c in chunks_b],
            "chunks": chunks_b,
        },
        {
            "source_id": "ndtv_01",
            "outlet": "NDTV",
            "region": "IN",
            "bias_prior": -0.20,
            "canonical_url": url_noise,
            "source_url": url_noise,
            "url": url_noise,
            "title": "Domestic cricket final postponed after heavy monsoon rain in Mumbai",
            "summary": "Organizers postponed the domestic cricket final in Mumbai after heavy monsoon rainfall.",
            "word_count": 280,
            "published_at": "2026-12-29T11:00:00+00:00",
            "domains": ["Sports"],
            "chunk_ids": [c["chunk_id"] for c in chunks_noise],
            "chunks": chunks_noise,
        },
    ]

    clusters = build_candidate_clusters(items, use_embeddings=False)
    assert len(clusters) == 1
    cluster = clusters[0]
    assert cluster["outlet_count"] == 2
    assert not cluster["cluster_id"].startswith(("mock_", "dryrun_"))

    extracted_sources = extract_cluster_sources(cluster)
    assert {s["source_url"] for s in extracted_sources} == {url_a, url_b}

    built_chunks = build_chunks_from_cluster(cluster)
    allowed_ids = [c["chunk_id"] for c in built_chunks]
    assert all(c["source_url"] in {url_a, url_b} for c in built_chunks)

    # Verify LLM miscounted word_count_total & bracketed citation IDs are normalized cleanly
    normalized = normalize_live_briefing_payload(
        {
            "story_id": "mock_should_be_replaced",
            "headline": "EU weighs tighter export controls on semiconductor lithography tools",
            "dek": "Trade ministers in Brussels are reviewing licensing rules for advanced chipmaking equipment.",
            "domains": ["Geopolitics", "Technology"],
            "regions": ["EU", "UK"],
            "body": {
                "what_happened": "European Union ministers met in Brussels to review export controls.",
                "why_it_matters": "Tighter licensing rules affect chip supply chains and equipment makers.",
                "what_happens_next": "Officials will review harmonized licensing proposals next quarter.",
            },
            "include_gen_z_implications": False,
            "gen_z_implications": None,
            "gen_z_mechanism": None,
            "word_count_total": 999,
            "citations": {
                "what_happened": [f"[{allowed_ids[0]}]"],
                "why_it_matters": ["politico_01"],
                "what_happens_next": [],
                "gen_z_implications": [],
            },
            "uncertainties": [],
            "source_outlets": ["BBC News — World", "POLITICO Europe"],
        },
        cluster,
        allowed_ids,
    )
    validated = Briefing.model_validate(normalized)
    assert not validated.story_id.startswith("mock_")
    assert validated.word_count_total == validated.computed_word_count

    from pipeline.db_writer import normalize_supabase_key, normalize_supabase_url

    assert (
        normalize_supabase_url(
            "[https://zmwijpgrnbvpvsfvbths.supabase.co](https://zmwijpgrnbvpvsfvbths.supabase.co/)"
        )
        == "https://zmwijpgrnbvpvsfvbths.supabase.co"
    )
    assert (
        normalize_supabase_url("[https://zmwijpgrnbvpvsfvbths.supabase.co/rest/v1]")
        == "https://zmwijpgrnbvpvsfvbths.supabase.co"
    )
    assert normalize_supabase_key("`sb_secret_abc123`") == "sb_secret_abc123"


def test_sports_lane_registry_domain_balanced_slots_and_drop_logging() -> None:
    from lib.model_router import extract_retry_after_seconds
    from pipeline.generate_stage3 import (
        format_concise_drop_reason,
        select_stage3_publish_queue,
    )
    from pipeline.ingest import classify_cluster_lane, parse_sources_registry

    sources = parse_sources_registry()
    enabled = [s for s in sources if s.enabled]
    sports_enabled = [
        s
        for s in enabled
        if "Sports" in s.domains and len(s.domains) <= 2
    ]
    # Confirm dedicated Football/PL, NBA, F1, Cricket, and Tennis feeds are active
    assert len(enabled) >= 38
    assert len(sports_enabled) >= 12
    sport_domains = {d for s in sports_enabled for d in s.domains}
    assert {"Football", "Basketball", "F1", "Cricket", "Tennis"} <= sport_domains

    # 5 geopolitics clusters (including 1 duplicate Cuba angle) + 1 Tech + 2 Sports (NBA + PL)
    clusters_by_id = {
        "geo_1": {"headline_candidates": ["UN Security Council debates US strikes on Cuba"]},
        "geo_1_dup": {"headline_candidates": ["Emergency UN Security Council session over US Cuba strikes"]},
        "geo_2": {"headline_candidates": ["EU ministers review Eastern border defense treaty"]},
        "geo_3": {"headline_candidates": ["G7 foreign ministers meet on Red Sea shipping lanes"]},
        "geo_4": {"headline_candidates": ["NATO summit addresses Arctic security posture"]},
        "tech_1": {
            "lane": "tech",
            "headline_candidates": ["TSMC accelerates 2nm semiconductor wafer production"],
        },
        "nba_1": {
            "lane": "sports",
            "headline_candidates": ["Celtics edge Lakers in overtime NBA playoff thriller"],
        },
        "pl_1": {
            "lane": "sports",
            "headline_candidates": ["Arsenal beat Liverpool to tighten Premier League title race"],
        },
    }
    publish_results = [
        {"cluster_id": "geo_1", "significance_score": 10, "primary_domains": ["Geopolitics"]},
        {"cluster_id": "geo_1_dup", "significance_score": 9, "primary_domains": ["Geopolitics"]},
        {"cluster_id": "geo_2", "significance_score": 9, "primary_domains": ["Geopolitics"]},
        {"cluster_id": "geo_3", "significance_score": 9, "primary_domains": ["Geopolitics"]},
        {"cluster_id": "geo_4", "significance_score": 9, "primary_domains": ["Geopolitics"]},
        {"cluster_id": "tech_1", "significance_score": 8, "primary_domains": ["Technology", "Chips"]},
        {"cluster_id": "nba_1", "significance_score": 7, "primary_domains": ["Sports", "Basketball"]},
        {"cluster_id": "pl_1", "significance_score": 7, "primary_domains": ["Sports", "Football"]},
    ]

    # Even with a tight cap of 5, reserved slots protect NBA + PL + Tech from higher-scoring Geopolitics
    selected, dropped = select_stage3_publish_queue(
        publish_results, clusters_by_id, max_stories=5
    )
    selected_ids = {r["cluster_id"] for r in selected}
    assert {"nba_1", "pl_1", "tech_1"} <= selected_ids
    assert len(selected) + len(dropped) == len(publish_results)
    drop_reasons = {d["cluster_id"]: d["reason"] for d in dropped}
    assert drop_reasons["geo_1_dup"] == "duplicate_topic"
    assert any(reason == "per_run_cap" for reason in drop_reasons.values())

    assert (
        classify_cluster_lane([], ["Lakers trade reshapes Western Conference NBA playoffs"])
        == "sports"
    )
    code, detail = format_concise_drop_reason(
        ValueError("nli_gate_zero_facets: 0/3 facets retained >=2 NLI-entailed claims.")
    )
    assert code == "nli_gate_zero_facets" and "0/3 facets" in detail

    delay = extract_retry_after_seconds(
        RuntimeError("429 RESOURCE_EXHAUSTED: limit 15. Please retry in 48.95s.")
    )
    assert delay is not None and 49.0 <= delay <= 52.0
