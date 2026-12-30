"""Stage 1 RSS & YouTube RSS Ingester + Multi-Outlet Event Clusterer for SPLTNEWS.

Reads `.agent/context/sources_rss.md`, skips every `TODO_VERIFY_*` URL
(`enabled=false`), fetches active Open RSS and paywalled-outlet YouTube RSS
feeds via `feedparser`, extracts clean text for Open RSS only via
`trafilatura`, deduplicates by SHA-256 canonical URL + 7-day recency window +
same-outlet cosine > 0.85 near-duplicate drop, splits articles into cited
sentence chunks (`S1`..`S5`) with preserved `source_url`, and clusters items
into coherent 2+ outlet event clusters (`data/sample_clusters.json`).
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import hashlib
import html
import json
import math
import re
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
RECENCY_WINDOW_DAYS = 7
SAME_OUTLET_DEDUP_COSINE = 0.85
EVENT_CLUSTER_SEED_COSINE = 0.50
EVENT_CLUSTER_MEAN_COSINE = 0.47
MAX_ITEMS_PER_CLUSTER = 6
MAX_CANDIDATE_CLUSTERS = 14
LANE_CANDIDATE_QUOTAS: dict[str, int] = {
    "geopolitics": 4,
    "tech": 3,
    "markets": 3,
    "sports": 3,
}
EMBEDDING_MODEL_NAME = "sentence-transformers/all-MiniLM-L6-v2"

_SPORTS_SUBDOMAINS = frozenset(
    {"sports", "football", "basketball", "f1", "cricket", "tennis"}
)
_SPORTS_KEYWORDS = frozenset(
    {
        "nba",
        "lakers",
        "celtics",
        "warriors",
        "knicks",
        "bucks",
        "nuggets",
        "thunder",
        "cavaliers",
        "mavericks",
        "playoffs",
        "premier league",
        "champions league",
        "arsenal",
        "liverpool",
        "manchester",
        "chelsea",
        "tottenham",
        "barcelona",
        "real madrid",
        "bayern",
        "fifa",
        "uefa",
        "striker",
        "midfielder",
        "goalkeeper",
        "manager",
        "formula 1",
        "formula one",
        "grand prix",
        "verstappen",
        "hamilton",
        "ferrari",
        "mclaren",
        "red bull",
        "mercedes",
        "paddock",
        "cricket",
        "wicket",
        "innings",
        "ipl",
        "bcci",
        "test series",
        "tennis",
        "wimbledon",
        "roland garros",
        "australian open",
        "us open",
        "grand slam",
        "djokovic",
        "alcaraz",
        "sinner",
        "swiatek",
        "sabalenka",
    }
)
_TECH_KEYWORDS = frozenset(
    {
        "artificial intelligence",
        "openai",
        "gemini",
        "anthropic",
        "llm",
        "nvidia",
        "tsmc",
        "asml",
        "semiconductor",
        "semiconductors",
        "chip",
        "chips",
        "lithography",
        "cyber",
        "cybersecurity",
        "breach",
        "malware",
        "ransomware",
        "cloud",
        "quantum",
        "robotics",
        "software",
        "apple",
        "microsoft",
        "google",
        "meta",
    }
)
_MARKETS_KEYWORDS = frozenset(
    {
        "inflation",
        "interest rate",
        "central bank",
        "federal reserve",
        "stocks",
        "equities",
        "treasury",
        "yields",
        "tariff",
        "tariffs",
        "gdp",
        "recession",
        "earnings",
        "ipo",
        "merger",
        "acquisition",
        "currency",
        "bond",
        "bonds",
        "trade deficit",
    }
)

USER_AGENT = "SPLTNEWS-Ingest/1.0 (NTU FYP; multi-perspective news research; polite RSS reader)"
TRACKING_PARAMS = frozenset(
    {
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_term",
        "utm_content",
        "fbclid",
        "gclid",
        "ocid",
        "at_medium",
        "at_campaign",
    }
)

_STOPWORDS = frozenset(
    {
        "about",
        "after",
        "again",
        "against",
        "amid",
        "also",
        "among",
        "around",
        "back",
        "because",
        "been",
        "before",
        "being",
        "between",
        "both",
        "could",
        "days",
        "does",
        "down",
        "during",
        "each",
        "even",
        "first",
        "from",
        "government",
        "have",
        "into",
        "just",
        "last",
        "latest",
        "like",
        "live",
        "make",
        "many",
        "more",
        "most",
        "much",
        "must",
        "news",
        "next",
        "only",
        "other",
        "over",
        "people",
        "report",
        "reports",
        "said",
        "says",
        "some",
        "still",
        "such",
        "take",
        "than",
        "that",
        "their",
        "them",
        "then",
        "there",
        "these",
        "they",
        "this",
        "those",
        "through",
        "time",
        "today",
        "told",
        "under",
        "until",
        "updates",
        "very",
        "video",
        "watch",
        "week",
        "were",
        "what",
        "when",
        "where",
        "which",
        "while",
        "will",
        "with",
        "world",
        "would",
        "year",
        "years",
    }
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
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def strip_html_text(raw: str) -> str:
    """Remove HTML tags, script fragments, and entities from RSS descriptions."""
    if not raw:
        return ""
    unescaped = html.unescape(raw)
    without_tags = re.sub(r"<[^>]+>", " ", unescaped)
    return re.sub(r"\s+", " ", without_tags).strip()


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


def parse_published_datetime(raw: str) -> datetime | None:
    """Parse RFC-2822 or ISO-8601 RSS timestamps into UTC."""
    cleaned = (raw or "").strip()
    if not cleaned:
        return None
    try:
        dt = parsedate_to_datetime(cleaned)
        return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        pass
    try:
        dt = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
        return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def is_within_recency_window(raw_published: str, now_utc: datetime) -> bool:
    dt = parse_published_datetime(raw_published)
    if dt is None:
        return True
    cutoff = now_utc - timedelta(days=RECENCY_WINDOW_DAYS)
    return dt >= cutoff


def parse_sources_registry(md_path: Path = SOURCES_MD_PATH) -> list[SourceRecord]:
    """Parse Table 1 (Open RSS), Table 2 (YouTube RSS), and Table 3 (Sports Open RSS) from sources_rss.md."""
    text = md_path.read_text(encoding="utf-8")
    sources: list[SourceRecord] = []
    section: str | None = None

    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("## Table 1") or stripped.startswith("## Table 3"):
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
                return strip_html_text(extracted)
    except Exception:
        pass
    return fallback_summary


def word_count(text: str) -> int:
    return len(re.findall(r"\b\w+\b", text))


def split_into_chunks(
    source_prefix: str,
    title: str,
    body_text: str,
    source_url: str,
    *,
    max_chunks: int = 5,
) -> list[dict[str, str]]:
    """Split extracted article text into 1-5 clean sentence passages (`S1`..`S5`)."""
    clean_title = strip_html_text(title).rstrip(".")
    clean_body = strip_html_text(body_text)
    sentences = [
        s.strip()
        for s in re.split(r"(?<=[.!?])\s+", clean_body)
        if len(s.strip()) >= 25
    ]

    if not sentences:
        lead = f"{clean_title}. {clean_body}".strip() if clean_body else clean_title
        return [
            {
                "chunk_id": f"{source_prefix}:S1",
                "text": lead[:450],
                "source_url": source_url,
            }
        ]

    passages: list[str] = []
    current = f"{clean_title}. {sentences[0]}".strip() if clean_title else sentences[0]
    for sent in sentences[1:]:
        if len(current) + 1 + len(sent) <= 380:
            current = f"{current} {sent}"
        else:
            passages.append(current[:460])
            current = sent
            if len(passages) >= max_chunks - 1:
                break
    if current and len(passages) < max_chunks:
        passages.append(current[:460])

    return [
        {
            "chunk_id": f"{source_prefix}:S{idx}",
            "text": passage,
            "source_url": source_url,
        }
        for idx, passage in enumerate(passages[:max_chunks], start=1)
    ]


def _fetch_single_source_raw(
    source: SourceRecord,
    max_per_feed: int,
    now_utc: datetime,
) -> tuple[SourceRecord, list[dict[str, Any]], dict[str, int], str | None]:
    stats = {
        "fetched": 0,
        "stale_dropped": 0,
        "stubs_dropped": 0,
    }
    if feedparser is None:
        return source, [], stats, None

    try:
        parsed = feedparser.parse(source.feed_url, agent=USER_AGENT)
        entries = list(getattr(parsed, "entries", []))[:max_per_feed]
        candidates: list[dict[str, Any]] = []

        for seq, entry in enumerate(entries, start=1):
            stats["fetched"] += 1
            raw_link = str(entry.get("link") or "").strip()
            if not raw_link:
                continue

            published_raw = str(entry.get("published") or entry.get("updated") or "").strip()
            if not is_within_recency_window(published_raw, now_utc):
                stats["stale_dropped"] += 1
                continue

            canonical = canonicalize_url(raw_link)
            digest = url_sha256(canonical)
            title = strip_html_text(str(entry.get("title") or ""))
            summary = strip_html_text(
                str(entry.get("summary") or entry.get("description") or "")
            )
            if not title:
                continue

            parsed_dt = parse_published_datetime(published_raw)
            iso_published = parsed_dt.isoformat() if parsed_dt else now_utc.isoformat()

            if source.feed_type == "youtube_rss":
                # Never bypass paywalls: YouTube RSS keeps public title/description only.
                clean_text = summary
                wc = word_count(f"{title} {clean_text}")
                if wc < 18:
                    stats["stubs_dropped"] += 1
                    continue
            else:
                clean_text = extract_open_rss_text(canonical, summary)
                wc = word_count(clean_text)
                if wc < MIN_WORD_COUNT:
                    stats["stubs_dropped"] += 1
                    continue

            source_prefix = f"{source.id}_{seq:02d}"
            chunks = split_into_chunks(source_prefix, title, clean_text, canonical)
            candidates.append(
                {
                    "source_id": source_prefix,
                    "outlet": source.outlet,
                    "region": source.region,
                    "bias_prior": source.bias_prior,
                    "feed_type": source.feed_type,
                    "paywalled": source.paywalled,
                    "canonical_url": canonical,
                    "source_url": canonical,
                    "url": canonical,
                    "url_hash": digest,
                    "title": title,
                    "summary": (summary or clean_text)[:480],
                    "word_count": wc,
                    "published_at": iso_published,
                    "domains": source.domains,
                    "chunk_ids": [c["chunk_id"] for c in chunks],
                    "chunks": chunks,
                }
            )
        return source, candidates, stats, None
    except Exception as exc:
        return source, [], stats, str(exc)


def extract_salient_tokens(text: str) -> set[str]:
    """Extract lowercase content words (>= 4 chars, non-stopword) for entity anchoring."""
    tokens = re.findall(r"[A-Za-z][A-Za-z0-9'-]{2,}", text)
    salient: set[str] = set()
    for tok in tokens:
        low = tok.lower().strip("'-")
        if len(low) >= 4 and low not in _STOPWORDS:
            salient.add(low)
        elif tok.isupper() and len(tok) >= 2 and low not in _STOPWORDS:
            # Preserve acronyms like AI, EU, UK, US, UN, IMF, MAS, TSMC, Fed
            salient.add(low)
    return salient


def _compute_tfidf_vectors(texts: list[str]) -> list[dict[str, float]]:
    doc_tokens = [extract_salient_tokens(t) for t in texts]
    n_docs = max(1, len(texts))
    df: dict[str, int] = {}
    for toks in doc_tokens:
        for tok in toks:
            df[tok] = df.get(tok, 0) + 1

    vectors: list[dict[str, float]] = []
    for toks in doc_tokens:
        vec: dict[str, float] = {}
        for tok in toks:
            vec[tok] = math.log((n_docs + 1) / (df.get(tok, 1) + 1)) + 1.0
        norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
        vectors.append({k: v / norm for k, v in vec.items()})
    return vectors


def _pairwise_cosine_matrix(
    items: list[dict[str, Any]],
    *,
    use_embeddings: bool = True,
) -> list[list[float]]:
    n = len(items)
    if n == 0:
        return []
    texts = [
        f"{it.get('title', '')}. {str(it.get('summary', ''))[:300]}".strip()
        for it in items
    ]

    if use_embeddings and n >= 2:
        try:
            from sentence_transformers import SentenceTransformer  # type: ignore[import-untyped]

            model = SentenceTransformer(EMBEDDING_MODEL_NAME)
            emb = model.encode(texts, normalize_embeddings=True, show_progress_bar=False)
            matrix: list[list[float]] = [[0.0] * n for _ in range(n)]
            for i in range(n):
                matrix[i][i] = 1.0
                row_i = emb[i]
                for j in range(i + 1, n):
                    sim = float(sum(float(a) * float(b) for a, b in zip(row_i, emb[j])))
                    matrix[i][j] = sim
                    matrix[j][i] = sim
            return matrix
        except Exception:
            pass

    vecs = _compute_tfidf_vectors(texts)
    matrix = [[0.0] * n for _ in range(n)]
    for i in range(n):
        matrix[i][i] = 1.0
        vi = vecs[i]
        for j in range(i + 1, n):
            vj = vecs[j]
            if len(vi) > len(vj):
                vi_iter, vj_lookup = vj, vi
            else:
                vi_iter, vj_lookup = vi, vj
            sim = sum(val * vj_lookup.get(tok, 0.0) for tok, val in vi_iter.items())
            matrix[i][j] = sim
            matrix[j][i] = sim
    return matrix


def deduplicate_near_identical_items(
    items: list[dict[str, Any]],
    sim_matrix: list[list[float]],
) -> tuple[list[int], int]:
    """Drop cosine > 0.85 same-outlet reposts (or > 0.96 wire clones) while preserving multi-outlet coverage."""
    kept_indices: list[int] = []
    dropped = 0
    for idx, item in enumerate(items):
        is_dup = False
        for kept_idx in kept_indices:
            sim = sim_matrix[idx][kept_idx]
            same_outlet = item.get("outlet") == items[kept_idx].get("outlet")
            if (same_outlet and sim > SAME_OUTLET_DEDUP_COSINE) or sim > 0.96:
                is_dup = True
                break
        if is_dup:
            dropped += 1
        else:
            kept_indices.append(idx)
    return kept_indices, dropped


def is_dedicated_sports_item(item: dict[str, Any]) -> bool:
    """True when an item comes from a dedicated Sports RSS feed (e.g. ESPN NBA, BBC Sport Football)."""
    raw_domains = [
        re.sub(r"\(.*?\)", "", str(d)).strip().lower()
        for d in item.get("domains", [])
        if str(d).strip()
    ]
    return bool(raw_domains) and all(d in _SPORTS_SUBDOMAINS for d in raw_domains)


def classify_cluster_lane(
    items: list[dict[str, Any]],
    headline_candidates: list[str] | None = None,
    primary_domains: list[str] | None = None,
) -> str:
    """Classify a cluster into one of four balanced editorial lanes: sports, tech, markets, geopolitics."""
    if primary_domains:
        lowered = [d.strip().lower() for d in primary_domains if d.strip()]
        if any(d in _SPORTS_SUBDOMAINS for d in lowered):
            return "sports"
        if any(d in {"ai", "technology", "tech", "semiconductors/chips", "chips", "semiconductors", "cybersecurity"} for d in lowered):
            return "tech"
        if any(d in {"markets", "business", "macroeconomics", "macro"} for d in lowered) and "geopolitics" not in lowered:
            return "markets"

    if items:
        sports_items = sum(1 for it in items if is_dedicated_sports_item(it))
        if sports_items * 2 >= len(items):
            return "sports"

    text = " ".join(
        headline_candidates
        if headline_candidates
        else [f"{it.get('title', '')} {str(it.get('summary', ''))[:140]}" for it in items]
    ).lower()

    def _hits(keywords: frozenset[str]) -> int:
        return sum(
            1
            for kw in keywords
            if re.search(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])", text)
        )

    s_hits = _hits(_SPORTS_KEYWORDS)
    t_hits = _hits(_TECH_KEYWORDS)
    m_hits = _hits(_MARKETS_KEYWORDS)

    if s_hits >= 2 and s_hits >= t_hits and s_hits >= m_hits:
        return "sports"
    if t_hits >= 2 and t_hits >= m_hits:
        return "tech"
    if m_hits >= 2:
        return "markets"
    return "geopolitics"


def derive_cluster_domains(items: list[dict[str, Any]], lane: str) -> list[str]:
    """Derive clean domains so general outlets' multi-beat feed tags don't mislabel non-sports stories as Sports."""
    if lane == "sports":
        sub_domains: list[str] = ["Sports"]
        for it in items:
            if is_dedicated_sports_item(it):
                for d in it.get("domains", []):
                    clean_d = str(d).strip()
                    if clean_d and clean_d not in sub_domains:
                        sub_domains.append(clean_d)
        return sub_domains

    collected: list[str] = []
    for it in items:
        for d in it.get("domains", []):
            clean_d = re.sub(r"\s*\(.*?\)", "", str(d)).strip()
            if not clean_d or clean_d.lower() in _SPORTS_SUBDOMAINS:
                continue
            if clean_d not in collected:
                collected.append(clean_d)
    return collected or ["Geopolitics"]


def select_domain_balanced_entries(
    ranked_entries: list[tuple[str, Any]],
    *,
    quotas: dict[str, int],
    max_total: int,
) -> list[Any]:
    """Reserve per-lane minimum slots first, then fill remaining capacity by overall rank."""
    selected: list[Any] = []
    selected_idx: set[int] = set()
    lane_Order = ("sports", "tech", "markets", "geopolitics")

    for lane in lane_Order:
        quota = quotas.get(lane, 0)
        taken = 0
        for idx, (entry_lane, payload) in enumerate(ranked_entries):
            if taken >= quota or len(selected) >= max_total:
                break
            if idx in selected_idx or entry_lane != lane:
                continue
            selected.append(payload)
            selected_idx.add(idx)
            taken += 1

    for idx, (_entry_lane, payload) in enumerate(ranked_entries):
        if len(selected) >= max_total:
            break
        if idx not in selected_idx:
            selected.append(payload)
            selected_idx.add(idx)

    return selected


def build_candidate_clusters(
    items: list[dict[str, Any]],
    *,
    use_embeddings: bool = True,
) -> list[dict[str, Any]]:
    """Cluster ingested articles into coherent 2+ outlet news event clusters."""
    if len(items) < 2:
        return []

    sim_matrix = _pairwise_cosine_matrix(items, use_embeddings=use_embeddings)
    kept_indices, _ = deduplicate_near_identical_items(items, sim_matrix)
    if len(kept_indices) < 2:
        return []

    token_sets = {
        i: extract_salient_tokens(
            f"{items[i].get('title', '')} {str(items[i].get('summary', ''))[:240]}"
        )
        for i in kept_indices
    }

    def _same_event(i: int, j: int) -> bool:
        sim = sim_matrix[i][j]
        shared = len(token_sets[i] & token_sets[j])
        if sim >= 0.64 and shared >= 1:
            return True
        if sim >= EVENT_CLUSTER_SEED_COSINE and shared >= 2:
            return True
        # Pure lexical fallback threshold when sentence-transformers is bypassed
        if not use_embeddings and sim >= 0.30 and shared >= 2:
            return True
        return False

    # Rank candidate seeds by how many distinct outlets corroborate them
    neighbor_outlets: dict[int, set[str]] = {}
    for i in kept_indices:
        outlets = {items[i]["outlet"]}
        for j in kept_indices:
            if i != j and _same_event(i, j):
                outlets.add(items[j]["outlet"])
        neighbor_outlets[i] = outlets

    ordered_seeds = sorted(
        kept_indices,
        key=lambda i: (
            len(neighbor_outlets[i]),
            items[i].get("word_count", 0),
        ),
        reverse=True,
    )

    assigned: set[int] = set()
    raw_clusters: list[tuple[float, list[int]]] = []

    for seed in ordered_seeds:
        if seed in assigned or len(neighbor_outlets[seed]) < 2:
            continue

        members = [seed]
        seen_outlets = {items[seed]["outlet"]}

        candidates = [
            j
            for j in kept_indices
            if j != seed and j not in assigned and _same_event(seed, j)
        ]
        candidates.sort(key=lambda j: sim_matrix[seed][j], reverse=True)

        for cand in candidates:
            cand_outlet = items[cand]["outlet"]
            if cand_outlet in seen_outlets:
                continue
            mean_sim = sum(sim_matrix[m][cand] for m in members) / len(members)
            min_mean = EVENT_CLUSTER_MEAN_COSINE if use_embeddings else 0.26
            if mean_sim < min_mean:
                continue
            members.append(cand)
            seen_outlets.add(cand_outlet)
            if len(members) >= MAX_ITEMS_PER_CLUSTER:
                break

        if len(seen_outlets) >= 2:
            assigned.update(members)
            # Absorb overflow articles on the same mega-event so remaining cluster
            # slots cover distinct global news topics rather than sibling sub-clusters.
            for extra_j in candidates:
                if extra_j not in assigned and sim_matrix[seed][extra_j] >= 0.56:
                    assigned.add(extra_j)
            pair_sims = [
                sim_matrix[a][b]
                for idx_a, a in enumerate(members)
                for b in members[idx_a + 1 :]
            ]
            avg_coh = sum(pair_sims) / max(1, len(pair_sims))
            raw_clusters.append((avg_coh, members))

    raw_clusters.sort(
        key=lambda entry: (len(entry[1]), round(entry[0], 3)),
        reverse=True,
    )

    ranked_with_lanes: list[tuple[str, tuple[float, list[int], str]]] = []
    for coherence, member_indices in raw_clusters:
        member_items = [items[i] for i in member_indices]
        headlines = [it["title"] for it in member_items[:5]]
        lane = classify_cluster_lane(member_items, headlines)
        ranked_with_lanes.append((lane, (coherence, member_indices, lane)))

    chosen_clusters = select_domain_balanced_entries(
        ranked_with_lanes,
        quotas=LANE_CANDIDATE_QUOTAS,
        max_total=MAX_CANDIDATE_CLUSTERS,
    )

    date_tag = datetime.now(timezone.utc).strftime("%Y%m%d")
    clusters: list[dict[str, Any]] = []
    for seq, (coherence, member_indices, lane) in enumerate(chosen_clusters, start=1):
        cluster_items = [items[i] for i in member_indices]
        regions = list(dict.fromkeys(it["region"] for it in cluster_items if it.get("region")))
        domains = derive_cluster_domains(cluster_items, lane)
        mean_bias = round(
            sum(float(it.get("bias_prior", 0.0)) for it in cluster_items) / len(cluster_items),
            3,
        )
        lead_slug = slugify(cluster_items[0].get("title", "story"))[:42].strip("_") or "story"
        clusters.append(
            {
                "cluster_id": f"event_{date_tag}_{seq:02d}_{lead_slug}",
                "lane": lane,
                "regions": regions,
                "domains": domains,
                "headline_candidates": [it["title"] for it in cluster_items[:5]],
                "item_count": len(cluster_items),
                "outlet_count": len({it["outlet"] for it in cluster_items}),
                "coherence_cosine": round(coherence, 3),
                "mean_bias_prior": mean_bias,
                "items": cluster_items,
            }
        )

    return clusters


def run_ingest(max_per_feed: int = 12, parse_only: bool = False) -> dict[str, Any]:
    sources = parse_sources_registry(SOURCES_MD_PATH)
    enabled_sources = [s for s in sources if s.enabled]
    skipped_sources = [s for s in sources if not s.enabled]

    now_utc = datetime.now(timezone.utc)
    seen_hashes: set[str] = set()
    all_items: list[dict[str, Any]] = []
    totals = {
        "fetched": 0,
        "stale_dropped": 0,
        "duplicates_dropped": 0,
        "stubs_dropped": 0,
        "kept": 0,
    }
    errors: list[dict[str, str]] = []

    if not parse_only:
        with ThreadPoolExecutor(max_workers=8) as pool:
            futures = [
                pool.submit(_fetch_single_source_raw, src, max_per_feed, now_utc)
                for src in enabled_sources
            ]
            results = [fut.result() for fut in futures]

        for src, candidates, st, err in results:
            totals["fetched"] += st["fetched"]
            totals["stale_dropped"] += st["stale_dropped"]
            totals["stubs_dropped"] += st["stubs_dropped"]
            if err:
                errors.append({"source": src.id, "error": err})
                continue
            for item in candidates:
                digest = item["url_hash"]
                if digest in seen_hashes:
                    totals["duplicates_dropped"] += 1
                    continue
                seen_hashes.add(digest)
                all_items.append(item)

        if len(all_items) >= 2:
            sim_matrix = _pairwise_cosine_matrix(all_items, use_embeddings=True)
            kept_idx, near_dups = deduplicate_near_identical_items(all_items, sim_matrix)
            totals["duplicates_dropped"] += near_dups
            all_items = [all_items[i] for i in kept_idx]

        totals["kept"] = len(all_items)

    candidate_clusters = (
        [] if parse_only else build_candidate_clusters(all_items, use_embeddings=True)
    )

    payload = {
        "generated_at": now_utc.isoformat(),
        "dry_run": parse_only,
        "parse_only": parse_only,
        "min_word_count_open_rss": MIN_WORD_COUNT,
        "registry_summary": {
            "total_sources": len(sources),
            "enabled_sources": len(enabled_sources),
            "skipped_todo_verify": len(skipped_sources),
            "skipped_ids": [s.id for s in skipped_sources],
        },
        "ingest_stats": totals,
        "cluster_count": len(candidate_clusters),
        "errors": errors,
        "candidate_clusters": candidate_clusters,
        "enabled_registry_preview": [asdict(s) for s in enabled_sources],
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="SPLTNEWS Stage 1 RSS ingester & event clusterer")
    parser.add_argument("--max-per-feed", type=int, default=12, help="Max entries per feed")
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
        f"{result['ingest_stats']['kept']} items kept -> "
        f"{result['cluster_count']} multi-outlet event cluster(s) -> {OUTPUT_PATH}"
    )


if __name__ == "__main__":
    main()
