"""Local NLI verification gate for SPLTNEWS (Project Prism).

Wraps ``cross-encoder/nli-deberta-v3-small`` (lazy-loaded) and enforces the
strict ``NLIVerdict`` contract from ``pipeline/models.py``:

* Premise = concatenated text of cited chunks in cited order.
* Hypothesis = claim text.
* Pass iff ``entailment >= 0.70`` and ``contradiction <= 0.30``.
* Maximum ``NLI_MAX_ATTEMPTS = 3`` (1 initial + up to 2 retries, then drop).
* If all cited chunks for an event claim are tagged ``context_only=True``,
  the claim fails by construction regardless of NLI score.

Provides deterministic ``mock_mode=True`` (``--mock-nli``) so unit tests and
dry-runs execute offline without downloading model weights.
"""

from __future__ import annotations

import math
import re
from typing import Callable, Iterable, Mapping, Sequence

from pipeline.models import (
    NLI_CONTRADICTION_MAX,
    NLI_ENTAILMENT_MIN,
    NLI_MAX_ATTEMPTS,
    NLI_MODEL,
    NLIVerdict,
)

__all__ = [
    "NLI_MODEL",
    "NLI_ENTAILMENT_MIN",
    "NLI_CONTRADICTION_MAX",
    "NLI_MAX_ATTEMPTS",
    "is_context_only_violation",
    "build_premise",
    "NLIGate",
]

_WORD_RE = re.compile(r"[a-z0-9]+")
_NEGATION_WORDS = frozenset({"not", "never", "no", "none", "denied", "refuted", "banned", "false"})


def _tokenize(text: str) -> set[str]:
    return {w for w in _WORD_RE.findall(text.lower()) if len(w) > 2}


def _softmax(logits: Sequence[float]) -> list[float]:
    max_val = max(logits)
    exps = [math.exp(x - max_val) for x in logits]
    denom = sum(exps) or 1.0
    return [x / denom for x in exps]


def is_context_only_violation(
    citations: Sequence[str],
    context_only_chunk_ids: Iterable[str] | None,
) -> bool:
    """True when an event claim cites exclusively context_only background chunks."""
    if not citations or not context_only_chunk_ids:
        return False
    ctx_set = set(context_only_chunk_ids)
    return all(cid in ctx_set for cid in citations)


def build_premise(
    citations: Sequence[str],
    chunk_texts: Mapping[str, str],
) -> str:
    """Concatenate cited chunk texts in cited order."""
    missing = [cid for cid in citations if cid not in chunk_texts]
    if missing:
        raise ValueError(f"Cited chunk IDs missing from chunk_texts map: {missing}")
    return " ".join(chunk_texts[cid].strip() for cid in citations)


MockScorer = Callable[[str, str], tuple[float, float, float]]


def _default_mock_scores(premise: str, hypothesis: str) -> tuple[float, float, float]:
    """Deterministic lexical-overlap mock returning (entailment, neutral, contradiction)."""
    prem_tokens = _tokenize(premise)
    hyp_tokens = _tokenize(hypothesis)
    if not hyp_tokens or not prem_tokens:
        return (0.10, 0.80, 0.10)

    overlap = len(prem_tokens & hyp_tokens) / len(hyp_tokens)
    prem_neg = bool(prem_tokens & _NEGATION_WORDS)
    hyp_neg = bool(hyp_tokens & _NEGATION_WORDS)

    if overlap >= 0.45 and prem_neg != hyp_neg:
        # Opposite polarity on overlapping topic -> mock contradiction.
        return (0.12, 0.23, 0.65)
    if overlap >= 0.45:
        ent = min(0.95, 0.72 + (overlap - 0.45) * 0.40)
        contra = max(0.02, 0.10 - (overlap - 0.45) * 0.10)
        neutral = max(0.0, 1.0 - ent - contra)
        return (round(ent, 4), round(neutral, 4), round(contra, 4))

    ent = max(0.05, min(0.60, overlap * 1.1))
    contra = 0.15
    neutral = max(0.0, 1.0 - ent - contra)
    return (round(ent, 4), round(neutral, 4), round(contra, 4))


class NLIGate:
    """Lazy-loading local cross-encoder NLI verifier with deterministic mock mode."""

    def __init__(
        self,
        *,
        model_name: str = NLI_MODEL,
        mock_mode: bool = False,
        mock_scorer: MockScorer | None = None,
    ) -> None:
        self.model_name = model_name
        self.mock_mode = mock_mode
        self._mock_scorer = mock_scorer or _default_mock_scores
        self._encoder: object | None = None

    def _load_model(self) -> object:
        if self._encoder is not None:
            return self._encoder
        try:
            from sentence_transformers import CrossEncoder  # type: ignore[import-untyped]
        except ImportError as exc:  # pragma: no cover
            raise RuntimeError(
                "sentence-transformers is required when mock_mode=False. "
                "Install pipeline/requirements.txt or pass mock_mode=True."
            ) from exc
        self._encoder = CrossEncoder(self.model_name)
        return self._encoder

    def _score_pair(self, premise: str, hypothesis: str) -> tuple[float, float, float]:
        """Return (entailment, neutral, contradiction) probabilities summing <= 1.0."""
        if self.mock_mode:
            ent, neutral, contra = self._mock_scorer(premise, hypothesis)
        else:
            encoder = self._load_model()
            raw_logits = encoder.predict([(premise, hypothesis)])[0]  # type: ignore[attr-defined]
            # Label order for nli-deberta-v3-small: [contradiction, entailment, neutral]
            probs = _softmax([float(x) for x in raw_logits])
            contra, ent, neutral = probs[0], probs[1], probs[2]

        # Clamp floating-point sum safely within <= 1.0 for NLIVerdict validation.
        total = ent + neutral + contra
        if total > 1.0:
            scale = 1.0 / total
            ent, neutral, contra = ent * scale, neutral * scale, contra * scale
        return (ent, neutral, contra)

    def verify(
        self,
        *,
        claim_id: str,
        claim_text: str,
        citations: Sequence[str],
        chunk_texts: Mapping[str, str],
        attempt: int = 1,
        context_only_chunk_ids: Iterable[str] | None = None,
    ) -> NLIVerdict:
        """Verify one claim attempt and return a strict ``NLIVerdict``."""
        if not 1 <= attempt <= NLI_MAX_ATTEMPTS:
            raise ValueError(
                f"attempt must be in [1, {NLI_MAX_ATTEMPTS}], got {attempt}"
            )

        if is_context_only_violation(citations, context_only_chunk_ids):
            return NLIVerdict(
                claim_id=claim_id,
                citations=list(citations),
                entailment=0.0,
                neutral=0.0,
                contradiction=1.0,
                attempt=attempt,
                model=self.model_name,
            )

        premise = build_premise(citations, chunk_texts)
        ent, neutral, contra = self._score_pair(premise, claim_text)

        ent_r = round(ent, 6)
        contra_r = round(contra, 6)
        neutral_r = max(0.0, min(round(neutral, 6), round(1.0 - ent_r - contra_r, 6)))

        return NLIVerdict(
            claim_id=claim_id,
            citations=list(citations),
            entailment=ent_r,
            neutral=neutral_r,
            contradiction=contra_r,
            attempt=attempt,
            model=self.model_name,
        )
