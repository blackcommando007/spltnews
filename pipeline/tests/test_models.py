"""Smoke & invariant tests for SPLTNEWS Pydantic v2 schemas and Stage 1 dry-run."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from pipeline.models import (
    NLI_MAX_ATTEMPTS,
    Briefing,
    FacetBreakdown,
    NLIVerdict,
    SignificanceResult,
    validate_facet_citations,
)
from pipeline.score_stage1 import run_stage1

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SEED_PATH = REPO_ROOT / "data" / "seed_mock_data.json"

BRIEFING_SEED_ONLY_KEYS = {"is_mock", "published_at", "significance_score"}
FACET_SEED_ONLY_KEYS = {"is_mock", "source_chunks", "question"}


def _load_seed() -> dict[str, Any]:
    return json.loads(SEED_PATH.read_text(encoding="utf-8"))


def _strip_keys(record: dict[str, Any], keys: set[str]) -> dict[str, Any]:
    return {k: copy.deepcopy(v) for k, v in record.items() if k not in keys}


def test_seed_briefings_validate_strictly() -> None:
    seed = _load_seed()
    raw_briefings = seed["briefings"]
    assert len(raw_briefings) == 3

    expected_counts = {
        "mock_ai_agents_001": 229,
        "mock_sg_macro_001": 233,
        "mock_sports_transfer_001": 131,
    }

    for raw in raw_briefings:
        cleaned = _strip_keys(raw, BRIEFING_SEED_ONLY_KEYS)
        briefing = Briefing.model_validate(cleaned)
        assert briefing.word_count_total == expected_counts[briefing.story_id]
        assert briefing.computed_word_count == briefing.word_count_total


def test_seed_facet_breakdown_validates_strictly_with_allowlist() -> None:
    seed = _load_seed()
    raw_fb = seed["facet_breakdown"]
    allowed_chunks = [c["chunk_id"] for c in raw_fb["source_chunks"]]

    cleaned = _strip_keys(raw_fb, FACET_SEED_ONLY_KEYS)
    breakdown = FacetBreakdown.model_validate(cleaned)
    assert len(breakdown.facets) == 4
    validate_facet_citations(breakdown, allowed_chunks)


def test_significance_rejects_wrong_sub_scores_sum() -> None:
    payload = {
        "cluster_id": "cluster_001",
        "coherent": True,
        "sub_scores": {
            "reach": 2,
            "consequence": 2,
            "youth_structural_relevance": 1,
            "evidence_quality": 2,
            "durability_and_novelty": 1,
        },
        "significance_score": 9,  # actual sum is 8 -> must reject
        "decision": "publish",
        "primary_domains": ["AI"],
        "primary_regions": ["SG"],
        "rationale": "Cross-region shift in supervised AI workflows.",
        "evidence_chunk_ids": ["cna_02:S1"],
        "missing_evidence": [],
        "duplicate_of_story_id": None,
    }
    with pytest.raises(ValidationError, match="significance_score must equal sum"):
        SignificanceResult.model_validate(payload)


def test_briefing_rejects_non_null_gen_z_when_excluded() -> None:
    seed = _load_seed()
    sports_raw = next(
        b for b in seed["briefings"] if b["story_id"] == "mock_sports_transfer_001"
    )
    cleaned = _strip_keys(sports_raw, BRIEFING_SEED_ONLY_KEYS)
    assert cleaned["include_gen_z_implications"] is False
    cleaned["gen_z_implications"] = "Filler text that should never be allowed when omitted."

    with pytest.raises(ValidationError, match="include_gen_z_implications=False"):
        Briefing.model_validate(cleaned)


def test_nli_verdict_attempts_and_exhaustion() -> None:
    assert NLI_MAX_ATTEMPTS == 3
    verdict = NLIVerdict(
        claim_id="facet_1_claim_1",
        citations=["politico_eu_01:S2"],
        entailment=0.40,
        neutral=0.35,
        contradiction=0.25,
        attempt=3,
    )
    assert not verdict.passed
    assert verdict.exhausted


def test_stage1_dry_run_without_api_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    out_file = tmp_path / "stage1_scores.json"
    results = run_stage1(output_path=out_file, dry_run=True)
    assert len(results) >= 1
    assert out_file.exists()
