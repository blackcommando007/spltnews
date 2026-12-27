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
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from pipeline.bias_calibration import (  # noqa: E402
    ArticleRef,
    RebalanceResult,
    assess_cluster,
    rebalance_cluster,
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


def build_chunks_from_cluster(cluster: dict[str, Any]) -> list[dict[str, Any]]:
    chunks: list[dict[str, Any]] = []
    for item in cluster.get("items", []):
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
                    "text": text,
                    "context_only": bool(item.get("context_only", False)),
                }
            )
    return chunks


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
        if k not in {"is_mock", "published_at", "significance_score"}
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

            for attempt in range(1, NLI_MAX_ATTEMPTS + 1):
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

                if attempt < NLI_MAX_ATTEMPTS and regenerate_claim_fn is not None:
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
        "Rewrite this single claim so it is strictly entailed by the cited chunks "
        "below without adding any new facts, numbers, or interpretations. Return "
        "only the rewritten sentence.\n\n"
        f"Previous claim: {claim['claim_text']}\n"
        f"Failed NLI verdict: entailment={failed_verdict.entailment:.3f}, "
        f"contradiction={failed_verdict.contradiction:.3f} "
        f"(attempt {failed_verdict.attempt}/{NLI_MAX_ATTEMPTS})\n"
        f"Cited chunks:\n{premise}"
    )
    return get_router().generate(prompt, temperature=0.0).strip()


def run_stage3(
    *,
    stage1_path: Path = STAGE1_SCORES_PATH,
    clusters_path: Path = CLUSTERS_PATH,
    output_path: Path = OUTPUT_PATH,
    dry_run: bool = False,
    mock_nli: bool = False,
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

    publish_results = [
        r
        for r in stage1_data.get("results", [])
        if r.get("coherent") and r.get("significance_score", 0) >= 7 and r.get("decision") == "publish"
    ]

    nli_gate = NLIGate(mock_mode=(mock_nli or dry_run))
    stories_output: list[dict[str, Any]] = []
    all_rejected: list[dict[str, Any]] = []

    for res in publish_results:
        cluster_id = res["cluster_id"]
        cluster = clusters_by_id.get(cluster_id, {"cluster_id": cluster_id, "items": []})
        story_start = time.perf_counter()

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
            briefing_raw = json.loads(_strip_json_fences(briefing_text))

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
            facet_raw = json.loads(_strip_json_fences(facet_text))
            regen_fn = _regenerate_claim_with_router

        chunk_texts = {c["chunk_id"]: c["text"] for c in chunks}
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
        stories_output.append(
            {
                "cluster_id": cluster_id,
                "story_id": briefing.story_id,
                "significance_score": res.get("significance_score"),
                "briefing": briefing.model_dump(mode="json"),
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

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dry_run": dry_run,
        "mock_nli": nli_gate.mock_mode,
        "total_latency_ms": round((time.perf_counter() - start) * 1000, 2),
        "story_count": len(stories_output),
        "rejected_claim_count": len(all_rejected),
        "stories": stories_output,
        "rejected_nli_claims": all_rejected,
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload


def main() -> None:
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
    args = parser.parse_args()

    result = run_stage3(
        stage1_path=args.stage1,
        clusters_path=args.clusters,
        output_path=args.output,
        dry_run=args.dry_run,
        mock_nli=args.mock_nli,
    )
    print(
        f"Stage 3 generated {result['story_count']} story(ies) "
        f"(dry_run={result['dry_run']}, rejected_claims={result['rejected_claim_count']}) "
        f"-> {args.output}"
    )


if __name__ == "__main__":
    main()
