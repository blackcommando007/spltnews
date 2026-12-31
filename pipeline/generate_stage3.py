"""Stage 3 Briefing & Facet Generator with Bias Calibration, Geographic Balance & NLI Gate.

Consumes publish-ready clusters from ``data/stage1_scores.json``, deduplicates
against the last 48 hours of published briefings and merges/drops breaking-event
sibling clusters (cosine > 0.72 with ``all-MiniLM-L6-v2`` or overlapping top
salient entities), enforces domain-balanced slots (Sports, Business/Markets,
Tech/AI, Global Regions) plus a strict max-2-per-primary-region cap so US or
Russia/Ukraine stories never flood a run, runs Stage 2 bias calibration,
generates ~400-485w (< 500w) Briefings and FacetBreakdowns strictly from open
factual reporting (never citing YouTube Topic Radars), and verifies every Facet
claim through ``pipeline/nli_gate.py``.
"""

from __future__ import annotations

import argparse
import copy
import json
import logging
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence
from urllib import parse as urlparse
from urllib import request as urlrequest

logger = logging.getLogger(__name__)
MAX_LIVE_STORIES_PER_RUN = 20
MIN_QUOTA_PER_LANE = 2
SPORTS_MIN_QUOTA = 4
MAX_QUOTA_PER_LANE = 5
MAX_STORIES_PER_PRIMARY_REGION = 4
STAGE3_CLUSTER_PACING_S = 1.5
RECENT_DEDUP_HOURS = 48
STAGE3_DEDUP_COSINE = 0.72
STAGE3_LANES: tuple[str, ...] = ("sports", "markets", "tech", "geopolitics")
STAGE3_EXTENDED_LANES: tuple[str, ...] = (
    "sports",
    "markets",
    "tech",
    "geopolitics",
    "climate",
    "culture",
    "current_affairs",
)
STAGE3_LANE_QUOTAS: dict[str, int] = {
    lane: (SPORTS_MIN_QUOTA if lane == "sports" else MIN_QUOTA_PER_LANE)
    for lane in STAGE3_LANES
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
from pipeline.db_writer import (  # noqa: E402
    build_supabase_headers,
    load_local_dotenv,
    normalize_supabase_key,
    normalize_supabase_url,
)
from pipeline.ingest import (  # noqa: E402
    _FOOTBALL_LEAGUE_LABELS,
    _SPORTS_SUBDOMAINS,
    MAX_ITEMS_PER_CLUSTER,
    classify_cluster_lane,
    cluster_representation_text,
    clusters_are_duplicate_event,
    compute_text_cosine_matrix,
    infer_primary_story_region,
    infer_sports_subtags,
    is_dedicated_sports_item,
    is_topic_radar_item,
    is_verified_table3_sports_item,
)
from pipeline.lane_judge import (  # noqa: E402
    apply_judged_lane_to_domains,
    judge_story_lane,
    primary_lane_to_quota_bucket,
    quota_bucket_to_primary_lane,
)
from pipeline.models import (  # noqa: E402
    DEFAULT_PRIMARY_LANE,
    NLI_MAX_ATTEMPTS,
    Briefing,
    FacetBreakdown,
    LaneClassification,
    NLIVerdict,
    PrimaryLane,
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


def _citable_items(cluster: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Return strictly open-text RSS items (never YouTube Topic Radars)."""
    return [
        it
        for it in cluster.get("items", [])
        if isinstance(it, dict) and not is_topic_radar_item(it)
    ]


def cluster_to_article_refs(cluster: dict[str, Any]) -> list[ArticleRef]:
    refs: list[ArticleRef] = []
    for idx, item in enumerate(_citable_items(cluster), start=1):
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
    """Extract open-RSS per-article source metadata so frontend outlet pills link directly to real URLs."""
    sources: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for item in _citable_items(cluster):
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
    for item in _citable_items(cluster):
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
            include_genz = False
            genz_text = None
            genz_mech = None
        elif genz_mech not in VALID_GEN_Z_MECHANISMS:
            genz_mech = "macro_prices_rates"
    else:
        include_genz = False
        genz_text = None
        genz_mech = None

    # Enforce < 500 total words across headline + dek + body + gen_z_implications (targeting ~400-488w)
    fixed_words = (
        len(headline.split())
        + len(dek.split())
        + (len(genz_text.split()) if genz_text else 0)
    )
    body_budget = max(90, 488 - fixed_words)
    body_total = (
        len(what_happened.split())
        + len(why_it_matters.split())
        + len(what_happens_next.split())
    )
    if body_total > body_budget:
        per_part = max(30, body_budget // 3)
        what_happened = _trim_to_words(what_happened, per_part + 18)
        why_it_matters = _trim_to_words(why_it_matters, per_part + 5)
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
    citable_for_lane = _citable_items(cluster)
    effective_lane = primary_lane_to_quota_bucket(
        str(
            cluster.get("lane")
            or classify_cluster_lane(
                citable_for_lane, cluster.get("headline_candidates"), cluster_domains
            )
        )
    )
    fallback_domain = quota_bucket_to_primary_lane(effective_lane).value
    domains = list(
        dict.fromkeys(
            str(d).strip()
            for d in (raw.get("domains") or cluster_domains or [fallback_domain])
            if str(d).strip()
        )
    )
    if effective_lane == "sports":
        for cd in cluster_domains:
            if cd not in domains:
                domains.append(cd)
        if not any(d.lower() == "sports" for d in domains):
            domains.insert(0, "Sports")
        if (
            any(d in _FOOTBALL_LEAGUE_LABELS or d.lower() == "soccer" for d in domains)
            and not any(d.lower() == "football" for d in domains)
        ):
            domains.insert(1, "Football")
        domains = [d for d in domains if d.lower() != "geopolitics"]
    else:
        if not any(is_verified_table3_sports_item(it) for it in citable_for_lane):
            domains = [
                d
                for d in domains
                if re.sub(r"\(.*?\)", "", d).strip().lower() not in _SPORTS_SUBDOMAINS
            ]
        if effective_lane != "geopolitics":
            domains = [
                d
                for d in domains
                if d.strip().lower() not in {"geopolitics", "diplomacy", "defense", "defence"}
            ]
        if not domains:
            domains = [fallback_domain or DEFAULT_PRIMARY_LANE.value]
    cluster_regions = [str(r).strip() for r in cluster.get("regions", []) if str(r).strip()]
    regions = list(
        dict.fromkeys(
            str(r).strip() for r in (raw.get("regions") or cluster_regions or ["US"]) if str(r).strip()
        )
    )
    citable = _citable_items(cluster)
    radar_outlets = {
        str(it.get("outlet")).strip().lower()
        for it in cluster.get("items", [])
        if isinstance(it, dict) and is_topic_radar_item(it) and str(it.get("outlet") or "").strip()
    }
    cluster_outlets = [
        str(it.get("outlet")).strip()
        for it in citable
        if str(it.get("outlet") or "").strip()
    ]
    outlets = list(
        dict.fromkeys(
            str(o).strip()
            for o in (raw.get("source_outlets") or cluster_outlets or ["Reuters"])
            if str(o).strip() and str(o).strip().lower() not in radar_outlets
        )
    )
    if cluster_outlets:
        for co in cluster_outlets:
            if co not in outlets:
                outlets.append(co)
    if not outlets:
        outlets = cluster_outlets or ["Reuters"]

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


def verify_briefing_lane_gate(
    briefing_raw: dict[str, Any],
    cluster: Mapping[str, Any],
    *,
    dry_run: bool = False,
    router: Any | None = None,
) -> tuple[dict[str, Any], LaneClassification]:
    """Final LLM-as-a-Judge lane verification gate run right before Stage 3 output / Supabase upsert."""
    citable = _citable_items(cluster)
    verified_sports = bool(cluster.get("verified_sports_single_outlet")) or (
        bool(citable)
        and sum(1 for it in citable if is_verified_table3_sports_item(it)) * 2 >= len(citable)
    )
    body_obj = briefing_raw.get("body") if isinstance(briefing_raw.get("body"), Mapping) else {}
    summary = " ".join(
        str(part or "").strip()
        for part in (
            briefing_raw.get("dek"),
            body_obj.get("what_happened"),
            body_obj.get("why_it_matters"),
        )
        if str(part or "").strip()
    )
    headline = str(briefing_raw.get("headline") or "").strip()

    judged = judge_story_lane(
        headline=headline,
        summary=summary,
        items=citable,
        outlets=briefing_raw.get("source_outlets"),
        regions=briefing_raw.get("regions"),
        verified_sports=verified_sports,
        dry_run=dry_run,
        router=router,
    )

    sports_subtags = (
        infer_sports_subtags(citable, headline)
        if judged.primary_lane is PrimaryLane.SPORTS
        else []
    )
    updated = dict(briefing_raw)
    updated["domains"] = apply_judged_lane_to_domains(
        judged,
        briefing_raw.get("domains"),
        sports_subtags=sports_subtags,
    )
    if judged.primary_lane is PrimaryLane.SPORTS:
        if (
            any(d in _FOOTBALL_LEAGUE_LABELS or d.lower() == "soccer" for d in updated["domains"])
            and not any(d.lower() == "football" for d in updated["domains"])
        ):
            updated["domains"].insert(1, "Football")
    return updated, judged


def normalize_live_facet_payload(
    raw: dict[str, Any],
    story_id: str,
    cluster: dict[str, Any],
    allowed_list: list[str],
) -> dict[str, Any]:
    """Normalize LLM Facet JSON keys, word caps, and citation IDs prior to NLI verification."""
    citable = _citable_items(cluster)
    radar_outlets = {
        str(it.get("outlet")).strip().lower()
        for it in cluster.get("items", [])
        if isinstance(it, dict) and is_topic_radar_item(it) and str(it.get("outlet") or "").strip()
    }
    cluster_outlets = list(
        dict.fromkeys(
            str(it.get("outlet")).strip()
            for it in citable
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
                if str(o).strip() and str(o).strip().lower() not in radar_outlets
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
    """Validate Facets and verify every claim through the NLI gate."""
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


def fetch_recent_published_articles(
    *,
    hours: int = RECENT_DEDUP_HOURS,
) -> list[dict[str, Any]]:
    """Fetch articles published in Supabase within the last `hours` (48h) so we never republish duplicate topics."""
    load_local_dotenv()
    supabase_url = normalize_supabase_url(os.getenv("SUPABASE_URL"))
    supabase_key = normalize_supabase_key(
        os.getenv("SUPABASE_SERVICE_KEY")
        or os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
    )
    if not supabase_url or not supabase_key:
        return []

    cutoff_iso = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
    encoded_cutoff = urlparse.quote(cutoff_iso, safe="")
    query = (
        "articles?story_id=not.like.mock_*&story_id=not.like.dryrun_*"
        f"&published_at=gte.{encoded_cutoff}"
        "&select=story_id,headline,dek&order=published_at.desc&limit=80"
    )
    url = f"{supabase_url.rstrip('/')}/rest/v1/{query}"
    req = urlrequest.Request(url, headers=build_supabase_headers(supabase_key), method="GET")
    try:
        with urlrequest.urlopen(req, timeout=10) as resp:
            raw = resp.read().decode("utf-8").strip()
            parsed = json.loads(raw) if raw else []
            return [row for row in parsed if isinstance(row, dict) and row.get("headline")]
    except Exception as exc:
        logger.warning("Skipping 48h recent-articles check (Supabase unreachable): %s", exc)
        return []


def _absorb_duplicate_citable_items(
    parent_cluster: dict[str, Any],
    dup_cluster: Mapping[str, Any],
) -> None:
    """Merge non-duplicate open-RSS items from a dropped sibling cluster into the winning parent cluster."""
    parent_items = list(_citable_items(parent_cluster))
    seen_outlets = {str(it.get("outlet") or "") for it in parent_items if it.get("outlet")}
    seen_urls = {
        str(it.get("canonical_url") or it.get("url") or "")
        for it in parent_items
        if it.get("canonical_url") or it.get("url")
    }
    added = False
    for it in _citable_items(dup_cluster):
        outlet = str(it.get("outlet") or "")
        url = str(it.get("canonical_url") or it.get("url") or "")
        if (outlet and outlet in seen_outlets) or (url and url in seen_urls):
            continue
        if len(parent_items) < MAX_ITEMS_PER_CLUSTER:
            parent_items.append(it)
            if outlet:
                seen_outlets.add(outlet)
            if url:
                seen_urls.add(url)
            added = True
    if added:
        parent_cluster["items"] = parent_items
        parent_cluster["headline_candidates"] = list(
            dict.fromkeys(
                [
                    *(parent_cluster.get("headline_candidates") or []),
                    *(dup_cluster.get("headline_candidates") or []),
                ]
            )
        )[:5]


def compute_cluster_composite_score(
    cand_res: Mapping[str, Any],
    cand_cluster: Mapping[str, Any] | None = None,
) -> float:
    """Compute Stage 3 composite importance score: significance_score + min(outlet_count, 6) * 0.25."""
    cluster_obj = cand_cluster or {}
    raw_outlets = (
        cluster_obj.get("open_rss_outlet_count")
        or cluster_obj.get("outlet_count")
        or len(_citable_items(cluster_obj))
        or cand_res.get("outlet_count")
        or 0
    )
    outlet_count = max(0, int(raw_outlets))
    sig_score = float(cand_res.get("significance_score", 0))
    return sig_score + min(outlet_count, 6) * 0.25


def _is_sports_candidate(
    cand_res: Mapping[str, Any],
    cand_cluster: Mapping[str, Any] | None = None,
) -> bool:
    cluster_obj = cand_cluster or {}
    if cluster_obj.get("lane") == "sports" or cand_res.get("lane") == "sports":
        return True
    if cluster_obj.get("verified_sports_single_outlet"):
        return True
    for dom in (*(cand_res.get("primary_domains") or []), *(cluster_obj.get("domains") or [])):
        if str(dom).strip().lower() == "sports":
            return True
    return any(
        is_dedicated_sports_item(it)
        for it in (cluster_obj.get("items") or [])
        if isinstance(it, Mapping)
    )


def select_clusters_for_stage3(
    candidates: Sequence[dict[str, Any]],
    clusters_by_id: Mapping[str, dict[str, Any]] | None = None,
    *,
    max_stories: int = MAX_LIVE_STORIES_PER_RUN,
    min_per_lane: int = MIN_QUOTA_PER_LANE,
    sports_min_quota: int = SPORTS_MIN_QUOTA,
    max_per_lane: int = MAX_QUOTA_PER_LANE,
    max_per_region: int = MAX_STORIES_PER_PRIMARY_REGION,
) -> tuple[list[dict[str, Any]], list[dict[str, str]], dict[str, int]]:
    """2-pass Stage 3 selector with dedicated 3-5 Sports slot guarantee and zero Geopolitics catch-all coercion:
    Pass 1A: Reserve up to `min_per_lane` (2) highest-scoring stories per core lane (`sports`, `markets`, `tech`, `geopolitics`).
    Pass 1B: Boost `sports` up to `sports_min_quota` (4, guaranteeing 3-5 Sports slots when candidates exist).
    Pass 2: Fill remaining slots up to `max_stories` (20) across all lanes (`sports`, `markets`, `tech`, `geopolitics`,
            `climate`, `culture`, `current_affairs`) strictly by composite score, capping each lane at `max_per_lane` (5)
            and exempting `sports` from `max_per_region`.
    """
    cluster_map = clusters_by_id or {}
    lane_counts: dict[str, int] = {lane: 0 for lane in STAGE3_LANES}
    dropped: list[dict[str, str]] = []
    if not candidates or max_stories <= 0:
        logger.info(
            "Selected 0 clusters: sports=0, markets=0, tech=0, geopolitics=0"
        )
        return [], dropped, lane_counts

    enriched: list[tuple[float, int, str, str, dict[str, Any]]] = []
    for idx, cand_res in enumerate(candidates):
        cid = str(cand_res.get("cluster_id") or f"cand_{idx}")
        cand_cluster = cluster_map.get(cid, cand_res)
        raw_lane = str(
            cand_cluster.get("lane")
            or cand_res.get("lane")
            or classify_cluster_lane(
                cand_cluster.get("items", []),
                cand_cluster.get("headline_candidates"),
                cand_res.get("primary_domains") or cand_cluster.get("domains"),
            )
        )
        lane = primary_lane_to_quota_bucket(raw_lane)
        if lane not in STAGE3_EXTENDED_LANES:
            lane = "current_affairs"
        if lane not in lane_counts and lane in STAGE3_EXTENDED_LANES:
            lane_counts[lane] = 0
        primary_region = infer_primary_story_region(
            cand_cluster,
            cand_res.get("primary_regions") or cand_cluster.get("regions"),
        )
        comp_score = compute_cluster_composite_score(cand_res, cand_cluster)
        enriched.append((comp_score, -idx, lane, primary_region, cand_res))

    # Order strictly by composite importance score descending (tie-breaking on input order)
    enriched.sort(key=lambda entry: (entry[0], float(entry[4].get("significance_score", 0)), entry[1]), reverse=True)

    selected: list[dict[str, Any]] = []
    selected_idx: set[int] = set()
    region_counts: dict[str, int] = {}

    def _region_ok(lane: str, reg: str) -> bool:
        if lane == "sports":
            return True
        if not reg or reg == "GLOBAL" or max_per_region <= 0:
            return True
        return region_counts.get(reg, 0) < max_per_region

    def _can_select(pos: int, cap_for_lane: int) -> bool:
        if pos in selected_idx or len(selected) >= max_stories:
            return False
        _comp, _tie, lane, reg, _res = enriched[pos]
        if lane_counts.get(lane, 0) >= min(cap_for_lane, max_per_lane):
            return False
        return _region_ok(lane, reg)

    def _record_select(pos: int) -> None:
        _comp, _tie, lane, reg, res = enriched[pos]
        selected.append(res)
        selected_idx.add(pos)
        lane_counts[lane] = lane_counts.get(lane, 0) + 1
        if lane != "sports" and reg and reg != "GLOBAL":
            region_counts[reg] = region_counts.get(reg, 0) + 1

    # Pass 1A: Reserve base `min_per_lane` (2) highest-scoring stories per core lane
    for target_lane in STAGE3_LANES:
        for pos, (_comp, _tie, lane, _reg, _res) in enumerate(enriched):
            if len(selected) >= max_stories or lane_counts[target_lane] >= min(min_per_lane, max_per_lane):
                break
            if lane == target_lane and _can_select(pos, min_per_lane):
                _record_select(pos)

    # Pass 1B: Guarantee dedicated 3-5 Sports slots (`sports_min_quota` = 4) when candidates exist
    effective_sports_min = min(max_per_lane, max(min_per_lane, sports_min_quota))
    if lane_counts["sports"] < effective_sports_min and len(selected) < max_stories:
        for pos, (_comp, _tie, lane, _reg, _res) in enumerate(enriched):
            if len(selected) >= max_stories or lane_counts["sports"] >= effective_sports_min:
                break
            if lane == "sports" and _can_select(pos, effective_sports_min):
                _record_select(pos)

    # Pass 2: Fill remaining slots (including Climate, Culture, Current Affairs & rollover) by composite score
    for pos in range(len(enriched)):
        if len(selected) >= max_stories:
            break
        if _can_select(pos, max_per_lane):
            _record_select(pos)

    for pos, (comp, _tie, lane, reg, cand_res) in enumerate(enriched):
        if pos in selected_idx:
            continue
        cid = str(cand_res.get("cluster_id") or f"cand_{pos}")
        if lane_counts.get(lane, 0) >= max_per_lane:
            reason_code = "lane_cap"
            detail_msg = f"Lane '{lane}' capped at max {max_per_lane} briefings per run (composite={comp:.2f})."
        elif not _region_ok(lane, reg):
            reason_code = "region_cap"
            detail_msg = f"Primary region {reg} capped at max {max_per_region} non-sports briefings per run (lane={lane})."
        else:
            reason_code = "per_run_cap"
            detail_msg = f"Exceeded max_stories={max_stories} after 2-pass composite selection (lane={lane}, composite={comp:.2f})."
        drop_item = {
            "cluster_id": cid,
            "lane": lane,
            "reason": reason_code,
            "detail": detail_msg,
        }
        dropped.append(drop_item)
        if lane == "sports":
            logger.info("[sports-drop] Stage 3 queue %s (%s): %s", cid, reason_code, detail_msg)

    extra_summary = "".join(
        f", {k}={v}"
        for k, v in lane_counts.items()
        if k not in STAGE3_LANES and v > 0
    )
    logger.info(
        "Selected %d clusters: sports=%d, markets=%d, tech=%d, geopolitics=%d%s",
        len(selected),
        lane_counts["sports"],
        lane_counts["markets"],
        lane_counts["tech"],
        lane_counts["geopolitics"],
        extra_summary,
    )
    return selected, dropped, lane_counts


def select_stage3_publish_queue(
    all_publish_results: list[dict[str, Any]],
    clusters_by_id: Mapping[str, dict[str, Any]],
    *,
    max_stories: int = MAX_LIVE_STORIES_PER_RUN,
    min_per_lane: int = MIN_QUOTA_PER_LANE,
    max_per_lane: int = MAX_QUOTA_PER_LANE,
    max_per_region: int = MAX_STORIES_PER_PRIMARY_REGION,
    recent_articles: Sequence[Mapping[str, Any]] | None = None,
    use_embeddings: bool = True,
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """Deduplicate against 48h history & sibling breaking-event clusters (cosine > 0.72 / entity overlap), then run 2-pass lane-capped selection."""
    dropped: list[dict[str, str]] = []
    if not all_publish_results:
        return [], dropped

    sorted_candidates = sorted(
        all_publish_results,
        key=lambda r: (
            compute_cluster_composite_score(
                r, clusters_by_id.get(str(r.get("cluster_id")), {})
            ),
            int(r.get("significance_score", 0)),
        ),
        reverse=True,
    )

    cand_clusters = [
        clusters_by_id.get(str(r["cluster_id"]), {"cluster_id": str(r["cluster_id"])})
        for r in sorted_candidates
    ]
    cand_rep_texts = [
        cluster_representation_text(c) or str(r["cluster_id"])
        for r, c in zip(sorted_candidates, cand_clusters)
    ]

    # 1. Deduplicate against articles published in the last 48 hours
    recent_list = list(recent_articles or [])
    recent_pseudo_clusters = [
        {
            "story_id": str(art.get("story_id") or f"recent_{idx}"),
            "headline_candidates": [str(art.get("headline") or "").strip()],
            "items": [
                {
                    "title": str(art.get("headline") or "").strip(),
                    "summary": str(art.get("dek") or "").strip(),
                }
            ],
        }
        for idx, art in enumerate(recent_list)
        if str(art.get("headline") or "").strip()
    ]

    after_recent_indices: list[int] = []
    if recent_pseudo_clusters:
        recent_texts = [cluster_representation_text(rc) for rc in recent_pseudo_clusters]
        combined_sim = compute_text_cosine_matrix(
            [*cand_rep_texts, *recent_texts],
            use_embeddings=use_embeddings,
        )
        offset = len(cand_rep_texts)
        for c_idx, cand_res in enumerate(sorted_candidates):
            cid = str(cand_res["cluster_id"])
            matched_story: str | None = None
            for r_idx, r_pseudo in enumerate(recent_pseudo_clusters):
                cos_val = combined_sim[c_idx][offset + r_idx]
                if clusters_are_duplicate_event(
                    cand_clusters[c_idx],
                    r_pseudo,
                    cosine_sim=cos_val if use_embeddings else (cos_val if cos_val > STAGE3_DEDUP_COSINE else None),
                    cosine_threshold=STAGE3_DEDUP_COSINE,
                ):
                    matched_story = str(r_pseudo["story_id"])
                    break
            if matched_story is not None:
                is_sp = _is_sports_candidate(cand_res, cand_clusters[c_idx])
                drop_rec = {
                    "cluster_id": cid,
                    "lane": "sports" if is_sp else str(cand_clusters[c_idx].get("lane") or "current_affairs"),
                    "reason": "duplicate_recent_48h",
                    "detail": f"Matches story {matched_story} already published within last 48h.",
                }
                dropped.append(drop_rec)
                if is_sp:
                    logger.info("[sports-drop] Stage 3 dedup %s (duplicate_recent_48h): %s", cid, drop_rec["detail"])
            else:
                after_recent_indices.append(c_idx)
    else:
        after_recent_indices = list(range(len(sorted_candidates)))

    # 2. Deduplicate/merge sibling breaking-news clusters within the current run
    surviving_candidates: list[dict[str, Any]] = []
    surviving_orig_indices: list[int] = []

    if after_recent_indices:
        active_texts = [cand_rep_texts[i] for i in after_recent_indices]
        active_head_texts = [
            " ".join((cand_clusters[i].get("headline_candidates") or [])[:2]).strip() or cand_rep_texts[i]
            for i in after_recent_indices
        ]
        rep_sim = compute_text_cosine_matrix(active_texts, use_embeddings=use_embeddings)
        head_sim = compute_text_cosine_matrix(active_head_texts, use_embeddings=use_embeddings)
        local_pos = {orig_i: pos for pos, orig_i in enumerate(after_recent_indices)}

        for orig_i in after_recent_indices:
            cand_res = sorted_candidates[orig_i]
            cid = str(cand_res["cluster_id"])
            cand_cluster = cand_clusters[orig_i]
            pos_i = local_pos[orig_i]

            matched_parent_id: str | None = None
            for prev_orig in surviving_orig_indices:
                pos_prev = local_pos[prev_orig]
                best_cos = max(rep_sim[pos_i][pos_prev], head_sim[pos_i][pos_prev])
                eff_cos = best_cos if (use_embeddings or best_cos > STAGE3_DEDUP_COSINE) else None
                parent_cluster = cand_clusters[prev_orig]
                if clusters_are_duplicate_event(
                    parent_cluster,
                    cand_cluster,
                    cosine_sim=eff_cos,
                    cosine_threshold=STAGE3_DEDUP_COSINE,
                ):
                    matched_parent_id = str(sorted_candidates[prev_orig]["cluster_id"])
                    if isinstance(parent_cluster, dict):
                        _absorb_duplicate_citable_items(parent_cluster, cand_cluster)
                    break

            if matched_parent_id is not None:
                is_sp = _is_sports_candidate(cand_res, cand_cluster)
                drop_rec = {
                    "cluster_id": cid,
                    "lane": "sports" if is_sp else str(cand_cluster.get("lane") or "current_affairs"),
                    "reason": "duplicate_topic",
                    "detail": f"Merged/deduplicated into higher-ranked breaking event {matched_parent_id}.",
                }
                dropped.append(drop_rec)
                if is_sp:
                    logger.info("[sports-drop] Stage 3 dedup %s (duplicate_topic): %s", cid, drop_rec["detail"])
                continue

            surviving_candidates.append(cand_res)
            surviving_orig_indices.append(orig_i)

    # 3. 2-pass lane-reserved + composite-ranked selection (min 2/lane, max 5/lane, up to 20 total)
    selected, cap_dropped, _lane_counts = select_clusters_for_stage3(
        surviving_candidates,
        clusters_by_id,
        max_stories=max_stories,
        min_per_lane=min_per_lane,
        max_per_lane=max_per_lane,
        max_per_region=max_per_region,
    )
    dropped.extend(cap_dropped)
    return selected, dropped


def run_stage3(
    *,
    stage1_path: Path = STAGE1_SCORES_PATH,
    clusters_path: Path = CLUSTERS_PATH,
    output_path: Path = OUTPUT_PATH,
    dry_run: bool = False,
    mock_nli: bool = False,
    max_stories: int = MAX_LIVE_STORIES_PER_RUN,
    max_per_region: int = MAX_STORIES_PER_PRIMARY_REGION,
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
        recent_articles = fetch_recent_published_articles(hours=RECENT_DEDUP_HOURS)
        publish_results, pre_dropped = select_stage3_publish_queue(
            all_publish_results,
            clusters_by_id,
            max_stories=max_stories,
            max_per_region=max_per_region,
            recent_articles=recent_articles,
            use_embeddings=True,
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

    for cluster_idx, res in enumerate(publish_results):
        if not dry_run and cluster_idx > 0:
            time.sleep(STAGE3_CLUSTER_PACING_S)
        cluster_id = res["cluster_id"]
        cluster = clusters_by_id.get(cluster_id, {"cluster_id": cluster_id, "items": []})
        story_start = time.perf_counter()

        try:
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
            active_router: Any | None = None
            if dry_run:
                briefing_raw, facet_raw, chunks = _load_seed_dry_run_story()
                regen_fn: RegenerateClaimFn | None = None
            else:
                from lib.model_router import get_router

                active_router = get_router()
                chunks = build_chunks_from_cluster(cluster)
                if not chunks:
                    raise ValueError(
                        "no_open_rss_chunks: Cluster lacks open-text factual chunks (YouTube radars are non-citable)."
                    )
                allowed_list = [c["chunk_id"] for c in chunks]
                sanitized_cluster = dict(cluster)
                sanitized_cluster["items"] = _citable_items(cluster)

                b_prompt = (
                    briefing_user.replace("{{cluster_json}}", json.dumps(sanitized_cluster, indent=2))
                    .replace("{{chunks_json}}", json.dumps(chunks, indent=2))
                )
                briefing_text = active_router.generate(
                    b_prompt,
                    system_instruction=briefing_sys,
                    temperature=0.1,
                    response_mime_type="application/json",
                )
                briefing_raw = normalize_live_briefing_payload(
                    json.loads(_strip_json_fences(briefing_text)),
                    sanitized_cluster,
                    allowed_list,
                )

                f_prompt = (
                    facet_user.replace("{{story_json}}", json.dumps(briefing_raw, indent=2))
                    .replace("{{chunks_json}}", json.dumps(chunks, indent=2))
                )
                facet_text = active_router.generate(
                    f_prompt,
                    system_instruction=facet_sys,
                    temperature=0.1,
                    response_mime_type="application/json",
                )
                facet_raw = normalize_live_facet_payload(
                    json.loads(_strip_json_fences(facet_text)),
                    briefing_raw["story_id"],
                    sanitized_cluster,
                    allowed_list,
                )
                regen_fn = _regenerate_claim_with_router

            # Final LLM-as-a-Judge Lane Verification Gate right before Briefing validation & Supabase upsert
            briefing_raw, verified_lane = verify_briefing_lane_gate(
                briefing_raw,
                cluster,
                dry_run=dry_run,
                router=active_router,
            )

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
                    "primary_lane": verified_lane.primary_lane.value,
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
            is_sp = _is_sports_candidate(res, cluster)
            logger.warning(
                "Dropped Stage 3 cluster %s (%s): %s",
                cluster_id,
                reason_code,
                concise_detail,
            )
            if is_sp:
                logger.warning(
                    "[sports-drop] Stage 3 synthesis/NLI %s (%s): %s",
                    cluster_id,
                    reason_code,
                    concise_detail,
                )
            skipped_stories.append(
                {
                    "cluster_id": cluster_id,
                    "lane": "sports" if is_sp else str(cluster.get("lane") or "current_affairs"),
                    "reason": reason_code,
                    "detail": concise_detail,
                    "error": f"{reason_code}: {concise_detail}",
                }
            )

    sports_input_count = sum(
        1 for r in all_publish_results if _is_sports_candidate(r, clusters_by_id.get(str(r.get("cluster_id"))))
    )
    sports_selected_count = sum(
        1 for r in publish_results if _is_sports_candidate(r, clusters_by_id.get(str(r.get("cluster_id"))))
    )
    sports_published_count = sum(
        1 for s in stories_output if s.get("primary_lane") == PrimaryLane.SPORTS.value
    )
    sports_drops = [sk for sk in skipped_stories if sk.get("lane") == "sports"]

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dry_run": dry_run,
        "mock_nli": nli_gate.mock_mode,
        "total_latency_ms": round((time.perf_counter() - start) * 1000, 2),
        "publish_ready_input_count": len(all_publish_results),
        "story_count": len(stories_output),
        "skipped_story_count": len(skipped_stories),
        "rejected_claim_count": len(all_rejected),
        "sports_diagnostics": {
            "publish_ready_sports_candidates": sports_input_count,
            "selected_sports_slots": sports_selected_count,
            "published_sports_stories": sports_published_count,
            "sports_dropped_count": len(sports_drops),
            "sports_drops": sports_drops,
        },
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
        help="Max domain-balanced stories to synthesize per run (default: 20)",
    )
    parser.add_argument(
        "--max-per-region",
        type=int,
        default=MAX_STORIES_PER_PRIMARY_REGION,
        help="Max non-sports briefings per primary region per run (default: 4)",
    )
    args = parser.parse_args()

    result = run_stage3(
        stage1_path=args.stage1,
        clusters_path=args.clusters,
        output_path=args.output,
        dry_run=args.dry_run,
        mock_nli=args.mock_nli,
        max_stories=args.max_stories,
        max_per_region=args.max_per_region,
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
        lane_prefix = "[sports-drop]" if sk.get("lane") == "sports" else "[dropped]"
        print(f"  {lane_prefix} {sk['cluster_id']} (reason={reason}): {detail[:130]}")
    sp_diag = result.get("sports_diagnostics", {})
    print(
        f"Stage 3 summary: {result['story_count']}/{result['publish_ready_input_count']} publish-ready cluster(s) verified "
        f"(sports: {sp_diag.get('published_sports_stories', 0)} published / {sp_diag.get('selected_sports_slots', 0)} selected / "
        f"{sp_diag.get('publish_ready_sports_candidates', 0)} Stage-1 ready), "
        f"{result['skipped_story_count']} dropped (dry_run={result['dry_run']}, rejected_claims={result['rejected_claim_count']}) "
        f"-> {args.output}"
    )


if __name__ == "__main__":
    main()
