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
