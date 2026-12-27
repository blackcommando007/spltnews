# SPLTNEWS (Project Prism) — Stage 2 Bias Calibration & Rebalancing Spec

> Scope: Stage 2 retrieval/clustering output → Stage 3 briefing/Facets → Stage 4 Devil's Advocate.
> Audience: Gen Z / university students (18–25), Singapore + global.
> Bias prior: continuous, `-1.0` Left, `0.0` Center, `+1.0` Right. A prior is outlet metadata for calibration, never evidence that a claim is true or false, and never a label to assert about an individual article.

## 1. Definitions and target rule

**Bins** (for entropy and missing-perspective checks):

| Bin | Bias prior |
|---|---|
| Left | `< -0.25` |
| Center | `[-0.25, +0.25]` |
| Right | `> +0.25` |

**Rebalancing trigger** (mean-based, strict inequalities):

```text
mean_bias = mean(bias_prior of event articles in cluster)
needs_rebalancing = mean_bias < -0.35 or mean_bias > +0.35
balance_status = "skewed_left"  if mean_bias < -0.35
                 "skewed_right" if mean_bias > +0.35
                 "balanced"     otherwise
```

Notes:

- Compute the mean over **event articles only**. Background/context articles (Step 2 of the ladder) are excluded, otherwise old context could cosmetically "fix" a skewed event cluster — that is fake balance.
- Dedupe syndicated copies of the same wire story before computing the mean, and cap any single outlet's contribution when *adding* rebalancing articles (default: 1 added article per outlet). Five copies of one Left article are one perspective, not five.
- A centered mean is not automatically diverse: `[-0.8, +0.8]` has mean `0.0` but no Center source. That is why entropy and bin counts are reported alongside the mean (see §2), with a `polarized` warning flag. The mean rule remains the rebalancing trigger; entropy is the diversity diagnostic.
- Relevance is a hard floor, not a tradeable. Never add an irrelevant Center/Right article to a Left-skewed cluster (or vice versa) just to move the mean. A balanced cluster about the wrong event is worse than a labelled skewed cluster about the right one.
- Never bypass paywalls during rebalancing. For FT / WSJ / Bloomberg / The Economist / Nikkei Asia / Economic Times, only their free public YouTube RSS items are eligible, exactly as in `sources_rss.md`.

## 2. Stance Shannon Entropy

Entropy over the three bins, in bits, plus a normalized form in `[0, 1]`:

```text
p_bin = count_bin / n
H = -sum(p_bin * log2(p_bin) for bins with p_bin > 0)   # max = log2(3) ≈ 1.585
H_normalized = H / log2(3)
```

Interpretation:

| Situation | H (bits) | H_normalized |
|---|---:|---:|
| All sources in one bin | 0.000 | 0.000 |
| Two bins, evenly split (e.g. Left/Right, no Center) | 1.000 | 0.631 |
| Three bins, evenly split | 1.585 | 1.000 |

Worked example: priors `[-0.55, -0.45, -0.35]` → mean `-0.45`, bins `L=3, C=0, R=0`, `H=0`, status `skewed_left`, rebalancing triggered. Adding Center `0.00` and Right `+0.45` articles → mean `-0.18`, bins `L=3, C=1, R=1`, `H≈1.371`, `H_normalized≈0.865`, status `balanced`.

Suggested editorial flags (diagnostics, not publish gates): `low_diversity` if `H_normalized < 0.60`; `polarized` if Left and Right are both present and Center is empty.

## 3. Exact helper logic

Drop-in Python (stdlib only). Retrieval itself is injected as callables so this module stays testable and provider-agnostic: `search_fn` is your Stage 2 index/RSS search, `background_fn` is the same index queried for broader-issue background.

```python
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Callable, Iterable, Literal, Protocol, Sequence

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
            n_articles=0, mean_bias=None, entropy_bits=0.0,
            entropy_normalized=0.0, bin_counts=counts,
            balance_status="balanced", needs_rebalancing=False,
            missing_bins=("left", "center", "right"),
            polarized=False, low_diversity=True,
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
        polarized=counts["left"] > 0 and counts["right"] > 0
        and counts["center"] == 0,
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
    disclaimer: dict | None = None            # Step-3 metadata, if skewed
    devils_advocate_brief: dict | None = None  # Step-4 brief, if skewed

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
        (query_terms, regions, event_time - timedelta(hours=72),
         event_time + timedelta(hours=72), False),
        (query_terms, None, event_time - timedelta(hours=72),
         event_time + timedelta(hours=72), True),    # global wires
        (query_terms, None, event_time - timedelta(days=7),
         event_time + timedelta(days=2), False),     # all regions, wider window
        (issue_terms, None, event_time - timedelta(days=7),
         event_time + timedelta(days=2), False),     # broader issue terms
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
            query_terms=query, regions=ring_regions, bias_range=bias_range,
            since=since, until=until, wire_only=wire_only, limit=25,
        )
        # Only Center/Right can fix a Left skew (and vice versa); search_fn
        # should already filter, but enforce it here so a buggy adapter
        # cannot 'fix' balance with more of the same side.
        found = [a for a in found if bias_range[0] <= a.bias_prior <= bias_range[1]]
        for cand in _dedupe(
            found, articles,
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
        query_terms=issue_terms, regions=None, bias_range=bias_range,
        since=event_time - timedelta(days=30),
        until=event_time - timedelta(days=7),
        wire_only=False, limit=10,
    )
    result.context_articles = [
        replace(a, context_only=True)
        for a in _dedupe(
            background, articles,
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


def build_disclaimer(result: RebalanceResult) -> dict:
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
```

## 4. The 4-step fallback ladder (normative)

Trigger: initial cluster mean bias `< -0.35` or `> +0.35` — e.g. only Left-leaning sources were fetched and no Center/Right event articles exist in the first pass.

### Step 1 — Broaden query / global wire search

- Widen in rings, re-assessing after each ring and stopping as soon as `needs_rebalancing` is false: (a) original regions, ±72h; (b) all 8 regions, wire sources only, ±72h; (c) all regions, −7d/+2d; (d) broader issue terms instead of event terms, same window as (c).
- Restrict fetched candidates to the needed side: Center/Right (`bias_prior >= -0.25`) for `skewed_left`; Left/Center (`bias_prior <= +0.25`) for `skewed_right`.
- Keep the relevance floor (default `0.65`), dedupe by article ID and canonical URL, cap additions at 1 per outlet and 6 total. Label opinion/analysis as such in metadata; do not pass opinion off as straight news to fill a bin.
- Paywall rule unchanged: paywalled outlets contribute only via free public YouTube RSS.

### Step 2 — 7–30 day broader-issue background, tagged as context

- If Step 1 cannot balance the event cluster, fetch broader-issue background published 7–30 days before the event, from the needed side where possible, capped at 4 items.
- Tag every such item `context_only: true`. Context may be shown in a clearly labelled "Background" module and cited for background statements with that label.
- Context chunks must **not** be cited as evidence for claims about the event itself, and context articles are excluded from mean bias, entropy, and bin counts. Counting them would be fake balance.

### Step 3 — Emit `skewed_left` / `skewed_right` with disclaimer metadata

- If the event cluster is still skewed, publish (subject to the Stage 1 gate) with `balance_status: "skewed_left" | "skewed_right"` and the disclaimer object from `build_disclaimer` above: mean bias prior, entropy (bits + normalized), bin counts, missing bins, steps attempted, and reader-facing `disclaimer_text`.
- **Never fake balance.** Forbidden: relabelling an outlet's prior to move the mean; presenting context as event coverage; synthesising an opposing Facet no source holds; quoting a source that was not retrieved; quietly dropping same-side articles solely to move the mean (dropping duplicates/low-relevance items under the normal rules is fine, and must be logged).
- Keep the cluster in a re-check queue (e.g. re-run Step 1 at +6h and +24h); if balancing reporting appears, update the story, recompute metrics, and clear or revise the disclaimer with a visible update note.

### Step 4 — Stage 4 Devil's Advocate: analytical trade-off questions only

- Stage 4 may raise the questions the missing perspective would likely press — trade-offs, costs, incentives, second-order effects, and what evidence would change the conclusion.
- Output is 3–5 questions, validated by `validate_devils_advocate_questions`: each ends with `?`, none cites a chunk ID, none asserts a fact, quote, statistic, or position attributable to an absent source.
- Label in the UI as generated discussion questions (e.g. "Questions to consider"), visually and structurally separate from cited Facet claims. Questions must not smuggle presupposed facts ("Why did the policy fail?" presupposes failure; "What evidence would show whether the policy is working?" does not).

## 5. Interaction with Stage 1, Stage 3, and the NLI gate

```text
Stage 1 significance (publish if score >= 7 and coherent)
  -> Stage 2 assess_cluster()
       balanced  -> Stage 3 briefing + Facets as normal
       skewed    -> ladder Steps 1-2 -> reassess
                    balanced -> Stage 3 as normal
                    skewed   -> Stage 3 with Step-3 disclaimer metadata
                                + Step-4 Devil's Advocate questions
  -> Stage 3 claim generation (exact chunk-ID citations)
  -> NLI gate per claim (local cross-encoder/nli-deberta-v3-small)
  -> publish / hold / drop-claim decisions below
```

NLI rules (apply identically to balanced and skewed clusters; skew is disclosed, never compensated for by lowering the evidence bar):

- Every generated claim cites exact chunk IDs from the supplied allowlist; premise = concatenated cited chunk text, hypothesis = claim text.
- Pass iff `entailment >= 0.70` **and** `contradiction <= 0.30`.
- On failure, regenerate the claim with the failed verdict as feedback, up to 3 total attempts (initial + 2 retries). Still failing → **drop the claim**. Do not publish it with a warning, and do not swap in a vaguer uncited version.
- If dropping claims leaves a Facet with fewer than 2 claims, drop that Facet and record a `coverage_gaps` entry; if a briefing section loses all supporting citations, regenerate that section once, else hold the story.
- Context-only chunks (Step 2) can entail background statements only. A claim about the event whose citations are all `context_only` fails by construction, regardless of its NLI scores.
- Devil's Advocate questions (Step 4) are not factual claims and do not enter the NLI gate; they pass the question validator in §3 instead.

## 6. Acceptance tests

```python
from datetime import datetime, timezone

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

def art(i, prior, outlet=None, context=False):
    return ArticleRef(
        article_id=f"a{i}", outlet=outlet or f"outlet{i}", region="UK",
        bias_prior=prior, relevance=0.9,
        published_at=datetime(2026, 12, 27, tzinfo=timezone.utc),
        url=f"https://example.org/{i}", title=f"t{i}",
        context_only=context,
    )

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

# Devil's Advocate gate
validate_devils_advocate_questions([
    "Who bears the cost if demand falls short?",
    "What evidence would change the conclusion?",
    "Which incentives does this create for smaller firms?",
])
```
