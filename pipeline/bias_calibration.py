"""Stage 2 Bias Calibration & 4-Step Rebalancing Ladder for SPLTNEWS.

Implements the exact helper logic specified in
`.agent/context/bias_calibration_spec.md` (stdlib only).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Any, Iterable, Literal, Protocol, Sequence

__all__ = [
    "BalanceStatus",
    "Bin",
    "SKEW_THRESHOLD",
    "BIN_EDGE",
    "RELEVANCE_FLOOR",
    "ArticleRef",
    "bias_bin",
    "stance_shannon_entropy",
    "BiasAssessment",
    "assess_cluster",
    "SearchFn",
    "RebalanceResult",
    "rebalance_cluster",
    "build_disclaimer",
    "validate_devils_advocate_questions",
]

BalanceStatus = Literal["balanced", "skewed_left", "skewed_right"]
Bin = Literal["left", "center", "right"]

SKEW_THRESHOLD = 0.35       # |mean bias| above this triggers rebalancing
BIN_EDGE = 0.25             # Left < -0.25 <= Center <= +0.25 < Right
RELEVANCE_FLOOR = 0.65      # never add below-floor articles to fix balance


@dataclass(frozen=True)
class ArticleRef:
    article_id: str
    outlet: str
    region: str                       # EU, UK, SG, TW, KR, CN, IN, US
    bias_prior: float                 # [-1.0, +1.0]
    relevance: float                  # [0.0, 1.0], Stage 2 event relevance
    published_at: datetime
    url: str
    title: str
    chunk_ids: tuple[str, ...] = ()
    is_wire: bool = False
    context_only: bool = False        # True only for Step-2 background

    def __post_init__(self) -> None:
        if not -1.0 <= self.bias_prior <= 1.0:
            raise ValueError(f"bias_prior out of [-1, 1]: {self.bias_prior}")
        if not 0.0 <= self.relevance <= 1.0:
            raise ValueError(f"relevance out of [0, 1]: {self.relevance}")


def bias_bin(bias_prior: float) -> Bin:
    if bias_prior < -BIN_EDGE:
        return "left"
    if bias_prior > BIN_EDGE:
        return "right"
    return "center"


def stance_shannon_entropy(
    bias_priors: Iterable[float],
) -> tuple[float, float, dict[Bin, int]]:
    """Return (entropy_bits, entropy_normalized, bin_counts).

    Bins: Left < -0.25, Center [-0.25, +0.25], Right > +0.25.
    Empty input returns (0.0, 0.0, zero counts) rather than raising,
    so callers can distinguish 'no articles' from 'one-bin cluster'
    via the counts.
    """
    counts: dict[Bin, int] = {"left": 0, "center": 0, "right": 0}
    n = 0
    for prior in bias_priors:
        if not -1.0 <= prior <= 1.0:
            raise ValueError(f"bias_prior out of [-1, 1]: {prior}")
        counts[bias_bin(prior)] += 1
        n += 1
    if n == 0:
        return 0.0, 0.0, counts
    entropy = -sum(
        (c / n) * math.log2(c / n) for c in counts.values() if c > 0
    )
    return entropy, entropy / math.log2(3), counts


@dataclass(frozen=True)
class BiasAssessment:
    n_articles: int
    mean_bias: float | None           # None iff n_articles == 0
    entropy_bits: float
    entropy_normalized: float
    bin_counts: dict[Bin, int]
    balance_status: BalanceStatus
    needs_rebalancing: bool
    missing_bins: tuple[Bin, ...]
    polarized: bool                   # Left and Right present, Center empty
    low_diversity: bool               # entropy_normalized < 0.60


def assess_cluster(articles: Sequence[ArticleRef]) -> BiasAssessment:
    """Assess event articles only; context_only items are excluded."""
    event = [a for a in articles if not a.context_only]
    entropy, entropy_norm, counts = stance_shannon_entropy(
        a.bias_prior for a in event
    )
    if not event:
        return BiasAssessment(
            n_articles=0,
            mean_bias=None,
            entropy_bits=0.0,
            entropy_normalized=0.0,
            bin_counts=counts,
            balance_status="balanced",
            needs_rebalancing=False,
            missing_bins=("left", "center", "right"),
            polarized=False,
            low_diversity=True,
        )
    mean_bias = sum(a.bias_prior for a in event) / len(event)
    if mean_bias < -SKEW_THRESHOLD:
        status: BalanceStatus = "skewed_left"
    elif mean_bias > SKEW_THRESHOLD:
        status = "skewed_right"
    else:
        status = "balanced"
    return BiasAssessment(
        n_articles=len(event),
        mean_bias=mean_bias,
        entropy_bits=entropy,
        entropy_normalized=entropy_norm,
        bin_counts=counts,
        balance_status=status,
        needs_rebalancing=status != "balanced",
        missing_bins=tuple(b for b, c in counts.items() if c == 0),
        polarized=(
            counts["left"] > 0
            and counts["right"] > 0
            and counts["center"] == 0
        ),
        low_diversity=entropy_norm < 0.60,
    )


class SearchFn(Protocol):
    """Stage 2 search. Must respect paywall rules and return only
    articles the caller is allowed to ingest."""

    def __call__(
        self,
        *,
        query_terms: Sequence[str],
        regions: Sequence[str] | None,        # None = all 8 regions
        bias_range: tuple[float, float],      # inclusive prior range
        since: datetime,
        until: datetime,
        wire_only: bool,
        limit: int,
    ) -> list[ArticleRef]:
        ...


@dataclass
class RebalanceResult:
    articles: list[ArticleRef]                # event articles, final cluster
    context_articles: list[ArticleRef]        # Step-2 background, tagged
    before: BiasAssessment
    after: BiasAssessment
    steps_attempted: list[str] = field(default_factory=list)
    disclaimer: dict[str, Any] | None = None            # Step-3 metadata, if skewed
    devils_advocate_brief: dict[str, Any] | None = None  # Step-4 brief, if skewed

    @property
    def balance_status(self) -> BalanceStatus:
        return self.after.balance_status


def _needed_bias_range(status: BalanceStatus) -> tuple[float, float]:
    # Skewed Left -> fetch Center/Right; skewed Right -> fetch Left/Center.
    return (-BIN_EDGE, 1.0) if status == "skewed_left" else (-1.0, BIN_EDGE)


def _dedupe(
    candidates: Iterable[ArticleRef],
    existing: Sequence[ArticleRef],
    *,
    relevance_floor: float,
    max_added_per_outlet: int,
) -> list[ArticleRef]:
    seen_ids = {a.article_id for a in existing}
    seen_urls = {a.url for a in existing}
    added_per_outlet: dict[str, int] = {}
    kept: list[ArticleRef] = []
    for cand in sorted(candidates, key=lambda a: a.relevance, reverse=True):
        if cand.article_id in seen_ids or cand.url in seen_urls:
            continue
        if cand.relevance < relevance_floor:
            continue
        if added_per_outlet.get(cand.outlet, 0) >= max_added_per_outlet:
            continue
        kept.append(cand)
        seen_ids.add(cand.article_id)
        seen_urls.add(cand.url)
        added_per_outlet[cand.outlet] = added_per_outlet.get(cand.outlet, 0) + 1
    return kept


def rebalance_cluster(
    initial: Sequence[ArticleRef],
    *,
    query_terms: Sequence[str],
    issue_terms: Sequence[str],
    regions: Sequence[str],
    event_time: datetime,
    search_fn: SearchFn,
    background_fn: SearchFn,
    relevance_floor: float = RELEVANCE_FLOOR,
    max_added_per_outlet: int = 1,
    max_added_total: int = 6,
) -> RebalanceResult:
    """Run the 4-step fallback ladder. Never fakes balance."""
    articles = list(initial)
    before = assess_cluster(articles)
    result = RebalanceResult(
        articles=articles, context_articles=[], before=before, after=before
    )
    if not before.needs_rebalancing:
        return result

    bias_range = _needed_bias_range(before.balance_status)

    # -- Step 1: broaden query / global wire search (same event) ----------
    # Widen in rings; stop as soon as the cluster is balanced. Each ring
    # keeps the relevance floor and the needed-bias range.
    rings = [
        # (query, regions, since, until, wire_only)
        (
            query_terms,
            regions,
            event_time - timedelta(hours=72),
            event_time + timedelta(hours=72),
            False,
        ),
        (
            query_terms,
            None,
            event_time - timedelta(hours=72),
            event_time + timedelta(hours=72),
            True,
        ),  # global wires
        (
            query_terms,
            None,
            event_time - timedelta(days=7),
            event_time + timedelta(days=2),
            False,
        ),  # all regions, wider window
        (
            issue_terms,
            None,
            event_time - timedelta(days=7),
            event_time + timedelta(days=2),
            False,
        ),  # broader issue terms
    ]
    added_total = 0
    for query, ring_regions, since, until, wire_only in rings:
        if not assess_cluster(articles).needs_rebalancing:
            break
        if added_total >= max_added_total:
            break
        if "broaden_query_global_wire" not in result.steps_attempted:
            result.steps_attempted.append("broaden_query_global_wire")
        found = search_fn(
            query_terms=query,
            regions=ring_regions,
            bias_range=bias_range,
            since=since,
            until=until,
            wire_only=wire_only,
            limit=25,
        )
        # Only Center/Right can fix a Left skew (and vice versa); search_fn
        # should already filter, but enforce it here so a buggy adapter
        # cannot 'fix' balance with more of the same side.
        found = [a for a in found if bias_range[0] <= a.bias_prior <= bias_range[1]]
        for cand in _dedupe(
            found,
            articles,
            relevance_floor=relevance_floor,
            max_added_per_outlet=max_added_per_outlet,
        ):
            if added_total >= max_added_total:
                break
            articles.append(cand)
            added_total += 1
            if not assess_cluster(articles).needs_rebalancing:
                break

    result.articles = articles
    result.after = assess_cluster(articles)
    if not result.after.needs_rebalancing:
        return result

    # -- Step 2: 7-30 day broader-issue background, tagged as context -----
    # Context explains the issue; it does not count toward event balance
    # and its chunks must not be cited as evidence for event claims.
    result.steps_attempted.append("background_context_7_30d")
    background = background_fn(
        query_terms=issue_terms,
        regions=None,
        bias_range=bias_range,
        since=event_time - timedelta(days=30),
        until=event_time - timedelta(days=7),
        wire_only=False,
        limit=10,
    )
    result.context_articles = [
        replace(a, context_only=True)
        for a in _dedupe(
            background,
            articles,
            relevance_floor=relevance_floor,
            max_added_per_outlet=max_added_per_outlet,
        )
    ][:4]

    # -- Step 3: emit skewed status + disclaimer (never fake balance) -----
    result.steps_attempted.append("emit_skewed_disclaimer")
    result.disclaimer = build_disclaimer(result)

    # -- Step 4: Stage 4 Devil's Advocate trade-off questions -------------
    result.steps_attempted.append("devils_advocate_questions")
    result.devils_advocate_brief = {
        "mode": "analytical_questions_only",
        "balance_status": result.after.balance_status,
        "missing_bins": list(result.after.missing_bins),
        "instruction": (
            "Raise 3-5 analytical trade-off questions the missing "
            "perspective would likely press (costs, incentives, "
            "second-order effects, what evidence would change the "
            "conclusion). Questions only: assert no new facts, cite no "
            "chunk IDs, invent no quotes or positions for absent sources, "
            "and label the output as generated questions, not reporting."
        ),
    }
    return result


def build_disclaimer(result: RebalanceResult) -> dict[str, Any]:
    after = result.after
    side = "Left-leaning" if after.balance_status == "skewed_left" else "Right-leaning"
    missing = " and ".join(b.title() for b in after.missing_bins) or "other"
    return {
        "balance_status": after.balance_status,   # skewed_left | skewed_right
        "mean_bias_prior": round(after.mean_bias, 3) if after.mean_bias is not None else None,
        "stance_entropy_bits": round(after.entropy_bits, 3),
        "stance_entropy_normalized": round(after.entropy_normalized, 3),
        "bin_counts": dict(after.bin_counts),
        "missing_bins": list(after.missing_bins),
        "context_articles_attached": len(result.context_articles),
        "steps_attempted": list(result.steps_attempted),
        "disclaimer_text": (
            f"Coverage note: reporting we could access on this story so far "
            f"comes mainly from {side} outlets, and we did not find "
            f"comparable {missing} reporting on the event itself. "
            f"Perspectives below reflect the sources cited; background "
            f"context is labelled separately. We will update this story "
            f"if further reporting appears."
        ),
    }


_CHUNK_ID_RE = re.compile(r"\b[A-Za-z0-9][A-Za-z0-9_-]*:S\d+\b")


def validate_devils_advocate_questions(questions: Sequence[str]) -> list[str]:
    """Step-4 output gate: interrogative, uncited, no smuggled facts."""
    if not 3 <= len(questions) <= 5:
        raise ValueError("Devil's Advocate must raise 3-5 questions")
    for q in questions:
        if not q.strip().endswith("?"):
            raise ValueError(f"not a question: {q!r}")
        if _CHUNK_ID_RE.search(q):
            raise ValueError(f"questions must not cite chunk IDs: {q!r}")
    return list(questions)
