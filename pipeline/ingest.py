"""Stage 1 Ingestion Skeleton (dry-run only) for SPLTNEWS (Project Prism).

Reads `.agent/context/sources_rss.md`, skips every `TODO_VERIFY_*` URL
(`enabled=false`), fetches active Open RSS and paywalled-outlet YouTube RSS
feeds via `feedparser`, extracts clean text for Open RSS only via
`trafilatura`, deduplicates by SHA-256 canonical URL, drops `<250`-word stubs
on Open RSS articles, and writes candidate clusters to
`data/sample_clusters.json`.

Dry-run only: does NOT call Supabase or Gemini API.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

try:
    import feedparser  # type: ignore[import-untyped]
except ImportError:  # pragma: no cover
    feedparser = None

try:
    import trafilatura  # type: ignore[import-untyped]
except ImportError:  # pragma: no cover
    trafilatura = None

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCES_MD_PATH = REPO_ROOT / ".agent" / "context" / "sources_rss.md"
OUTPUT_PATH = REPO_ROOT / "data" / "sample_clusters.json"

MIN_WORD_COUNT = 250
USER_AGENT = "SPLTNEWS-Ingest/0.1 (NTU FYP; academic research; polite RSS reader)"
TRACKING_PARAMS = frozenset(
    {"utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"}
)


@dataclass
class SourceRecord:
    id: str
    outlet: str
    region: str
    feed_url: str
    feed_type: str  # "rss" | "youtube_rss"
    bias_prior: float
    domains: list[str]
    paywalled: bool
    enabled: bool


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    return slug


def canonicalize_url(raw_url: str) -> str:
    """Normalize a URL by removing fragments and common tracking query params."""
    parsed = urlparse(raw_url.strip())
    scheme = (parsed.scheme or "https").lower()
    netloc = parsed.netloc.lower()
    path = parsed.path.rstrip("/") or "/"
    filtered_query = [
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=False)
        if k.lower() not in TRACKING_PARAMS
    ]
    query = urlencode(sorted(filtered_query))
    return urlunparse((scheme, netloc, path, "", query, ""))


def url_sha256(canonical_url: str) -> str:
    return hashlib.sha256(canonical_url.encode("utf-8")).hexdigest()


def parse_domains(raw: str) -> list[str]:
    return [d.strip() for d in raw.split(",") if d.strip()]


def parse_sources_registry(md_path: Path = SOURCES_MD_PATH) -> list[SourceRecord]:
    """Parse Table 1 (Open RSS) and Table 2 (YouTube RSS) from sources_rss.md."""
    text = md_path.read_text(encoding="utf-8")
    sources: list[SourceRecord] = []
    section: str | None = None

    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("## Table 1"):
            section = "rss"
            continue
        if stripped.startswith("## Table 2"):
            section = "youtube_rss"
            continue
        if stripped.startswith("## ") and not stripped.startswith("## Table "):
            section = None
            continue

        if section is None or not stripped.startswith("|"):
            continue

        cols = [c.strip() for c in stripped.strip("|").split("|")]
        if not cols or cols[0].lower() in {"outlet", "---"} or set(cols[0]) <= {"-", ":"}:
            continue

        if section == "rss" and len(cols) >= 5:
            outlet, region, feed_url, bias_str, domains_str = cols[:5]
            paywalled = False
        elif section == "youtube_rss" and len(cols) >= 6:
            outlet, region, _channel, feed_url, bias_str, domains_str = cols[:6]
            paywalled = True
        else:
            continue

        try:
            bias_prior = float(bias_str)
        except ValueError:
            bias_prior = 0.0

        enabled = "TODO_VERIFY_" not in feed_url and feed_url.startswith("http")
        sources.append(
            SourceRecord(
                id=slugify(outlet),
                outlet=outlet,
                region=region.rstrip("*"),
                feed_url=feed_url,
                feed_type=section,
                bias_prior=bias_prior,
                domains=parse_domains(domains_str),
                paywalled=paywalled,
                enabled=enabled,
            )
        )

    return sources


def extract_open_rss_text(url: str, fallback_summary: str) -> str:
    """Fetch clean article text with trafilatura on open RSS only."""
    if trafilatura is None:
        return fallback_summary
    try:
        downloaded = trafilatura.fetch_url(url)
        if downloaded:
            extracted = trafilatura.extract(
                downloaded,
                include_comments=False,
                include_tables=False,
                no_fallback=False,
            )
            if extracted and extracted.strip():
                return extracted.strip()
    except Exception:
        pass
    return fallback_summary


def word_count(text: str) -> int:
    return len(re.findall(r"\b\w+\b", text))


def fetch_feed_items(
    source: SourceRecord,
    seen_hashes: set[str],
    max_per_feed: int,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    stats = {"fetched": 0, "duplicates_dropped": 0, "stubs_dropped": 0, "kept": 0}
    if feedparser is None:
        return [], stats

    parsed = feedparser.parse(source.feed_url, agent=USER_AGENT)
    entries = list(getattr(parsed, "entries", []))[:max_per_feed]
    items: list[dict[str, Any]] = []

    for seq, entry in enumerate(entries, start=1):
        stats["fetched"] += 1
        raw_link = str(entry.get("link") or "").strip()
        if not raw_link:
            continue

        canonical = canonicalize_url(raw_link)
        digest = url_sha256(canonical)
        if digest in seen_hashes:
            stats["duplicates_dropped"] += 1
            continue
        seen_hashes.add(digest)

        title = str(entry.get("title") or "").strip()
        summary = str(entry.get("summary") or entry.get("description") or "").strip()
        published_at = str(entry.get("published") or entry.get("updated") or "")

        if source.feed_type == "youtube_rss":
            # Never bypass paywalls: YouTube RSS keeps metadata only.
            clean_text = summary
            wc = word_count(f"{title} {clean_text}")
        else:
            clean_text = extract_open_rss_text(canonical, summary)
            wc = word_count(clean_text)
            if wc < MIN_WORD_COUNT:
                stats["stubs_dropped"] += 1
                continue

        stats["kept"] += 1
        source_prefix = f"{source.id}_{seq:02d}"
        items.append(
            {
                "source_id": source_prefix,
                "outlet": source.outlet,
                "region": source.region,
                "bias_prior": source.bias_prior,
                "feed_type": source.feed_type,
                "paywalled": source.paywalled,
                "canonical_url": canonical,
                "url_hash": digest,
                "title": title,
                "summary": summary[:400],
                "word_count": wc,
                "published_at": published_at,
                "domains": source.domains,
                "chunk_ids": [f"{source_prefix}:S1"],
            }
        )

    return items, stats


def build_candidate_clusters(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Group candidate items by primary region for dry-run inspection."""
    grouped: dict[str, list[dict[str, Any]]] = {}
    for item in items:
        key = item["region"]
        grouped.setdefault(key, []).append(item)

    clusters: list[dict[str, Any]] = []
    for region, region_items in sorted(grouped.items()):
        domains = sorted({d for it in region_items for d in it["domains"]})
        mean_bias = round(
            sum(it["bias_prior"] for it in region_items) / len(region_items), 3
        )
        clusters.append(
            {
                "cluster_id": f"dryrun_{region.lower()}_001",
                "regions": [region],
                "domains": domains,
                "headline_candidates": [it["title"] for it in region_items[:5]],
                "item_count": len(region_items),
                "mean_bias_prior": mean_bias,
                "items": region_items,
            }
        )
    return clusters


def run_ingest(max_per_feed: int = 5, parse_only: bool = False) -> dict[str, Any]:
    sources = parse_sources_registry(SOURCES_MD_PATH)
    enabled_sources = [s for s in sources if s.enabled]
    skipped_sources = [s for s in sources if not s.enabled]

    seen_hashes: set[str] = set()
    all_items: list[dict[str, Any]] = []
    totals = {"fetched": 0, "duplicates_dropped": 0, "stubs_dropped": 0, "kept": 0}
    errors: list[dict[str, str]] = []

    if not parse_only:
        for src in enabled_sources:
            try:
                items, st = fetch_feed_items(src, seen_hashes, max_per_feed)
                all_items.extend(items)
                for key in totals:
                    totals[key] += st[key]
            except Exception as exc:
                errors.append({"source": src.id, "error": str(exc)})

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dry_run": True,
        "parse_only": parse_only,
        "min_word_count_open_rss": MIN_WORD_COUNT,
        "registry_summary": {
            "total_sources": len(sources),
            "enabled_sources": len(enabled_sources),
            "skipped_todo_verify": len(skipped_sources),
            "skipped_ids": [s.id for s in skipped_sources],
        },
        "ingest_stats": totals,
        "errors": errors,
        "candidate_clusters": build_candidate_clusters(all_items),
        "enabled_registry_preview": [asdict(s) for s in enabled_sources],
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="SPLTNEWS Stage 1 RSS dry-run ingester")
    parser.add_argument("--max-per-feed", type=int, default=5, help="Max entries per feed")
    parser.add_argument(
        "--parse-only",
        action="store_true",
        help="Parse sources_rss.md and write dry-run report without fetching URLs",
    )
    args = parser.parse_args()

    result = run_ingest(max_per_feed=args.max_per_feed, parse_only=args.parse_only)
    summary = result["registry_summary"]
    print(
        f"Done: {summary['enabled_sources']} enabled / "
        f"{summary['skipped_todo_verify']} skipped (TODO_VERIFY_*), "
        f"{result['ingest_stats']['kept']} items kept -> {OUTPUT_PATH}"
    )


if __name__ == "__main__":
    main()
