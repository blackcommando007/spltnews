"""Supabase persistence writer for SPLTNEWS (Project Prism).

Upserts verified Stage 3 briefings (`articles`), Facet breakdowns (`facets`),
passive Day-1 evaluation metrics (`eval_logs`), and rejected NLI claims
(`dpo_pairs`) into Supabase PostgreSQL (`supabase/migrations/001_init.sql`).

Supports ``--dry-run`` (and automatically falls back to dry-run payload
summary when ``SUPABASE_URL`` / ``SUPABASE_SERVICE_KEY`` are unset).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_STAGE3_PATH = REPO_ROOT / "data" / "stage3_output.json"

VALID_REGIONS = frozenset({"EU", "UK", "SG", "TW", "KR", "CN", "IN", "US"})
DOMAIN_MAP = {
    "geopolitics": "Geopolitics",
    "macroeconomics": "Macro",
    "macro": "Macro",
    "business": "Business",
    "markets": "Markets",
    "ai": "AI",
    "semiconductors/chips": "Chips",
    "chips": "Chips",
    "technology": "Tech",
    "tech": "Tech",
    "sports": "Sports",
    "football": "Sports",
    "cricket": "Sports",
    "tennis": "Sports",
    "basketball": "Sports",
    "f1": "Sports",
}


def _normalize_region(regions: list[str]) -> str:
    for r in regions:
        upper = r.upper()
        if upper in VALID_REGIONS:
            return upper
    return "SG"


def _normalize_domain(domains: list[str]) -> str:
    for d in domains:
        mapped = DOMAIN_MAP.get(d.strip().lower())
        if mapped:
            return mapped
    return "Tech"


def _story_url_hash(story_id: str) -> str:
    return hashlib.sha256(f"spltnews:{story_id}".encode("utf-8")).hexdigest()


def _assert_lean_payload(records: dict[str, list[dict[str, Any]]]) -> None:
    """Guard Supabase's 500 MB free-tier cap: reject raw HTML or base64 blobs."""
    serialized = json.dumps(records)
    lowered = serialized.lower()
    if "data:image/" in lowered or "<html" in lowered or "<!doctype" in lowered:
        raise ValueError(
            "Refusing to persist raw HTML or base64 image data into Supabase."
        )


def build_upsert_records(stage3_payload: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """Transform Stage 3 output JSON into lean Supabase table row dictionaries."""
    articles: list[dict[str, Any]] = []
    facets: list[dict[str, Any]] = []
    eval_logs: list[dict[str, Any]] = []
    dpo_pairs: list[dict[str, Any]] = []

    model_name = os.getenv("GEMINI_MODEL", "gemini-2.5-flash-lite")

    for story in stage3_payload.get("stories", []):
        story_id = story["story_id"]
        briefing = story["briefing"]
        breakdown = story["facet_breakdown"]
        bias = story.get("bias_metrics", {})
        telemetry = story.get("telemetry", {})
        rejected_claims = story.get("rejected_nli_claims", [])

        body = briefing["body"]
        summary_text = "\n\n".join(
            [body["what_happened"], body["why_it_matters"], body["what_happens_next"]]
        )
        tags = sorted(
            {
                *(r.lower() for r in briefing.get("regions", [])),
                *(d.lower() for d in briefing.get("domains", [])),
                str(bias.get("balance_status", "balanced")),
            }
        )

        articles.append(
            {
                "url_hash": _story_url_hash(story_id),
                "canonical_url": f"https://spltnews.local/facets/{story_id}",
                "title": briefing["headline"],
                "source_name": ", ".join(briefing.get("source_outlets", [])),
                "region": _normalize_region(briefing.get("regions", [])),
                "domain": _normalize_domain(briefing.get("domains", [])),
                "bias_prior": float(bias["mean_bias_prior"])
                if bias.get("mean_bias_prior") is not None
                else 0.0,
                "summary": summary_text,
                "genz_implications": briefing.get("gen_z_implications"),
                "word_count": int(briefing.get("word_count_total", 0)),
                "significance_score": story.get("significance_score"),
                "stance_entropy": bias.get("stance_entropy_bits"),
                "tags": tags,
                "citations": briefing.get("citations", {}),
            }
        )

        facets.append(
            {
                "_url_hash": _story_url_hash(story_id),
                "title": briefing["headline"],
                "body": json.dumps(breakdown),
                "stakeholders": breakdown.get("facets", []),
                "stance_entropy": bias.get("stance_entropy_bits"),
                "mean_bias": bias.get("mean_bias_prior"),
                "tags": tags,
            }
        )

        verdicts = story.get("nli_verdicts", [])
        avg_ent = (
            round(sum(v["entailment"] for v in verdicts) / len(verdicts), 4)
            if verdicts
            else None
        )
        avg_contra = (
            round(sum(v["contradiction"] for v in verdicts) / len(verdicts), 4)
            if verdicts
            else None
        )

        eval_logs.append(
            {
                "pipeline_stage": "stage3_synthesis",
                "model_name": model_name,
                "entailment_score": avg_ent,
                "contradiction_score": avg_contra,
                "stance_entropy": bias.get("stance_entropy_bits"),
                "passed": len(rejected_claims) == 0,
                "tags": tags,
                "metadata": {
                    "story_id": story_id,
                    "latency_ms": telemetry.get("latency_ms"),
                    "json_compliant": telemetry.get("json_compliant", True),
                    "mean_bias_prior": bias.get("mean_bias_prior"),
                    "stance_entropy_bits": bias.get("stance_entropy_bits"),
                    "stance_entropy_normalized": bias.get("stance_entropy_normalized"),
                    "balance_status": bias.get("balance_status"),
                    "rejected_nli_claims": rejected_claims,
                },
            }
        )

        for rej in rejected_claims:
            dpo_pairs.append(
                {
                    "prompt": f"Verify claim {rej['claim_id']} against citations {rej['citations']}",
                    "chosen": "",
                    "rejected": rej["claim_text"],
                    "rejected_score": rej["final_verdict"]["entailment"],
                    "source": "nli_gate",
                    "tags": tags,
                    "metadata": {
                        "story_id": story_id,
                        "reason": rej.get("reason"),
                        "final_verdict": rej.get("final_verdict"),
                    },
                }
            )

    return {
        "articles": articles,
        "facets": facets,
        "eval_logs": eval_logs,
        "dpo_pairs": dpo_pairs,
    }


def write_to_supabase(
    stage3_payload: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Upsert records into Supabase, or return summary when dry_run / credentials missing."""
    records = build_upsert_records(stage3_payload)
    _assert_lean_payload(records)
    counts = {table: len(rows) for table, rows in records.items()}

    supabase_url = os.getenv("SUPABASE_URL")
    supabase_key = os.getenv("SUPABASE_SERVICE_KEY") or os.getenv("SUPABASE_SERVICE_ROLE_KEY")

    if dry_run or not supabase_url or not supabase_key:
        mode = "dry_run" if dry_run else "skipped_missing_env"
        return {"mode": mode, "counts": counts}

    from supabase import create_client  # type: ignore[import-untyped]

    client = create_client(supabase_url, supabase_key)
    hash_to_article_id: dict[str, str] = {}
    if records["articles"]:
        art_resp = (
            client.table("articles")
            .upsert(records["articles"], on_conflict="url_hash")
            .execute()
        )
        for row in art_resp.data or []:
            if isinstance(row, dict) and "url_hash" in row and "id" in row:
                hash_to_article_id[str(row["url_hash"])] = str(row["id"])

    if records["facets"]:
        facet_rows = []
        for f_row in records["facets"]:
            clean_row = {k: v for k, v in f_row.items() if k != "_url_hash"}
            url_hash = str(f_row.get("_url_hash", ""))
            if url_hash in hash_to_article_id:
                clean_row["article_id"] = hash_to_article_id[url_hash]
            facet_rows.append(clean_row)
        client.table("facets").insert(facet_rows).execute()
    if records["eval_logs"]:
        client.table("eval_logs").insert(records["eval_logs"]).execute()
    if records["dpo_pairs"]:
        client.table("dpo_pairs").insert(records["dpo_pairs"]).execute()

    return {"mode": "upserted", "counts": counts}


def main() -> None:
    parser = argparse.ArgumentParser(description="SPLTNEWS Stage 3 Supabase Writer")
    parser.add_argument("--input", type=Path, default=DEFAULT_STAGE3_PATH)
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print upsert payload summary without calling Supabase",
    )
    args = parser.parse_args()

    payload = json.loads(args.input.read_text(encoding="utf-8"))
    summary = write_to_supabase(payload, dry_run=args.dry_run)
    print(f"DB writer ({summary['mode']}): {summary['counts']}")


if __name__ == "__main__":
    main()
