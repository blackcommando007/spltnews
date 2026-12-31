"""
SPLTNEWS (Project Prism) — Stage 1 / Stage 3 Pydantic v2 models.

These models match, key-for-key, the strict-JSON schemas in
``prompt_templates.md``:

* A) Stage 1 Significance Rubric (five 0-2 sub-scores, publish at >= 7)
* B) Stage 3 Briefing + conditional Gen Z implications (< 500 words)
* C) Stage 3 Facet Claim Extractor (every claim cites exact chunk IDs)

Design notes
------------
* ``extra="forbid"`` everywhere: an LLM that invents a key fails validation
  and goes through the caller's repair/retry path instead of silently
  drifting the schema. Seed/DB records may carry extra fields (``is_mock``,
  ``published_at``, ``significance_score`` on a briefing, ``source_chunks``
  on a Facet breakdown); strip those before validating LLM output, or keep
  a separate persistence model that inherits from these.
* Chunk-ID *format* is checked here; chunk-ID *existence* cannot be, because
  the allowlist lives in the retrieval layer. Use the
  ``validate_*_citations`` helpers at the bottom with the exact set of
  chunk IDs supplied to the model.
* Word counts are recomputed, not trusted. ``word_count_total`` must equal
  the recomputed count, so a model that miscounts fails and retries.
* Requires: pydantic >= 2.0
"""

from __future__ import annotations

from enum import Enum
from typing import Annotated, Iterable

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    StringConstraints,
    field_validator,
    model_validator,
)

__all__ = [
    "ChunkId",
    "Decision",
    "PrimaryLane",
    "DEFAULT_PRIMARY_LANE",
    "LaneClassification",
    "GenZMechanism",
    "ClaimType",
    "Confidence",
    "SubScores",
    "SignificanceResult",
    "BriefingBody",
    "BriefingCitations",
    "Briefing",
    "FacetClaim",
    "Counterpoint",
    "Facet",
    "CitedPoint",
    "FacetBreakdown",
    "NLIVerdict",
    "NLI_MODEL",
    "NLI_ENTAILMENT_MIN",
    "NLI_CONTRADICTION_MAX",
    "NLI_MAX_ATTEMPTS",
    "nli_passes",
    "validate_significance_citations",
    "validate_briefing_citations",
    "validate_facet_citations",
]

# ---------------------------------------------------------------------------
# Shared primitives
# ---------------------------------------------------------------------------

# e.g. "ndtv_01:S4", "cna_02:S1", "politico_eu_01:S2"
ChunkId = Annotated[
    str,
    StringConstraints(
        pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]*:S\d+$",
        strip_whitespace=True,
    ),
]

SubScore = Annotated[StrictInt, Field(ge=0, le=2)]


def _word_count(text: str) -> int:
    return len(text.split())


def _require_unique(values: list[str], field_name: str) -> list[str]:
    if len(set(values)) != len(values):
        raise ValueError(f"{field_name} must not contain duplicates: {values!r}")
    return values


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Decision(str, Enum):
    PUBLISH = "publish"
    HOLD = "hold_for_more_evidence"
    REJECT = "reject"


class PrimaryLane(str, Enum):
    SPORTS = "Sports"
    TECH = "Tech"
    BUSINESS_MARKETS = "Business & Markets"
    GEOPOLITICS = "Geopolitics"
    CLIMATE_SCIENCE = "Climate & Science"
    CULTURE_ENTERTAINMENT = "Culture & Entertainment"
    CURRENT_AFFAIRS = "Current Affairs"


DEFAULT_PRIMARY_LANE = PrimaryLane.CURRENT_AFFAIRS


class LaneClassification(_StrictModel):
    """Strict Pydantic schema for the Stage 1 & Stage 3 LLM-as-a-Judge Lane Classifier."""

    primary_lane: PrimaryLane
    secondary_domains: list[str] = Field(default_factory=list, max_length=4)
    is_state_geopolitics: bool
    rationale: str = Field(min_length=1)

    @field_validator("secondary_domains")
    @classmethod
    def _unique_secondary_domains(cls, v: list[str]) -> list[str]:
        return _require_unique(v, "secondary_domains")

    @field_validator("rationale")
    @classmethod
    def _rationale_max_50_words(cls, v: str) -> str:
        if _word_count(v) > 50:
            raise ValueError(f"rationale must be <= 50 words, got {_word_count(v)}")
        return v

    @model_validator(mode="after")
    def _enforce_negative_geopolitics_rule(self) -> "LaneClassification":
        if self.primary_lane is PrimaryLane.GEOPOLITICS and not self.is_state_geopolitics:
            raise ValueError(
                "Negative Geopolitics Rule violated: primary_lane='Geopolitics' requires "
                "is_state_geopolitics=True (state-to-state diplomacy, military conflict, "
                "sanctions, treaties, or national elections/foreign policy)."
            )
        return self


class GenZMechanism(str, Enum):
    EDUCATION = "education"
    LABOUR = "labour"
    HOUSING_COST_OF_LIVING = "housing_cost_of_living"
    MIGRATION = "migration"
    DIGITAL_RIGHTS = "digital_rights"
    AI_STUDY_WORK = "ai_study_work"
    CLIMATE_HEALTH = "climate_health"
    MACRO_PRICES_RATES = "macro_prices_rates"


class ClaimType(str, Enum):
    FACT = "fact"
    CAUSAL = "causal"
    VALUE = "value"
    PREDICTION = "prediction"


class Confidence(str, Enum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


# ---------------------------------------------------------------------------
# A) Stage 1 — Significance Rubric
# ---------------------------------------------------------------------------


class SubScores(_StrictModel):
    reach: SubScore
    consequence: SubScore
    youth_structural_relevance: SubScore
    evidence_quality: SubScore
    durability_and_novelty: SubScore

    @property
    def total(self) -> int:
        return (
            self.reach
            + self.consequence
            + self.youth_structural_relevance
            + self.evidence_quality
            + self.durability_and_novelty
        )


class SignificanceResult(_StrictModel):
    cluster_id: str = Field(min_length=1)
    coherent: bool
    sub_scores: SubScores
    significance_score: Annotated[StrictInt, Field(ge=0, le=10)]
    decision: Decision
    primary_domains: list[str]
    primary_regions: list[str]
    rationale: str = Field(min_length=1)
    evidence_chunk_ids: list[ChunkId]
    missing_evidence: list[str]
    duplicate_of_story_id: str | None

    @field_validator("primary_domains", "primary_regions", "missing_evidence")
    @classmethod
    def _unique_strings(cls, v: list[str]) -> list[str]:
        return _require_unique(v, "list field")

    @field_validator("evidence_chunk_ids")
    @classmethod
    def _unique_chunk_ids(cls, v: list[str]) -> list[str]:
        return _require_unique(v, "evidence_chunk_ids")

    @field_validator("rationale")
    @classmethod
    def _rationale_max_60_words(cls, v: str) -> str:
        if _word_count(v) > 60:
            raise ValueError(f"rationale must be <= 60 words, got {_word_count(v)}")
        return v

    @model_validator(mode="after")
    def _score_and_decision_consistent(self) -> "SignificanceResult":
        # Core invariant: the headline score is the sum of the sub-scores.
        if self.significance_score != self.sub_scores.total:
            raise ValueError(
                "significance_score must equal sum(sub_scores): "
                f"{self.significance_score} != {self.sub_scores.total} "
                f"({self.sub_scores.model_dump()})"
            )

        score = self.significance_score

        if not self.coherent:
            if score > 3:
                raise ValueError("incoherent cluster must be capped at score 3")
            if self.decision is not Decision.REJECT:
                raise ValueError("incoherent cluster must have decision='reject'")
            return self

        if score <= 4:
            if self.decision is not Decision.REJECT:
                raise ValueError("score <= 4 must have decision='reject'")
        elif score <= 6:
            if self.decision is not Decision.HOLD:
                raise ValueError(
                    "score 5-6 must have decision='hold_for_more_evidence'"
                )
        else:  # score >= 7 and coherent: publish, unless evidence is not ready
            evidence_not_ready = (
                self.sub_scores.evidence_quality == 0 or bool(self.missing_evidence)
            )
            if evidence_not_ready:
                if self.decision not in (Decision.PUBLISH, Decision.HOLD):
                    raise ValueError(
                        "score >= 7 must publish or hold for more evidence"
                    )
            elif self.decision is not Decision.PUBLISH:
                raise ValueError(
                    "score >= 7, coherent, evidence_quality > 0 and no "
                    "missing_evidence must have decision='publish'"
                )
        return self

    @property
    def should_publish(self) -> bool:
        """The Stage 1 gate: score >= 7, coherent, and decision is publish."""
        return (
            self.coherent
            and self.significance_score >= 7
            and self.decision is Decision.PUBLISH
        )


# ---------------------------------------------------------------------------
# B) Stage 3 — Briefing + conditional Gen Z implications
# ---------------------------------------------------------------------------


class BriefingBody(_StrictModel):
    what_happened: str = Field(min_length=1)
    why_it_matters: str = Field(min_length=1)
    what_happens_next: str = Field(min_length=1)


class BriefingCitations(_StrictModel):
    what_happened: list[ChunkId] = Field(min_length=1)
    why_it_matters: list[ChunkId] = Field(min_length=1)
    what_happens_next: list[ChunkId]
    gen_z_implications: list[ChunkId]

    @model_validator(mode="after")
    def _unique_within_sections(self) -> "BriefingCitations":
        for name in (
            "what_happened",
            "why_it_matters",
            "what_happens_next",
            "gen_z_implications",
        ):
            _require_unique(getattr(self, name), f"citations.{name}")
        return self


class Briefing(_StrictModel):
    story_id: str = Field(min_length=1)
    headline: str = Field(min_length=1)
    dek: str = Field(min_length=1)
    domains: list[str] = Field(min_length=1)
    regions: list[str] = Field(min_length=1)
    body: BriefingBody
    include_gen_z_implications: bool
    gen_z_implications: str | None
    gen_z_mechanism: GenZMechanism | None
    word_count_total: Annotated[StrictInt, Field(ge=1, lt=500)]
    citations: BriefingCitations
    uncertainties: list[str]
    source_outlets: list[str] = Field(min_length=1)

    @field_validator("domains", "regions", "uncertainties", "source_outlets")
    @classmethod
    def _unique_strings(cls, v: list[str]) -> list[str]:
        return _require_unique(v, "list field")

    @field_validator("headline")
    @classmethod
    def _headline_max_14_words(cls, v: str) -> str:
        if _word_count(v) > 14:
            raise ValueError(f"headline must be <= 14 words, got {_word_count(v)}")
        return v

    @field_validator("dek")
    @classmethod
    def _dek_max_30_words(cls, v: str) -> str:
        if _word_count(v) > 30:
            raise ValueError(f"dek must be <= 30 words, got {_word_count(v)}")
        return v

    @property
    def computed_word_count(self) -> int:
        parts = [
            self.headline,
            self.dek,
            self.body.what_happened,
            self.body.why_it_matters,
            self.body.what_happens_next,
            self.gen_z_implications or "",
        ]
        return sum(_word_count(p) for p in parts)

    @model_validator(mode="after")
    def _conditional_gen_z_and_word_count(self) -> "Briefing":
        # Conditional "What This Means for Us" block.
        if not self.include_gen_z_implications:
            if self.gen_z_implications is not None:
                raise ValueError(
                    "include_gen_z_implications=False forces "
                    "gen_z_implications=None (omit the block; do not write "
                    "a filler version)"
                )
            if self.gen_z_mechanism is not None:
                raise ValueError(
                    "include_gen_z_implications=False forces "
                    "gen_z_mechanism=None"
                )
            if self.citations.gen_z_implications:
                raise ValueError(
                    "include_gen_z_implications=False forces "
                    "citations.gen_z_implications=[]"
                )
        else:
            if not self.gen_z_implications:
                raise ValueError(
                    "include_gen_z_implications=True requires "
                    "gen_z_implications text"
                )
            words = _word_count(self.gen_z_implications)
            if not 50 <= words <= 100:
                raise ValueError(
                    f"gen_z_implications must be 50-100 words, got {words}"
                )
            if self.gen_z_mechanism is None:
                raise ValueError(
                    "include_gen_z_implications=True requires a "
                    "gen_z_mechanism"
                )
            if not self.citations.gen_z_implications:
                raise ValueError(
                    "include_gen_z_implications=True requires at least one "
                    "citation in citations.gen_z_implications"
                )

        # Word budget: recomputed, and the declared count must match.
        computed = self.computed_word_count
        if computed >= 500:
            raise ValueError(f"briefing must be < 500 words, got {computed}")
        if self.word_count_total != computed:
            raise ValueError(
                "word_count_total must equal the recomputed count "
                f"(headline+dek+body+gen_z_implications): "
                f"{self.word_count_total} != {computed}"
            )
        return self


# ---------------------------------------------------------------------------
# C) Stage 3 — Facet Claim Extractor
# ---------------------------------------------------------------------------


class FacetClaim(_StrictModel):
    claim_id: str = Field(min_length=1)
    claim_text: str = Field(min_length=1)
    claim_type: ClaimType
    citations: list[ChunkId] = Field(min_length=1)
    confidence: Confidence

    @field_validator("citations")
    @classmethod
    def _unique_citations(cls, v: list[str]) -> list[str]:
        return _require_unique(v, "citations")


class Counterpoint(_StrictModel):
    counterpoint_text: str = Field(min_length=1)
    citations: list[ChunkId] = Field(min_length=1)

    @field_validator("citations")
    @classmethod
    def _unique_citations(cls, v: list[str]) -> list[str]:
        return _require_unique(v, "citations")


class CitedPoint(_StrictModel):
    text: str = Field(min_length=1)
    citations: list[ChunkId] = Field(min_length=1)

    @field_validator("citations")
    @classmethod
    def _unique_citations(cls, v: list[str]) -> list[str]:
        return _require_unique(v, "citations")


class Facet(_StrictModel):
    facet_id: str = Field(min_length=1)
    stakeholder: str = Field(min_length=1)
    interest: str = Field(min_length=1)
    stance_summary: str = Field(min_length=1)
    claims: list[FacetClaim] = Field(min_length=2, max_length=4)
    strongest_counterpoint: Counterpoint | None
    source_outlets: list[str] = Field(min_length=1)

    @field_validator("interest")
    @classmethod
    def _interest_max_25_words(cls, v: str) -> str:
        if _word_count(v) > 25:
            raise ValueError(f"interest must be <= 25 words, got {_word_count(v)}")
        return v

    @field_validator("stance_summary")
    @classmethod
    def _stance_max_40_words(cls, v: str) -> str:
        if _word_count(v) > 40:
            raise ValueError(
                f"stance_summary must be <= 40 words, got {_word_count(v)}"
            )
        return v

    @field_validator("source_outlets")
    @classmethod
    def _unique_outlets(cls, v: list[str]) -> list[str]:
        return _require_unique(v, "source_outlets")


class FacetBreakdown(_StrictModel):
    story_id: str = Field(min_length=1)
    facets: list[Facet] = Field(min_length=1, max_length=4)
    points_of_agreement: list[CitedPoint]
    points_of_disagreement: list[CitedPoint]
    coverage_gaps: list[str]

    @model_validator(mode="after")
    def _facet_count_and_uniqueness(self) -> "FacetBreakdown":
        # Exactly 4 orthogonal Facets, or fewer only with an explained gap.
        # Never fabricate a perspective to reach 4.
        if len(self.facets) < 4 and not self.coverage_gaps:
            raise ValueError(
                "fewer than 4 facets requires a non-empty coverage_gaps "
                "explaining the shortfall"
            )

        facet_ids = [f.facet_id for f in self.facets]
        _require_unique(facet_ids, "facet_id")

        stakeholders = [f.stakeholder.strip().casefold() for f in self.facets]
        if len(set(stakeholders)) != len(stakeholders):
            raise ValueError(
                "stakeholders must be pairwise distinct (orthogonal Facets): "
                f"{[f.stakeholder for f in self.facets]!r}"
            )

        claim_ids = [c.claim_id for f in self.facets for c in f.claims]
        _require_unique(claim_ids, "claim_id")
        return self


# ---------------------------------------------------------------------------
# Citation allowlist checks (existence, not just format)
# ---------------------------------------------------------------------------


def _check_allowlist(cited: Iterable[str], allowed: set[str], where: str) -> None:
    unknown = sorted(set(cited) - allowed)
    if unknown:
        raise ValueError(
            f"{where} cites chunk IDs not in the supplied allowlist: {unknown}"
        )


def validate_significance_citations(
    result: SignificanceResult, allowed_chunk_ids: Iterable[str]
) -> SignificanceResult:
    _check_allowlist(
        result.evidence_chunk_ids, set(allowed_chunk_ids), "evidence_chunk_ids"
    )
    return result


def validate_briefing_citations(
    briefing: Briefing, allowed_chunk_ids: Iterable[str]
) -> Briefing:
    allowed = set(allowed_chunk_ids)
    for section in (
        "what_happened",
        "why_it_matters",
        "what_happens_next",
        "gen_z_implications",
    ):
        _check_allowlist(
            getattr(briefing.citations, section), allowed, f"citations.{section}"
        )
    return briefing


def validate_facet_citations(
    breakdown: FacetBreakdown, allowed_chunk_ids: Iterable[str]
) -> FacetBreakdown:
    allowed = set(allowed_chunk_ids)
    for facet in breakdown.facets:
        for claim in facet.claims:
            _check_allowlist(
                claim.citations, allowed, f"{facet.facet_id}/{claim.claim_id}"
            )
        if facet.strongest_counterpoint is not None:
            _check_allowlist(
                facet.strongest_counterpoint.citations,
                allowed,
                f"{facet.facet_id}/strongest_counterpoint",
            )
    for i, point in enumerate(breakdown.points_of_agreement):
        _check_allowlist(point.citations, allowed, f"points_of_agreement[{i}]")
    for i, point in enumerate(breakdown.points_of_disagreement):
        _check_allowlist(point.citations, allowed, f"points_of_disagreement[{i}]")
    return breakdown


# ---------------------------------------------------------------------------
# Stage 3 NLI verification gate (local cross-encoder)
# ---------------------------------------------------------------------------

NLI_MODEL = "cross-encoder/nli-deberta-v3-small"
NLI_ENTAILMENT_MIN = 0.70
NLI_CONTRADICTION_MAX = 0.30
# Total attempts per claim, including the first generation.
# i.e. initial attempt + up to 2 regenerations, then drop the claim.
# If your policy is "3 retries after the first attempt", set this to 4.
NLI_MAX_ATTEMPTS = 3


def nli_passes(entailment: float, contradiction: float) -> bool:
    """A claim passes only if its cited chunks entail it and do not
    contradict it. Both conditions must hold; neither alone is enough."""
    return (
        entailment >= NLI_ENTAILMENT_MIN
        and contradiction <= NLI_CONTRADICTION_MAX
    )


class NLIVerdict(_StrictModel):
    """One verification attempt for one generated claim.

    Premise = concatenated text of ``citations`` chunks (in cited order).
    Hypothesis = the claim text. Scores are the cross-encoder's softmax
    probabilities for entailment / neutral / contradiction.
    """

    claim_id: str = Field(min_length=1)
    citations: list[ChunkId] = Field(min_length=1)
    entailment: float = Field(ge=0.0, le=1.0)
    neutral: float | None = Field(default=None, ge=0.0, le=1.0)
    contradiction: float = Field(ge=0.0, le=1.0)
    attempt: Annotated[StrictInt, Field(ge=1, le=NLI_MAX_ATTEMPTS)]
    model: str = NLI_MODEL

    @model_validator(mode="after")
    def _probabilities_coherent(self) -> "NLIVerdict":
        total = self.entailment + self.contradiction + (self.neutral or 0.0)
        if total > 1.000001:
            raise ValueError(
                "entailment + neutral + contradiction must be <= 1.0, "
                f"got {total:.6f}"
            )
        return self

    @property
    def passed(self) -> bool:
        return nli_passes(self.entailment, self.contradiction)

    @property
    def exhausted(self) -> bool:
        """True when this claim has used its last attempt and still failed:
        the caller must drop the claim, not publish it with a warning."""
        return not self.passed and self.attempt >= NLI_MAX_ATTEMPTS
