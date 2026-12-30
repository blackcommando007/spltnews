"""Stage 3 Briefing & Facet Generator with Bias Calibration & NLI Gate.

Consumes publish-ready clusters from ``data/stage1_scores.json``, runs Stage 2
bias calibration (``assess_cluster`` -> ``rebalance_cluster`` if skewed),
generates Briefing and FacetBreakdown via ``lib/model_router.py`` using
``.agent/context/prompt_templates.md``, validates strictly against
``pipeline/models.py``, and verifies every Facet claim through
``pipeline/nli_gate.py``.

Failed claims are regenerated with the failed ``NLIVerdict`` as feedback up to
``NLI_MAX_ATTEMPTS = 3`` (1 initial + 2 retries); still failing -> drop the
claim. If a Facet drops below 2 claims, drop that Facet and append a
``coverage_gaps`` entry.

Supports ``--dry-run`` (and ``--mock-nli``) to run end-to-end offline and write
verified output + rejected NLI claim logs to ``data/stage3_output.json``.
"""

from __future__ import annotations

import argparse
import copy
import json
import logging
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

logger = logging.getLogger(__name__)
MAX_LIVE_STORIES_PER_RUN = 8
STAGE3_LANE_QUOTAS: dict[str, int] = {
    "sports": 2,
    "tech": 2,
    "markets": 2,
    "geopolitics": 2,
}
VALID_GEN_Z_MECHANISMS = frozenset(
    {
        "education",
        "labour",
        "housing_cost_of_living",
        "migration",
        "digital_rights",
        "ai_study_work",
        "climate_health",
        "macro_prices_rates",
    }
)
VALID_CLAIM_TYPES = frozenset({"fact", "causal", "value", "prediction"})
VALID_CONFIDENCES = frozenset({"high", "medium", "low"})

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from pipeline.bias_calibration import (  # noqa: E402
    ArticleRef,
    RebalanceResult,
    assess_cluster,
    rebalance_cluster,
)
from pipeline.ingest import (  # noqa: E402
    classify_cluster_lane,
    select_domain_balanced_entries,
)
from pipeline.models import (  # noqa: E402
    NLI_MAX_ATTEMPTS,
    Briefing,
    FacetBreakdown,
    NLIVerdict,
    validate_briefing_citations,
    validate_facet_citations,
)
from pipeline.nli_gate import NLIGate, is_context_only_violation  # noqa: E402

STAGE1_SCORES_PATH = REPO_ROOT / "data" / "stage1_scores.json"
CLUSTERS_PATH = REPO_ROOT / "data" / "sample_clusters.json"
SEED_PATH = REPO_ROOT / "data" / "seed_mock_data.json"
PROMPTS_PATH = REPO_ROOT / ".agent" / "context" / "prompt_templates.md"
OUTPUT_PATH = REPO_ROOT / "data" / "stage3_output.json"

_CODE_BLOCK_RE = re.compile(r"```text\n(.*?)\n```", re.DOTALL)


def load_stage3_prompts(
    md_path: Path = PROMPTS_PATH,
) -> tuple[tuple[str, str], tuple[str, str]]:
    """Return ((briefing_sys, briefing_user), (facet_sys, facet_user))."""
    content = md_path.read_text(encoding="utf-8")
    _, rest = content.split("## B) Stage 3", maxsplit=1)
    section_b, section_c = rest.split("## C) Stage 3", maxsplit=1)

    b_blocks = _CODE_BLOCK_RE.findall(section_b)
    c_blocks = _CODE_BLOCK_RE.findall(section_c)
    if len(b_blocks) < 2 or len(c_blocks) < 2:
        raise RuntimeError(f"Expected 2 ```text blocks each in Stage 3 B & C of {md_path}")
    return (b_blocks[0].strip(), b_blocks[1].strip()), (c_blocks[0].strip(), c_blocks[1].strip())


def _strip_json_fences(raw: str) -> str:
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def _parse_iso_dt(value: str | None) -> datetime:
    if not value:
        return datetime.now(timezone.utc)
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return datetime.now(timezone.utc)


def _empty_search(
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


def cluster_to_article_refs(cluster: dict[str, Any]) -> list[ArticleRef]:
    refs: list[ArticleRef] = []
    for idx, item in enumerate(cluster.get("items", []), start=1):
        refs.append(
            ArticleRef(
                article_id=str(item.get("source_id") or f"item_{idx}"),
                outlet=str(item.get("outlet") or "Unknown"),
                region=str(item.get("region") or (cluster.get("regions") or ["SG"])[0]),
                bias_prior=float(item.get("bias_prior", 0.0)),
                relevance=float(item.get("relevance", 0.9)),
                published_at=_parse_iso_dt(item.get("published_at")),
                url=str(item.get("canonical_url") or item.get("url") or f"https://example.org/{idx}"),
                title=str(item.get("title") or ""),
                chunk_ids=tuple(item.get("chunk_ids", [])),
                context_only=bool(item.get("context_only", False)),
            )
        )
    return refs


def extract_cluster_sources(cluster: dict[str, Any]) -> list[dict[str, Any]]:
    """Extract per-article source metadata so frontend outlet pills link directly to real URLs."""
    sources: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for item in cluster.get("items", []):
        outlet = str(item.get("outlet") or "").strip()
        raw_url = str(
            item.get("source_url") or item.get("canonical_url") or item.get("url") or ""
        ).strip()
        if not outlet or not raw_url.startswith(("http://", "https://")) or "example.org" in raw_url:
            continue
        key = (outlet.lower(), raw_url)
        if key in seen:
            continue
        seen.add(key)
        sources.append(
            {
                "outlet": outlet,
                "url": raw_url,
                "source_url": raw_url,
                "title": str(item.get("title") or "").strip(),
                "source_id": str(item.get("source_id") or "").strip(),
                "chunk_ids": list(item.get("chunk_ids", [])),
            }
        )
    return sources


def build_chunks_from_cluster(cluster: dict[str, Any]) -> list[dict[str, Any]]:
    chunks: list[dict[str, Any]] = []
    for item in cluster.get("items", []):
        source_url = str(
            item.get("source_url") or item.get("canonical_url") or item.get("url") or ""
        ).strip()
        raw_item_chunks = item.get("chunks")
        if isinstance(raw_item_chunks, list) and raw_item_chunks:
            for c_entry in raw_item_chunks:
                if not isinstance(c_entry, dict):
                    continue
                cid = str(c_entry.get("chunk_id") or "").strip()
                c_text = str(c_entry.get("text") or "").strip()
                if not cid or not c_text:
                    continue
                chunks.append(
                    {
                        "chunk_id": cid,
                        "source_id": item.get("source_id", ""),
                        "outlet": item.get("outlet", ""),
                        "region": item.get("region", ""),
                        "bias_prior": float(item.get("bias_prior", 0.0)),
                        "published_at": item.get("published_at", ""),
                        "source_url": str(c_entry.get("source_url") or source_url),
                        "text": c_text,
                        "context_only": bool(item.get("context_only", False)),
                    }
                )
        else:
            text = str(item.get("summary") or item.get("title") or "").strip()
            for cid in item.get("chunk_ids", []):
                chunks.append(
                    {
                        "chunk_id": cid,
                        "source_id": item.get("source_id", ""),
                        "outlet": item.get("outlet", ""),
                        "region": item.get("region", ""),
                        "bias_prior": float(item.get("bias_prior", 0.0)),
                        "published_at": item.get("published_at", ""),
                        "source_url": source_url,
                        "text": text,
                        "context_only": bool(item.get("context_only", False)),
                    }
                )
    return chunks


def _trim_to_words(text: str, max_words: int) -> str:
    words = text.split()
    if len(words) <= max_words:
        return text.strip()
    return " ".join(words[:max_words]).rstrip(",;:-") + "."


def _clean_chunk_list(
    raw_list: Any,
    allowed_list: list[str],
    *,
    require_non_empty: bool = False,
) -> list[str]:
    allowed_set = set(allowed_list)
    by_prefix: dict[str, str] = {}
    for cid in allowed_list:
        by_prefix.setdefault(cid.split(":", maxsplit=1)[0], cid)

    cleaned: list[str] = []
    if isinstance(raw_list, list):
        for item in raw_list:
            tok = str(item or "").strip().strip("[]")
            if tok in allowed_set and tok not in cleaned:
                cleaned.append(tok)
            elif tok in by_prefix and by_prefix[tok] not in cleaned:
                cleaned.append(by_prefix[tok])
    if require_non_empty and not cleaned and allowed_list:
        cleaned = [allowed_list[0]]
    return cleaned


def normalize_live_briefing_payload(
    raw: dict[str, Any],
    cluster: dict[str, Any],
    allowed_list: list[str],
) -> dict[str, Any]:
    """Repair LLM word-count arithmetic and citation formatting prior to strict Briefing validation."""
    headline = _trim_to_words(str(raw.get("headline") or "").strip(), 14)
    if not headline:
        headline = _trim_to_words(
            str((cluster.get("headline_candidates") or ["Global Policy Briefing"])[0]),
            14,
        )

    slug_base = re.sub(r"[^a-z0-9]+", "-", headline.lower()).strip("-")[:48] or "briefing"
    date_prefix = datetime.now(timezone.utc).strftime("%Y%m%d")
    raw_sid = str(raw.get("story_id") or "").strip()
    if (
        not raw_sid
        or raw_sid.startswith(("mock_", "dryrun_"))
        or raw_sid in {"story_1", "story_01"}
    ):
        story_id = f"live-{date_prefix}-{slug_base}"
    else:
        clean_sid = re.sub(r"[^a-zA-Z0-9_-]+", "-", raw_sid).strip("-")
        story_id = (
            f"live-{date_prefix}-{slug_base}"
            if clean_sid.startswith(("mock_", "dryrun_"))
            else clean_sid
        )

    dek = _trim_to_words(str(raw.get("dek") or headline).strip(), 30)
    raw_body = raw.get("body") if isinstance(raw.get("body"), dict) else {}
    what_happened = str(raw_body.get("what_happened") or dek).strip()
    why_it_matters = str(raw_body.get("why_it_matters") or dek).strip()
    what_happens_next = str(raw_body.get("what_happens_next") or dek).strip()

    include_genz = bool(raw.get("include_gen_z_implications", False))
    genz_text = (
        str(raw.get("gen_z_implications") or "").strip()
        if include_genz and raw.get("gen_z_implications")
        else None
    )
    genz_mech = str(raw.get("gen_z_mechanism") or "").strip() or None
    if include_genz and genz_text:
        gz_words = genz_text.split()
        if len(gz_words) > 100:
            genz_text = _trim_to_words(genz_text, 96)
            gz_words = genz_text.split()
        if len(gz_words) < 50:
            # Omit undersized Gen Z block rather than failing strict 50-100w contract
            include_genz = False
            genz_text = None
            genz_mech = None
        elif genz_mech not in VALID_GEN_Z_MECHANISMS:
            genz_mech = "macro_prices_rates"
    else:
        include_genz = False
        genz_text = None
        genz_mech = None

    # Enforce < 500 total words across headline + dek + body + gen_z_implications
    fixed_words = (
        len(headline.split())
        + len(dek.split())
        + (len(genz_text.split()) if genz_text else 0)
    )
    body_budget = max(90, 485 - fixed_words)
    body_total = (
        len(what_happened.split())
        + len(why_it_matters.split())
        + len(what_happens_next.split())
    )
    if body_total > body_budget:
        per_part = max(30, body_budget // 3)
        what_happened = _trim_to_words(what_happened, per_part + 15)
        why_it_matters = _trim_to_words(why_it_matters, per_part)
        remaining = max(
            20,
            body_budget - len(what_happened.split()) - len(why_it_matters.split()),
        )
        what_happens_next = _trim_to_words(what_happens_next, remaining)

    raw_cit = raw.get("citations") if isinstance(raw.get("citations"), dict) else {}
    citations = {
        "what_happened": _clean_chunk_list(
            raw_cit.get("what_happened"), allowed_list, require_non_empty=True
        ),
        "why_it_matters": _clean_chunk_list(
            raw_cit.get("why_it_matters"), allowed_list, require_non_empty=True
        ),
        "what_happens_next": _clean_chunk_list(
            raw_cit.get("what_happens_next"), allowed_list, require_non_empty=False
        ),
        "gen_z_implications": (
            _clean_chunk_list(
                raw_cit.get("gen_z_implications"), allowed_list, require_non_empty=True
            )
            if include_genz
            else []
        ),
    }

    cluster_domains = [str(d).strip() for d in cluster.get("domains", []) if str(d).strip()]
    domains = list(
        dict.fromkeys(
            str(d).strip() for d in (raw.get("domains") or cluster_domains or ["Geopolitics"]) if str(d).strip()
        )
    )
    cluster_regions = [str(r).strip() for r in cluster.get("regions", []) if str(r).strip()]
    regions = list(
        dict.fromkeys(
            str(r).strip() for r in (raw.get("regions") or cluster_regions or ["US"]) if str(r).strip()
        )
    )
    cluster_outlets = [
        str(it.get("outlet")).strip()
        for it in cluster.get("items", [])
        if str(it.get("outlet") or "").strip()
    ]
    outlets = list(
        dict.fromkeys(
            str(o).strip()
            for o in (raw.get("source_outlets") or cluster_outlets or ["Reuters"])
            if str(o).strip()
        )
    )
    if cluster_outlets:
        # Ensure all corroborating cluster outlets appear in source_outlets
        for co in cluster_outlets:
            if co not in outlets:
                outlets.append(co)

    uncertainties = list(
        dict.fromkeys(
            str(u).strip()
            for u in (raw.get("uncertainties") or [])
            if isinstance(u, str) and str(u).strip()
        )
    )

    recomputed_wc = sum(
        len(part.split())
        for part in (
            headline,
            dek,
            what_happened,
            why_it_matters,
            what_happens_next,
            genz_text or "",
        )
    )

    return {
        "story_id": story_id,
        "headline": headline,
        "dek": dek,
        "domains": domains,
        "regions": regions,
        "body": {
            "what_happened": what_happened,
            "why_it_matters": why_it_matters,
            "what_happens_next": what_happens_next,
        },
        "include_gen_z_implications": include_genz,
        "gen_z_implications": genz_text,
        "gen_z_mechanism": genz_mech,
        "word_count_total": recomputed_wc,
        "citations": citations,
        "uncertainties": uncertainties,
        "source_outlets": outlets,
    }


def normalize_live_facet_payload(
    raw: dict[str, Any],
    story_id: str,
    cluster: dict[str, Any],
    allowed_list: list[str],
) -> dict[str, Any]:
    """Normalize LLM Facet JSON keys, word caps, and citation IDs prior to NLI verification."""
    cluster_outlets = list(
        dict.fromkeys(
            str(it.get("outlet")).strip()
            for it in cluster.get("items", [])
            if str(it.get("outlet") or "").strip()
        )
    ) or ["Reuters"]

    facets_out: list[dict[str, Any]] = []
    seen_stakeholders: set[str] = set()
    coverage_gaps = [
        str(g).strip()
        for g in (raw.get("coverage_gaps") or [])
        if isinstance(g, str) and str(g).strip()
    ]

    for f_idx, raw_f in enumerate((raw.get("facets") or [])[:4], start=1):
        if not isinstance(raw_f, dict):
            continue
        facet_id = f"facet_{f_idx}"
        stakeholder = str(raw_f.get("stakeholder") or f"Stakeholder Group {f_idx}").strip()
        if stakeholder.casefold() in seen_stakeholders:
            stakeholder = f"{stakeholder} ({f_idx})"
        seen_stakeholders.add(stakeholder.casefold())

        interest = _trim_to_words(
            str(raw_f.get("interest") or "Direct institutional stake in policy and market outcomes.").strip(),
            25,
        )
        stance_summary = _trim_to_words(
            str(raw_f.get("stance_summary") or interest).strip(),
            40,
        )

        claims_out: list[dict[str, Any]] = []
        for c_idx, raw_c in enumerate((raw_f.get("claims") or [])[:4], start=1):
            if not isinstance(raw_c, dict):
                continue
            c_text = str(raw_c.get("claim_text") or "").strip()
            c_cits = _clean_chunk_list(raw_c.get("citations"), allowed_list)
            if not c_text or not c_cits:
                continue
            c_type = str(raw_c.get("claim_type") or "fact").strip().lower()
            if c_type not in VALID_CLAIM_TYPES:
                c_type = "fact"
            c_conf = str(raw_c.get("confidence") or "medium").strip().lower()
            if c_conf not in VALID_CONFIDENCES:
                c_conf = "medium"
            claims_out.append(
                {
                    "claim_id": f"{facet_id}_claim_{c_idx}",
                    "claim_text": c_text,
                    "claim_type": c_type,
                    "citations": c_cits,
                    "confidence": c_conf,
                }
            )

        if len(claims_out) < 2:
            coverage_gaps.append(
                f"Omitted {stakeholder}: fewer than 2 directly cited claims in cluster."
            )
            continue

        cp_out: dict[str, Any] | None = None
        raw_cp = raw_f.get("strongest_counterpoint")
        if isinstance(raw_cp, dict):
            cp_text = str(raw_cp.get("counterpoint_text") or "").strip()
            cp_cits = _clean_chunk_list(raw_cp.get("citations"), allowed_list)
            if cp_text and cp_cits:
                cp_out = {"counterpoint_text": cp_text, "citations": cp_cits}

        f_outlets = list(
            dict.fromkeys(
                str(o).strip()
                for o in (raw_f.get("source_outlets") or cluster_outlets)
                if str(o).strip()
            )
        ) or cluster_outlets[:1]

        facets_out.append(
            {
                "facet_id": facet_id,
                "stakeholder": stakeholder,
                "interest": interest,
                "stance_summary": stance_summary,
                "claims": claims_out,
                "strongest_counterpoint": cp_out,
                "source_outlets": f_outlets,
            }
        )

    def _clean_points(raw_pts: Any) -> list[dict[str, Any]]:
        pts: list[dict[str, Any]] = []
        if isinstance(raw_pts, list):
            for pt in raw_pts[:4]:
                if not isinstance(pt, dict):
                    continue
                txt = str(pt.get("text") or "").strip()
                cits = _clean_chunk_list(pt.get("citations"), allowed_list)
                if txt and cits:
                    pts.append({"text": txt, "citations": cits})
        return pts

    if len(facets_out) < 4 and not coverage_gaps:
        coverage_gaps.append(
            f"Reporting excerpts supported {len(facets_out)} distinct stakeholder group(s)."
        )

    return {
        "story_id": story_id,
        "facets": facets_out,
        "points_of_agreement": _clean_points(raw.get("points_of_agreement")),
        "points_of_disagreement": _clean_points(raw.get("points_of_disagreement")),
        "coverage_gaps": coverage_gaps,
    }


def _load_seed_dry_run_story() -> tuple[dict[str, Any], dict[str, Any], list[dict[str, Any]]]:
    """Use the canonical seed AI-agents story for offline Stage 3 dry-runs."""
    seed = json.loads(SEED_PATH.read_text(encoding="utf-8"))
    raw_briefing = next(
        b for b in seed["briefings"] if b["story_id"] == "mock_ai_agents_001"
    )
    raw_facets = seed["facet_breakdown"]

    briefing_payload = {
        k: copy.deepcopy(v)
        for k, v in raw_briefing.items()
        if k not in {"is_mock", "published_at", "significance_score", "sources"}
    }
    facet_payload = {
        k: copy.deepcopy(v)
        for k, v in raw_facets.items()
        if k not in {"is_mock", "source_chunks", "question"}
    }

    chunks = [
        {
            "chunk_id": c["chunk_id"],
            "source_id": c["chunk_id"].split(":", maxsplit=1)[0],
            "outlet": c["outlet"],
            "region": "SG" if c["outlet"] == "CNA" else "US",
            "bias_prior": 0.10 if c["outlet"] == "CNA" else -0.25,
            "published_at": raw_briefing["published_at"],
            "text": c["text"],
            "context_only": False,
        }
        for c in raw_facets["source_chunks"]
    ]
    return briefing_payload, facet_payload, chunks


RegenerateClaimFn = Callable[[dict[str, Any], NLIVerdict, Mapping[str, str]], str]


def verify_and_filter_facets(
    raw_facet_payload: dict[str, Any],
    *,
    chunk_texts: Mapping[str, str],
    allowed_chunk_ids: set[str],
    nli_gate: NLIGate,
    context_only_chunk_ids: set[str] | None = None,
    regenerate_claim_fn: RegenerateClaimFn | None = None,
) -> tuple[FacetBreakdown, list[dict[str, Any]], list[dict[str, Any]]]:
    """Validate Facets and verify every claim through the NLI gate.

    Retries failing claims up to ``NLI_MAX_ATTEMPTS = 3`` (1 initial + 2 retries).
    Claims still failing are dropped and logged in ``rejected_nli_claims``.
    Facets dropping below 2 claims are removed and explained in ``coverage_gaps``.
    """
    payload = copy.deepcopy(raw_facet_payload)
    kept_facets: list[dict[str, Any]] = []
    coverage_gaps: list[str] = list(payload.get("coverage_gaps", []))
    rejected_logs: list[dict[str, Any]] = []
    all_verdicts: list[dict[str, Any]] = []

    for facet in payload.get("facets", []):
        kept_claims: list[dict[str, Any]] = []
        for claim in facet.get("claims", []):
            claim_text = str(claim["claim_text"])
            citations = list(claim["citations"])
            passed_claim = False
            last_verdict: NLIVerdict | None = None

            # In live runs, once a Facet already has >= 2 verified claims, avoid
            # burning extra LLM quota regenerating optional 3rd/4th claims.
            max_attempts_for_claim = (
                1
                if (not nli_gate.mock_mode and len(kept_claims) >= 2)
                else NLI_MAX_ATTEMPTS
            )

            for attempt in range(1, max_attempts_for_claim + 1):
                verdict = nli_gate.verify(
                    claim_id=claim["claim_id"],
                    claim_text=claim_text,
                    citations=citations,
                    chunk_texts=chunk_texts,
                    attempt=attempt,
                    context_only_chunk_ids=context_only_chunk_ids,
                )
                all_verdicts.append(verdict.model_dump(mode="json"))
                last_verdict = verdict

                if verdict.passed:
                    updated_claim = dict(claim)
                    updated_claim["claim_text"] = claim_text
                    kept_claims.append(updated_claim)
                    passed_claim = True
                    break

                if attempt < max_attempts_for_claim and regenerate_claim_fn is not None:
                    claim_text = regenerate_claim_fn(claim, verdict, chunk_texts)

            if not passed_claim and last_verdict is not None:
                reason = (
                    "context_only_event_citation"
                    if is_context_only_violation(citations, context_only_chunk_ids)
                    else "nli_threshold_exhausted"
                )
                rejected_logs.append(
                    {
                        "facet_id": facet["facet_id"],
                        "claim_id": claim["claim_id"],
                        "claim_text": claim_text,
                        "citations": citations,
                        "reason": reason,
                        "final_verdict": last_verdict.model_dump(mode="json"),
                    }
                )

        if len(kept_claims) >= 2:
            facet_copy = dict(facet)
            facet_copy["claims"] = kept_claims
            kept_facets.append(facet_copy)
        else:
            coverage_gaps.append(
                f"Dropped {facet['facet_id']} ({facet['stakeholder']}): "
                f"only {len(kept_claims)} claim(s) passed NLI verification (minimum 2)."
            )

    payload["facets"] = kept_facets
    payload["coverage_gaps"] = coverage_gaps

    if not kept_facets:
        raise ValueError(
            f"nli_gate_zero_facets: 0/{len(raw_facet_payload.get('facets', []))} facets retained >=2 NLI-entailed claims "
            f"({len(rejected_logs)} claim(s) failed DeBERTa-v3 NLI)."
        )

    breakdown = FacetBreakdown.model_validate(payload)
    validate_facet_citations(breakdown, allowed_chunk_ids)
    return breakdown, rejected_logs, all_verdicts


def _regenerate_claim_with_router(
    claim: dict[str, Any],
    failed_verdict: NLIVerdict,
    chunk_texts: Mapping[str, str],
) -> str:
    """Regenerate a single failing claim using the failed NLIVerdict as feedback."""
    from lib.model_router import get_router

    premise = " ".join(
        f"[{cid}] {chunk_texts[cid]}" for cid in claim["citations"] if cid in chunk_texts
    )
    prompt = (
        "Rewrite this single claim in crisp, formal newsroom prose (Reuters / "
        "Financial Times style) so it is directly and literally entailed by the "
        "cited excerpt below without adding any new facts, numbers, or causal "
        "leaps. Closely paraphrase the explicit statement in the excerpt. Never "
        "include bracketed chunk IDs or mention 'chunks' or 'NLI'. Return only "
        "the single rewritten sentence.\n\n"
        f"Previous claim: {claim['claim_text']}\n"
        f"Failed NLI verdict: entailment={failed_verdict.entailment:.3f}, "
        f"contradiction={failed_verdict.contradiction:.3f} "
        f"(attempt {failed_verdict.attempt}/{NLI_MAX_ATTEMPTS})\n"
        f"Cited excerpt:\n{premise}"
    )
    rewritten = get_router().generate(prompt, temperature=0.0).strip()
    rewritten = rewritten.splitlines()[0].strip().strip("\"'")
    return rewritten or str(claim["claim_text"])


def format_concise_drop_reason(exc: BaseException) -> tuple[str, str]:
    """Classify an exception into (reason_code, concise_single_line_detail)."""
    msg = re.sub(r"\s+", " ", str(exc)).strip()
    if msg.startswith("nli_gate_zero_facets:"):
        return "nli_gate_zero_facets", msg.split(":", 1)[1].strip()[:140]
    if "429" in msg or "RESOURCE_EXHAUSTED" in msg:
        return "gemini_rate_limit_429", "Gemini 429 rate-limit quota exhausted after backoff retries."
    if "503" in msg or "UNAVAILABLE" in msg:
        return "gemini_overloaded_503", "Gemini 503 high-demand overload persisted after backoff retries."
    if "ValidationError" in type(exc).__name__ or "validation error" in msg.lower():
        first_line = msg.split(" [type=", 1)[0]
        return "schema_validation", first_line[:140]
    return type(exc).__name__, msg[:140]


def select_stage3_publish_queue(
    all_publish_results: list[dict[str, Any]],
    clusters_by_id: Mapping[str, dict[str, Any]],
    *,
    max_stories: int = MAX_LIVE_STORIES_PER_RUN,
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """Deduplicate overlapping breaking-news sub-clusters, allocate domain-balanced slots, and log every drop."""
    dropped: list[dict[str, str]] = []
    unique_candidates: list[tuple[str, dict[str, Any]]] = []
    seen_topics: list[tuple[str, set[str]]] = []

    sorted_candidates = sorted(
        all_publish_results,
        key=lambda r: int(r.get("significance_score", 0)),
        reverse=True,
    )

    for cand_res in sorted_candidates:
        cid = str(cand_res["cluster_id"])
        cand_cluster = clusters_by_id.get(cid, {})
        cand_text = " ".join(cand_cluster.get("headline_candidates", [])[:3])
        cand_tokens = {
            w
            for w in re.findall(r"[a-z0-9]{4,}", cand_text.lower())
            if w
            not in {
                "after",
                "amid",
                "says",
                "said",
                "over",
                "with",
                "from",
                "that",
                "this",
                "news",
                "report",
                "reports",
            }
        }
        matched_parent: str | None = None
        for parent_id, prev_tokens in seen_topics:
            if (
                cand_tokens
                and prev_tokens
                and len(cand_tokens & prev_tokens)
                / max(1, min(len(cand_tokens), len(prev_tokens)))
                >= 0.48
            ):
                matched_parent = parent_id
                break

        if matched_parent is not None:
            dropped.append(
                {
                    "cluster_id": cid,
                    "reason": "duplicate_topic",
                    "detail": f"Overlaps higher-ranked publish cluster {matched_parent}.",
                }
            )
            continue

        if cand_tokens:
            seen_topics.append((cid, cand_tokens))

        lane = str(
            cand_cluster.get("lane")
            or classify_cluster_lane(
                cand_cluster.get("items", []),
                cand_cluster.get("headline_candidates"),
                cand_res.get("primary_domains"),
            )
        )
        unique_candidates.append((lane, cand_res))

    selected = select_domain_balanced_entries(
        unique_candidates,
        quotas=STAGE3_LANE_QUOTAS,
        max_total=max_stories,
    )
    selected_ids = {str(r["cluster_id"]) for r in selected}

    for lane, cand_res in unique_candidates:
        cid = str(cand_res["cluster_id"])
        if cid not in selected_ids:
            dropped.append(
                {
                    "cluster_id": cid,
                    "reason": "per_run_cap",
                    "detail": f"Exceeded max_stories={max_stories} after domain-balanced slot allocation (lane={lane}).",
                }
            )

    return selected, dropped


def run_stage3(
    *,
    stage1_path: Path = STAGE1_SCORES_PATH,
    clusters_path: Path = CLUSTERS_PATH,
    output_path: Path = OUTPUT_PATH,
    dry_run: bool = False,
    mock_nli: bool = False,
    max_stories: int = MAX_LIVE_STORIES_PER_RUN,
) -> dict[str, Any]:
    start = time.perf_counter()
    (briefing_sys, briefing_user), (facet_sys, facet_user) = load_stage3_prompts()

    stage1_data = json.loads(stage1_path.read_text(encoding="utf-8"))
    clusters_data = (
        json.loads(clusters_path.read_text(encoding="utf-8"))
        if clusters_path.exists()
        else {"candidate_clusters": []}
    )
    clusters_by_id = {
        c["cluster_id"]: c for c in clusters_data.get("candidate_clusters", [])
    }

    all_publish_results = [
        r
        for r in stage1_data.get("results", [])
        if r.get("coherent")
        and r.get("significance_score", 0) >= 7
        and r.get("decision") == "publish"
    ]
    skipped_stories: list[dict[str, str]] = []
    if not dry_run:
        publish_results, pre_dropped = select_stage3_publish_queue(
            all_publish_results,
            clusters_by_id,
            max_stories=max_stories,
        )
        skipped_stories.extend(pre_dropped)
    else:
        publish_results = sorted(
            all_publish_results,
            key=lambda r: int(r.get("significance_score", 0)),
            reverse=True,
        )

    nli_gate = NLIGate(mock_mode=(mock_nli or dry_run))
    stories_output: list[dict[str, Any]] = []
    all_rejected: list[dict[str, Any]] = []

    for res in publish_results:
        cluster_id = res["cluster_id"]
        cluster = clusters_by_id.get(cluster_id, {"cluster_id": cluster_id, "items": []})
        story_start = time.perf_counter()

        try:
            # Stage 2 bias calibration
            article_refs = cluster_to_article_refs(cluster)
            assessment = assess_cluster(article_refs)
            rebalance: RebalanceResult | None = None
            if assessment.needs_rebalancing:
                rebalance = rebalance_cluster(
                    article_refs,
                    query_terms=cluster.get("headline_candidates", [cluster_id]),
                    issue_terms=cluster.get("domains", ["news"]),
                    regions=cluster.get("regions", ["SG"]),
                    event_time=datetime.now(timezone.utc),
                    search_fn=_empty_search,
                    background_fn=_empty_search,
                )
                assessment = rebalance.after

            json_compliant = True
            if dry_run:
                briefing_raw, facet_raw, chunks = _load_seed_dry_run_story()
                regen_fn: RegenerateClaimFn | None = None
            else:
                from lib.model_router import get_router

                router = get_router()
                chunks = build_chunks_from_cluster(cluster)
                allowed_list = [c["chunk_id"] for c in chunks]
                b_prompt = (
                    briefing_user.replace("{{cluster_json}}", json.dumps(cluster, indent=2))
                    .replace("{{chunks_json}}", json.dumps(chunks, indent=2))
                )
                briefing_text = router.generate(
                    b_prompt,
                    system_instruction=briefing_sys,
                    temperature=0.1,
                    response_mime_type="application/json",
                )
                briefing_raw = normalize_live_briefing_payload(
                    json.loads(_strip_json_fences(briefing_text)),
                    cluster,
                    allowed_list,
                )

                f_prompt = (
                    facet_user.replace("{{story_json}}", json.dumps(briefing_raw, indent=2))
                    .replace("{{chunks_json}}", json.dumps(chunks, indent=2))
                )
                facet_text = router.generate(
                    f_prompt,
                    system_instruction=facet_sys,
                    temperature=0.1,
                    response_mime_type="application/json",
                )
                facet_raw = normalize_live_facet_payload(
                    json.loads(_strip_json_fences(facet_text)),
                    briefing_raw["story_id"],
                    cluster,
                    allowed_list,
                )
                regen_fn = _regenerate_claim_with_router

            chunk_texts = {c["chunk_id"]: c["text"] for c in chunks}
            chunk_urls = {
                c["chunk_id"]: {
                    "outlet": c.get("outlet", ""),
                    "url": c.get("source_url", ""),
                    "source_url": c.get("source_url", ""),
                }
                for c in chunks
                if str(c.get("source_url") or "").startswith(("http://", "https://"))
            }
            allowed_chunk_ids = set(chunk_texts.keys())
            context_only_ids = {c["chunk_id"] for c in chunks if c.get("context_only")}

            briefing = Briefing.model_validate(briefing_raw)
            validate_briefing_citations(briefing, allowed_chunk_ids)

            facet_breakdown, rejected_claims, verdicts = verify_and_filter_facets(
                facet_raw,
                chunk_texts=chunk_texts,
                allowed_chunk_ids=allowed_chunk_ids,
                nli_gate=nli_gate,
                context_only_chunk_ids=context_only_ids,
                regenerate_claim_fn=regen_fn,
            )
            all_rejected.extend(rejected_claims)

            latency_ms = round((time.perf_counter() - story_start) * 1000, 2)
            cluster_sources = extract_cluster_sources(cluster)
            stories_output.append(
                {
                    "cluster_id": cluster_id,
                    "story_id": briefing.story_id,
                    "significance_score": res.get("significance_score"),
                    "briefing": briefing.model_dump(mode="json"),
                    "sources": cluster_sources,
                    "chunk_urls": chunk_urls,
                    "facet_breakdown": facet_breakdown.model_dump(mode="json"),
                    "bias_metrics": {
                        "balance_status": assessment.balance_status,
                        "mean_bias_prior": assessment.mean_bias,
                        "stance_entropy_bits": round(assessment.entropy_bits, 4),
                        "stance_entropy_normalized": round(assessment.entropy_normalized, 4),
                        "bin_counts": dict(assessment.bin_counts),
                        "polarized": assessment.polarized,
                        "low_diversity": assessment.low_diversity,
                        "disclaimer": rebalance.disclaimer if rebalance else None,
                        "devils_advocate_brief": (
                            rebalance.devils_advocate_brief if rebalance else None
                        ),
                    },
                    "nli_verdicts": verdicts,
                    "rejected_nli_claims": rejected_claims,
                    "telemetry": {
                        "latency_ms": latency_ms,
                        "json_compliant": json_compliant,
                        "mock_nli": nli_gate.mock_mode,
                        "dry_run": dry_run,
                    },
                }
            )
            logger.info(
                "Verified story %s (%d facets, %d sources): %s",
                briefing.story_id,
                len(facet_breakdown.facets),
                len(cluster_sources),
                briefing.headline,
            )
        except Exception as exc:
            reason_code, concise_detail = format_concise_drop_reason(exc)
            logger.warning(
                "Dropped Stage 3 cluster %s (%s): %s",
                cluster_id,
                reason_code,
                concise_detail,
            )
            skipped_stories.append(
                {
                    "cluster_id": cluster_id,
                    "reason": reason_code,
                    "detail": concise_detail,
                    "error": f"{reason_code}: {concise_detail}",
                }
            )

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dry_run": dry_run,
        "mock_nli": nli_gate.mock_mode,
        "total_latency_ms": round((time.perf_counter() - start) * 1000, 2),
        "publish_ready_input_count": len(all_publish_results),
        "story_count": len(stories_output),
        "skipped_story_count": len(skipped_stories),
        "rejected_claim_count": len(all_rejected),
        "stories": stories_output,
        "skipped_stories": skipped_stories,
        "rejected_nli_claims": all_rejected,
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    parser = argparse.ArgumentParser(description="SPLTNEWS Stage 3 Briefing & Facet Generator")
    parser.add_argument("--stage1", type=Path, default=STAGE1_SCORES_PATH)
    parser.add_argument("--clusters", type=Path, default=CLUSTERS_PATH)
    parser.add_argument("--output", type=Path, default=OUTPUT_PATH)
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate end-to-end offline without calling Gemini or downloading NLI weights",
    )
    parser.add_argument(
        "--mock-nli",
        action="store_true",
        help="Use deterministic mock NLI scorer instead of downloading DeBERTa-v3",
    )
    parser.add_argument(
        "--max-stories",
        type=int,
        default=MAX_LIVE_STORIES_PER_RUN,
        help="Max domain-balanced stories to synthesize per run (default: 8)",
    )
    args = parser.parse_args()

    result = run_stage3(
        stage1_path=args.stage1,
        clusters_path=args.clusters,
        output_path=args.output,
        dry_run=args.dry_run,
        mock_nli=args.mock_nli,
        max_stories=args.max_stories,
    )
    for st in result.get("stories", []):
        b = st["briefing"]
        f_count = len(st["facet_breakdown"].get("facets", []))
        s_count = len(st.get("sources", []))
        print(
            f"  [verified] {b['story_id']} ({b['word_count_total']}w, {f_count} facets, {s_count} source URLs): {b['headline']}"
        )
    for sk in result.get("skipped_stories", []):
        reason = sk.get("reason", "dropped")
        detail = sk.get("detail") or sk.get("error", "")
        print(f"  [dropped] {sk['cluster_id']} (reason={reason}): {detail[:130]}")
    print(
        f"Stage 3 summary: {result['story_count']}/{result['publish_ready_input_count']} publish-ready cluster(s) verified, "
        f"{result['skipped_story_count']} dropped (dry_run={result['dry_run']}, rejected_claims={result['rejected_claim_count']}) "
        f"-> {args.output}"
    )


if __name__ == "__main__":
    main()
