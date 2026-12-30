"""Supabase persistence writer for SPLTNEWS (Project Prism).

Upserts verified Stage 3 briefings (`articles`), per-stakeholder Facets (`facets`),
passive Day-1 evaluation metrics (`eval_logs`), and rejected NLI claims
(`dpo_pairs`) into Supabase PostgreSQL.

Supports both Supabase's modern `sb_secret_*` keys and legacy JWT
`service_role` keys, auto-loads root `.env` when present locally (without
overriding existing shell/CI environment variables), and supports `--dry-run`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
from pathlib import Path
from typing import Any
from urllib import error as urlerror
from urllib import parse as urlparse
from urllib import request as urlrequest

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_STAGE3_PATH = REPO_ROOT / "data" / "stage3_output.json"
DOTENV_PATH = REPO_ROOT / ".env"


def load_local_dotenv(dotenv_path: Path = DOTENV_PATH) -> None:
    """Populate os.environ from a local .env file without overriding existing vars."""
    if not dotenv_path.exists():
        return
    for raw_line in dotenv_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", maxsplit=1)
        key = key.strip()
        value = value.strip().strip("'").strip('"')
        if key and key not in os.environ and value:
            os.environ[key] = value


def normalize_supabase_url(raw: str | None) -> str:
    """Normalize SUPABASE_URL, healing accidental Markdown links, brackets, quotes, or /rest/v1 suffixes."""
    if not raw:
        return ""
    cleaned = raw.strip()
    cleaned = re.sub(
        r"^(?:NEXT_PUBLIC_)?SUPABASE_URL\s*=\s*",
        "",
        cleaned,
        flags=re.IGNORECASE,
    ).strip()

    md_match = re.search(r"\[[^\]]*\]\((https?://[^)\s]+)\)", cleaned, flags=re.IGNORECASE)
    if md_match:
        cleaned = md_match.group(1).strip()
    else:
        embedded = re.search(r"https?://[^\s\]<>()\"'`]+", cleaned, flags=re.IGNORECASE)
        if embedded:
            cleaned = embedded.group(0).strip()

    cleaned = cleaned.strip("[]<>()'\"` \t\r\n").rstrip("/")
    if not cleaned:
        return ""

    if not re.match(r"^https?://", cleaned, flags=re.IGNORECASE):
        if re.match(r"^[a-z0-9]{20}$", cleaned, flags=re.IGNORECASE):
            cleaned = f"https://{cleaned.lower()}.supabase.co"
        else:
            cleaned = f"https://{cleaned}"

    cleaned = re.sub(
        r"/(?:rest|auth|storage|functions|graphql)/v1(?:/.*)?$",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )
    return cleaned.rstrip("/")


def normalize_supabase_key(raw: str | None) -> str:
    """Normalize SUPABASE_SERVICE_KEY, stripping accidental quotes, backticks, or KEY= prefixes."""
    if not raw:
        return ""
    cleaned = raw.strip()
    cleaned = re.sub(
        r"^(?:NEXT_PUBLIC_)?SUPABASE_(?:SERVICE_ROLE_|SERVICE_|ANON_|PUBLISHABLE_)?KEY\s*=\s*",
        "",
        cleaned,
        flags=re.IGNORECASE,
    ).strip()
    md_match = re.search(r"\[([^\]]+)\]\([^)]*\)", cleaned)
    if md_match and not md_match.group(1).startswith("http"):
        cleaned = md_match.group(1)
    return cleaned.strip("[]<>()'\"` \t\r\n")


def build_supabase_headers(
    api_key: str,
    *,
    prefer: str | None = None,
) -> dict[str, str]:
    """Build PostgREST headers supporting both `sb_*` opaque keys and legacy JWTs."""
    headers: dict[str, str] = {
        "apikey": api_key,
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    # Legacy JWT keys contain 3 dot-separated segments; opaque `sb_*` keys rely on
    # Supabase's API gateway exchanging `apikey` into a role JWT.
    if api_key.count(".") == 2 and not api_key.startswith("sb_"):
        headers["Authorization"] = f"Bearer {api_key}"
    if prefer:
        headers["Prefer"] = prefer
    return headers


def _postgrest_request(
    base_url: str,
    api_key: str,
    method: str,
    path_and_query: str,
    payload: Any | None = None,
    *,
    prefer: str | None = None,
) -> Any:
    url = f"{base_url.rstrip('/')}/rest/v1/{path_and_query.lstrip('/')}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = build_supabase_headers(api_key, prefer=prefer)
    req = urlrequest.Request(url, data=data, headers=headers, method=method)
    try:
        with urlrequest.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8").strip()
            return json.loads(raw) if raw else []
    except urlerror.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(
            f"Supabase PostgREST {method} /{path_and_query} failed "
            f"(HTTP {exc.code}): {detail}"
        ) from exc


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

    for story in stage3_payload.get("stories", []):
        story_id = str(story["story_id"])
        briefing = story["briefing"]
        breakdown = story["facet_breakdown"]
        bias = story.get("bias_metrics", {})
        telemetry = story.get("telemetry", {})
        rejected_claims = story.get("rejected_nli_claims", [])

        tags = sorted(
            {
                *(str(r).lower() for r in briefing.get("regions", [])),
                *(str(d).lower() for d in briefing.get("domains", [])),
                str(bias.get("balance_status", "balanced")),
            }
        )

        sig_raw = story.get("significance_score")
        sig_score = int(round(float(sig_raw))) if sig_raw is not None else None

        citations_payload = dict(briefing.get("citations", {}))
        story_sources = story.get("sources") or briefing.get("sources") or []
        chunk_urls_map: dict[str, dict[str, str]] = {}
        raw_chunk_urls = story.get("chunk_urls")
        if isinstance(raw_chunk_urls, dict):
            for cid, entry in raw_chunk_urls.items():
                if isinstance(entry, dict):
                    u = str(entry.get("source_url") or entry.get("url") or "").strip()
                    if u.startswith(("http://", "https://")):
                        chunk_urls_map[str(cid)] = {
                            "outlet": str(entry.get("outlet") or "").strip(),
                            "url": u,
                            "source_url": u,
                        }

        if isinstance(story_sources, list) and story_sources:
            citations_payload["sources"] = story_sources
            source_urls: dict[str, str] = {}
            for src in story_sources:
                if isinstance(src, dict):
                    outlet_name = str(src.get("outlet") or "").strip()
                    src_url = str(
                        src.get("source_url") or src.get("url") or src.get("canonical_url") or ""
                    ).strip()
                    if (
                        outlet_name
                        and src_url.startswith(("http://", "https://"))
                        and outlet_name not in source_urls
                    ):
                        source_urls[outlet_name] = src_url
                    for cid in src.get("chunk_ids") or []:
                        if src_url.startswith(("http://", "https://")) and str(cid) not in chunk_urls_map:
                            chunk_urls_map[str(cid)] = {
                                "outlet": outlet_name,
                                "url": src_url,
                                "source_url": src_url,
                            }
            if source_urls:
                citations_payload["source_urls"] = source_urls
        if chunk_urls_map:
            citations_payload["chunk_urls"] = chunk_urls_map

        articles.append(
            {
                "story_id": story_id,
                "headline": briefing["headline"],
                "dek": briefing.get("dek"),
                "domains": briefing.get("domains", []),
                "regions": briefing.get("regions", []),
                "tags": tags,
                "body": briefing["body"],
                "include_gen_z_implications": bool(
                    briefing.get("include_gen_z_implications", False)
                ),
                "gen_z_implications": briefing.get("gen_z_implications"),
                "gen_z_mechanism": briefing.get("gen_z_mechanism"),
                "word_count_total": int(briefing.get("word_count_total", 0)),
                "citations": citations_payload,
                "uncertainties": briefing.get("uncertainties", []),
                "source_outlets": briefing.get("source_outlets", []),
                "significance_score": sig_score,
                "mean_bias_prior": float(bias["mean_bias_prior"])
                if bias.get("mean_bias_prior") is not None
                else None,
                "stance_entropy_bits": float(bias["stance_entropy_bits"])
                if bias.get("stance_entropy_bits") is not None
                else None,
                "stance_entropy_normalized": float(bias["stance_entropy_normalized"])
                if bias.get("stance_entropy_normalized") is not None
                else None,
                "balance_status": bias.get("balance_status"),
            }
        )

        points_of_agreement = breakdown.get("points_of_agreement", [])
        points_of_disagreement = breakdown.get("points_of_disagreement", [])
        coverage_gaps = breakdown.get("coverage_gaps", [])

        for facet in breakdown.get("facets", []):
            enriched_claims: list[dict[str, Any]] = []
            for claim in facet.get("claims", []):
                claim_copy = dict(claim)
                c_urls = [
                    chunk_urls_map[cid]["source_url"]
                    for cid in (claim_copy.get("citations") or [])
                    if cid in chunk_urls_map
                ]
                unique_c_urls = list(dict.fromkeys(c_urls))
                if unique_c_urls:
                    claim_copy["source_url"] = unique_c_urls[0]
                    claim_copy["source_urls"] = unique_c_urls
                enriched_claims.append(claim_copy)

            raw_cp = facet.get("strongest_counterpoint")
            enriched_cp: dict[str, Any] | None = None
            if isinstance(raw_cp, dict):
                enriched_cp = dict(raw_cp)
                cp_urls = [
                    chunk_urls_map[cid]["source_url"]
                    for cid in (enriched_cp.get("citations") or [])
                    if cid in chunk_urls_map
                ]
                unique_cp_urls = list(dict.fromkeys(cp_urls))
                if unique_cp_urls:
                    enriched_cp["source_url"] = unique_cp_urls[0]
                    enriched_cp["source_urls"] = unique_cp_urls

            facets.append(
                {
                    "story_id": story_id,
                    "facet_id": facet["facet_id"],
                    "stakeholder": facet["stakeholder"],
                    "interest": facet["interest"],
                    "stance_summary": facet["stance_summary"],
                    "claims": enriched_claims,
                    "strongest_counterpoint": enriched_cp,
                    "source_outlets": facet.get("source_outlets", []),
                    "points_of_agreement": points_of_agreement,
                    "points_of_disagreement": points_of_disagreement,
                    "coverage_gaps": coverage_gaps,
                }
            )

        latency_raw = telemetry.get("latency_ms")
        latency_int = int(round(float(latency_raw))) if latency_raw is not None else None

        eval_logs.append(
            {
                "story_id": story_id,
                "latency_ms": latency_int,
                "json_compliant": bool(telemetry.get("json_compliant", True)),
                "mean_bias_prior": float(bias["mean_bias_prior"])
                if bias.get("mean_bias_prior") is not None
                else None,
                "stance_entropy_bits": float(bias["stance_entropy_bits"])
                if bias.get("stance_entropy_bits") is not None
                else None,
                "stance_entropy_normalized": float(bias["stance_entropy_normalized"])
                if bias.get("stance_entropy_normalized") is not None
                else None,
                "balance_status": bias.get("balance_status"),
                "rejected_nli_claims": rejected_claims,
            }
        )

        for rej in rejected_claims:
            dpo_pairs.append(
                {
                    "story_id": story_id,
                    "source": "nli_gate",
                    "prompt": f"Verify claim {rej['claim_id']} against citations {rej['citations']}",
                    "chosen": None,
                    "rejected": rej["claim_text"],
                    "metadata": {
                        "facet_id": rej.get("facet_id"),
                        "claim_id": rej.get("claim_id"),
                        "citations": rej.get("citations"),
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
    if not dry_run:
        load_local_dotenv()

    records = build_upsert_records(stage3_payload)
    _assert_lean_payload(records)
    counts = {table: len(rows) for table, rows in records.items()}

    supabase_url = normalize_supabase_url(os.getenv("SUPABASE_URL"))
    supabase_key = normalize_supabase_key(
        os.getenv("SUPABASE_SERVICE_KEY") or os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    )

    if dry_run or not supabase_url or not supabase_key:
        mode = "dry_run" if dry_run else "skipped_missing_env"
        return {"mode": mode, "counts": counts}

    story_to_article_id: dict[str, str] = {}
    if records["articles"]:
        upserted_articles = _postgrest_request(
            supabase_url,
            supabase_key,
            "POST",
            "articles?on_conflict=story_id&select=id,story_id",
            records["articles"],
            prefer="resolution=merge-duplicates,return=representation",
        )
        for row in upserted_articles or []:
            if isinstance(row, dict) and "story_id" in row and "id" in row:
                story_to_article_id[str(row["story_id"])] = str(row["id"])

    if records["facets"]:
        facet_rows: list[dict[str, Any]] = []
        for f_row in records["facets"]:
            row_copy = dict(f_row)
            sid = str(row_copy["story_id"])
            if sid in story_to_article_id:
                row_copy["article_id"] = story_to_article_id[sid]
            facet_rows.append(row_copy)

        story_ids = sorted({str(r["story_id"]) for r in facet_rows})
        if story_ids:
            in_list = ",".join(f'"{urlparse.quote(sid, safe="")}"' for sid in story_ids)
            _postgrest_request(
                supabase_url,
                supabase_key,
                "DELETE",
                f"facets?story_id=in.({in_list})",
                prefer="return=minimal",
            )
        _postgrest_request(
            supabase_url,
            supabase_key,
            "POST",
            "facets",
            facet_rows,
            prefer="return=minimal",
        )

    if records["eval_logs"]:
        _postgrest_request(
            supabase_url,
            supabase_key,
            "POST",
            "eval_logs",
            records["eval_logs"],
            prefer="return=minimal",
        )

    if records["dpo_pairs"]:
        _postgrest_request(
            supabase_url,
            supabase_key,
            "POST",
            "dpo_pairs",
            records["dpo_pairs"],
            prefer="return=minimal",
        )

    has_real_articles = any(
        not str(r.get("story_id", "")).startswith(("mock_", "dryrun_"))
        for r in records["articles"]
    )
    mock_cleaned = False
    if has_real_articles:
        try:
            _postgrest_request(
                supabase_url,
                supabase_key,
                "DELETE",
                "facets?story_id=like.mock_*",
                prefer="return=minimal",
            )
            _postgrest_request(
                supabase_url,
                supabase_key,
                "DELETE",
                "articles?story_id=like.mock_*",
                prefer="return=minimal",
            )
            mock_cleaned = True
        except Exception:
            mock_cleaned = False

    vercel_hook = normalize_supabase_url(os.getenv("VERCEL_DEPLOY_HOOK_URL"))
    vercel_triggered = False
    if has_real_articles and vercel_hook.startswith("https://"):
        try:
            hook_req = urlrequest.Request(vercel_hook, data=b"", method="POST")
            with urlrequest.urlopen(hook_req, timeout=10):
                vercel_triggered = True
        except Exception:
            vercel_triggered = False

    return {
        "mode": "upserted",
        "counts": counts,
        "article_ids": list(story_to_article_id.values()),
        "story_ids": list(story_to_article_id.keys()),
        "headlines": [r["headline"] for r in records["articles"]],
        "mock_rows_cleaned": mock_cleaned,
        "vercel_hook_triggered": vercel_triggered,
    }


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
    if summary.get("headlines"):
        for idx, headline in enumerate(summary["headlines"], start=1):
            print(f"  [{idx}] {headline}")
    if summary.get("mock_rows_cleaned"):
        print("  Cleaned stale mock_* sample rows from public.articles and public.facets.")


if __name__ == "__main__":
    main()
