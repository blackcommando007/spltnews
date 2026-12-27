"""Acceptance tests for Stage 2 Bias Calibration & 4-Step Fallback Ladder."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Sequence

import pytest

from pipeline.bias_calibration import (
    ArticleRef,
    assess_cluster,
    bias_bin,
    rebalance_cluster,
    stance_shannon_entropy,
    validate_devils_advocate_questions,
)


def art(
    i: int,
    prior: float,
    outlet: str | None = None,
    context: bool = False,
    relevance: float = 0.9,
) -> ArticleRef:
    return ArticleRef(
        article_id=f"a{i}",
        outlet=outlet or f"outlet{i}",
        region="UK",
        bias_prior=prior,
        relevance=relevance,
        published_at=datetime(2026, 12, 27, tzinfo=timezone.utc),
        url=f"https://example.org/{i}",
        title=f"t{i}",
        context_only=context,
    )


def test_stance_shannon_entropy_and_bins() -> None:
    # Entropy: one bin -> 0; even three bins -> log2(3); even two bins -> 1 bit
    assert stance_shannon_entropy([-0.55, -0.45, -0.35])[:2] == (0.0, 0.0)
    h, hn, counts = stance_shannon_entropy([-0.5, 0.0, 0.5])
    assert round(h, 3) == 1.585 and round(hn, 3) == 1.0
    assert counts == {"left": 1, "center": 1, "right": 1}
    h, hn, _ = stance_shannon_entropy([-0.8, 0.8])
    assert h == 1.0 and round(hn, 3) == 0.631

    # Bin edges are inclusive for Center
    assert bias_bin(-0.25) == bias_bin(0.25) == "center"
    assert bias_bin(-0.26) == "left" and bias_bin(0.26) == "right"


def test_skew_trigger_context_exclusion_and_polarization() -> None:
    # Skew trigger is strict: exactly +/-0.35 does not trigger
    assert not assess_cluster([art(1, -0.35)]).needs_rebalancing
    assert assess_cluster([art(1, -0.36)]).balance_status == "skewed_left"
    assert assess_cluster([art(1, 0.36)]).balance_status == "skewed_right"

    # Context never fixes event balance
    cluster = [art(1, -0.55), art(2, -0.45), art(3, 0.6, context=True)]
    a = assess_cluster(cluster)
    assert a.n_articles == 2 and a.balance_status == "skewed_left"

    # Polarized but mean-centered: flagged, not rebalancing-triggered
    a = assess_cluster([art(1, -0.8), art(2, 0.8)])
    assert a.mean_bias == 0.0 and a.polarized and not a.needs_rebalancing


def test_devils_advocate_question_validator() -> None:
    valid = [
        "Who bears the cost if demand falls short?",
        "What evidence would change the conclusion?",
        "Which incentives does this create for smaller firms?",
    ]
    assert validate_devils_advocate_questions(valid) == valid

    with pytest.raises(ValueError, match="not a question"):
        validate_devils_advocate_questions(
            [
                "This is a statement.",
                "What evidence would change the conclusion?",
                "Who pays?",
            ]
        )

    with pytest.raises(ValueError, match="must not cite chunk IDs"):
        validate_devils_advocate_questions(
            [
                "Does cna_02:S1 prove this?",
                "What evidence would change the conclusion?",
                "Who pays?",
            ]
        )


def test_rebalance_ladder_step1_balances_and_step2_to_4_fallback() -> None:
    event_time = datetime(2026, 12, 27, tzinfo=timezone.utc)
    initial = [art(1, -0.55), art(2, -0.45), art(3, -0.35)]

    # Case A: Step 1 finds Center + Right event coverage -> balanced, no disclaimer
    def search_hits(
        *,
        query_terms: Sequence[str],
        regions: Sequence[str] | None,
        bias_range: tuple[float, float],
        since: datetime,
        until: datetime,
        wire_only: bool,
        limit: int,
    ) -> list[ArticleRef]:
        return [art(4, 0.0), art(5, 0.45)]

    def empty_search(
        *,
        query_terms: Sequence[str],
        regions: Sequence[str] | None,
        bias_range: tuple[float, float],
        since: datetime,
        until: datetime,
        wire_only: bool,
        limit: int,
    ) -> list[ArticleRef]:
        return []

    balanced = rebalance_cluster(
        initial,
        query_terms=["ai", "agents"],
        issue_terms=["workplace", "automation"],
        regions=["UK", "US"],
        event_time=event_time,
        search_fn=search_hits,
        background_fn=empty_search,
    )
    assert balanced.balance_status == "balanced"
    assert balanced.disclaimer is None
    assert balanced.devils_advocate_brief is None

    # Case B: No event hits, background hits only -> remains skewed_left, emits Steps 2-4
    def background_hits(
        *,
        query_terms: Sequence[str],
        regions: Sequence[str] | None,
        bias_range: tuple[float, float],
        since: datetime,
        until: datetime,
        wire_only: bool,
        limit: int,
    ) -> list[ArticleRef]:
        return [art(10, 0.30)]

    skewed = rebalance_cluster(
        initial,
        query_terms=["ai", "agents"],
        issue_terms=["workplace", "automation"],
        regions=["UK", "US"],
        event_time=event_time,
        search_fn=empty_search,
        background_fn=background_hits,
    )
    assert skewed.balance_status == "skewed_left"
    assert len(skewed.context_articles) == 1
    assert skewed.context_articles[0].context_only is True
    assert skewed.disclaimer is not None
    assert skewed.devils_advocate_brief is not None
    assert skewed.steps_attempted == [
        "broaden_query_global_wire",
        "background_context_7_30d",
        "emit_skewed_disclaimer",
        "devils_advocate_questions",
    ]
