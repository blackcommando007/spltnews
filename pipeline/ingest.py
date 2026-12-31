"""Stage 1 RSS & YouTube Topic-Radar Ingester + Multi-Outlet Event Clusterer for SPLTNEWS.

Reads `.agent/context/sources_rss.md` (Tables 1-4), skips every `TODO_VERIFY_*`
URL (`enabled=false`), fetches active Open RSS and YouTube Topic Radar feeds via
`feedparser`, extracts clean text for Open RSS only via `trafilatura`, keeps
YouTube Topic Radars strictly non-citable (for topic discovery & angle scouting
only), deduplicates by SHA-256 canonical URL + 7-day recency window + same-outlet
cosine > 0.85 near-duplicate drop, merges duplicate breaking-event clusters
(cosine > 0.72 with `all-MiniLM-L6-v2` or overlapping top salient entities),
reserves per-lane candidate slots (`MAX_CANDIDATE_CLUSTERS = 40`) with a 1-outlet
fallback strictly for verified sports outlets, and writes candidate clusters to
`data/sample_clusters.json`.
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
import logging
import re
import sys
from pathlib import Path
from typing import Any, Mapping, Sequence
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from pipeline.lane_judge import (  # noqa: E402
    classify_lane_deterministic,
    coerce_primary_lane,
    primary_lane_to_quota_bucket,
    quota_bucket_to_primary_lane,
)
from pipeline.models import DEFAULT_PRIMARY_LANE, PrimaryLane  # noqa: E402

logger = logging.getLogger(__name__)

try:
    import feedparser  # type: ignore[import-untyped]
except ImportError:  # pragma: no cover
    feedparser = None

try:
    import trafilatura  # type: ignore[import-untyped]
except ImportError:  # pragma: no cover
    trafilatura = None

SOURCES_MD_PATH = REPO_ROOT / ".agent" / "context" / "sources_rss.md"
OUTPUT_PATH = REPO_ROOT / "data" / "sample_clusters.json"

MIN_WORD_COUNT = 250
RECENCY_WINDOW_DAYS = 7
SAME_OUTLET_DEDUP_COSINE = 0.85
EVENT_CLUSTER_SEED_COSINE = 0.50
EVENT_CLUSTER_MEAN_COSINE = 0.47
CLUSTER_MERGE_COSINE = 0.72
MAX_ITEMS_PER_CLUSTER = 6
MAX_CANDIDATE_CLUSTERS = 40
MAX_CANDIDATES_PER_PRIMARY_REGION = 8
LANE_CANDIDATE_QUOTAS: dict[str, int] = {
    "sports": 12,
    "markets": 8,
    "tech": 8,
    "geopolitics": 12,
}
EMBEDDING_MODEL_NAME = "sentence-transformers/all-MiniLM-L6-v2"

_SPORTS_SUBDOMAINS = frozenset(
    {
        "sports",
        "football",
        "premier league",
        "la liga",
        "serie a",
        "bundesliga",
        "champions league",
        "ucl",
        "basketball",
        "nba",
        "f1",
        "formula 1",
        "formula one",
        "cricket",
        "tennis",
        "golf",
        "badminton",
    }
)
_VERIFIED_SPORTS_FALLBACK_BEATS = frozenset(
    {
        "football",
        "premier league",
        "la liga",
        "serie a",
        "bundesliga",
        "champions league",
        "ucl",
        "basketball",
        "nba",
        "f1",
        "formula 1",
        "formula one",
        "cricket",
        "tennis",
        "golf",
        "badminton",
    }
)
_STRONG_SPORTS_PHRASES = frozenset(
    {
        "premier league",
        "premier league table",
        "la liga",
        "laliga",
        "serie a",
        "bundesliga",
        "champions league",
        "ucl",
        "nba",
        "formula 1",
        "formula one",
        "grand prix",
        "christian horner",
        "red bull racing",
        "autosport",
        "boxing day test",
        "melbourne cricket ground",
        "border-gavaskar",
        "world test championship",
        "grand slam",
        "wimbledon",
        "roland garros",
        "australian open",
        "espncricinfo",
        "ipl",
        "test series",
        "test cricket",
        "pga tour",
        "bwf",
    }
)
_SPORTS_KEYWORDS = frozenset(
    {
        # Basketball / NBA (unambiguous multi-word or league/club identifiers only)
        "nba",
        "lakers",
        "celtics",
        "warriors",
        "knicks",
        "milwaukee bucks",
        "nuggets",
        "oklahoma city thunder",
        "cavaliers",
        "mavericks",
        "san antonio spurs",
        "timberwolves",
        "clippers",
        "phoenix suns",
        "miami heat",
        "sixers",
        "nba playoffs",
        "nba trade",
        "trade deadline",
        "triple-double",
        "western conference",
        "eastern conference",
        "lebron",
        "steph curry",
        "jokic",
        "giannis",
        "luka doncic",
        "wembanyama",
        "tatum",
        "rockets",
        "grizzlies",
        "magic",
        "pacers",
        "pistons",
        # Football — PL, La Liga, Serie A, Bundesliga, UCL & Explicit Football Context
        # (Excludes generic words like defense, attack, national, goal, match, league, club, transfer, winger, defender, manager)
        "football",
        "soccer",
        "premier league",
        "premier league table",
        "epl",
        "la liga",
        "laliga",
        "serie a",
        "bundesliga",
        "champions league",
        "ucl",
        "europa league",
        "el clasico",
        "arsenal",
        "liverpool",
        "manchester city",
        "manchester united",
        "chelsea",
        "tottenham",
        "newcastle united",
        "aston villa",
        "nottingham forest",
        "brighton",
        "bournemouth",
        "fulham",
        "brentford",
        "west ham",
        "everton",
        "crystal palace",
        "anfield",
        "old trafford",
        "stamford bridge",
        "emirates stadium",
        "salah",
        "haaland",
        "saka",
        "arne slot",
        "arteta",
        "guardiola",
        "amorim",
        "barcelona",
        "real madrid",
        "atletico madrid",
        "athletic bilbao",
        "villarreal",
        "inter milan",
        "ac milan",
        "juventus",
        "napoli",
        "atalanta",
        "as roma",
        "lazio",
        "scudetto",
        "bayern",
        "bayern munich",
        "borussia dortmund",
        "dortmund",
        "leverkusen",
        "leipzig",
        "psg",
        "fifa",
        "uefa",
        "striker",
        "midfielder",
        "goalkeeper",
        "transfer window",
        "release clause",
        "loan move",
        "free transfer",
        "clean sheet",
        "hat-trick",
        "penalty shootout",
        # Formula 1 & Paddock
        "f1",
        "formula 1",
        "formula one",
        "grand prix",
        "paddock",
        "autosport",
        "pit lane",
        "pole position",
        "christian horner",
        "horner",
        "toto wolff",
        "adrian newey",
        "fred vasseur",
        "zak brown",
        "team principal",
        "verstappen",
        "hamilton",
        "leclerc",
        "norris",
        "piastri",
        "sainz",
        "alonso",
        "ferrari",
        "mclaren",
        "red bull racing",
        "cadillac f1",
        "fia",
        # Cricket (excludes 'icc' which collides with International Criminal Court, and 'century'/'ashes')
        "cricket",
        "boxing day test",
        "melbourne cricket ground",
        "world test championship",
        "test cricket",
        "wicket",
        "innings",
        "stumps",
        "ipl",
        "bcci",
        "espncricinfo",
        "test series",
        "test match",
        "t20",
        "odi",
        "the ashes",
        "border-gavaskar",
        "bumrah",
        "kohli",
        "rohit sharma",
        "pat cummins",
        "travis head",
        "ben stokes",
        "joe root",
        # Tennis (excludes bare 'us open' which collides with 'US open to...')
        "tennis",
        "atp",
        "wta",
        "wimbledon",
        "roland garros",
        "french open",
        "australian open",
        "grand slam",
        "djokovic",
        "alcaraz",
        "sinner",
        "swiatek",
        "sabalenka",
        "gauff",
        # Golf & Badminton
        "pga tour",
        "lpga",
        "ryder cup",
        "liv golf",
        "badminton",
        "bwf",
        "all england",
        "thomas cup",
        "uber cup",
    }
)
_EXPLICIT_FOOTBALL_COMPETITIONS = (
    "football",
    "soccer",
    "premier league",
    "epl",
    "la liga",
    "laliga",
    "serie a",
    "bundesliga",
    "champions league",
    "ucl",
    "europa league",
    "uefa",
    "fifa",
    "el clasico",
    "scudetto",
)
_FOOTBALL_LEAGUE_LABELS = frozenset(
    {"Premier League", "La Liga", "Serie A", "Bundesliga", "Champions League"}
)
_SPORTS_SUBTAG_PATTERNS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "Premier League",
        (
            "premier league",
            "epl",
            "arsenal",
            "liverpool",
            "manchester city",
            "manchester united",
            "chelsea",
            "tottenham",
            "aston villa",
            "newcastle united",
        ),
    ),
    (
        "La Liga",
        (
            "la liga",
            "laliga",
            "el clasico",
            "real madrid",
            "barcelona",
            "atletico madrid",
            "bernabeu",
            "camp nou",
        ),
    ),
    (
        "Serie A",
        (
            "serie a",
            "inter milan",
            "ac milan",
            "juventus",
            "napoli",
            "atalanta",
            "as roma",
            "scudetto",
        ),
    ),
    (
        "Bundesliga",
        (
            "bundesliga",
            "bayern",
            "bayern munich",
            "borussia dortmund",
            "dortmund",
            "leverkusen",
            "leipzig",
        ),
    ),
    (
        "Champions League",
        ("champions league", "ucl", "uefa champions"),
    ),
    (
        "Football",
        (
            "football",
            "soccer",
            "premier league",
            "epl",
            "la liga",
            "laliga",
            "serie a",
            "bundesliga",
            "champions league",
            "ucl",
            "europa league",
            "uefa",
            "fifa",
            "el clasico",
            "transfer window",
            "release clause",
            "penalty shootout",
            "goalkeeper",
        ),
    ),
    (
        "Basketball",
        (
            "nba",
            "basketball",
            "lakers",
            "celtics",
            "warriors",
            "knicks",
            "milwaukee bucks",
            "nuggets",
            "oklahoma city thunder",
            "cavaliers",
            "mavericks",
        ),
    ),
    (
        "F1",
        (
            "f1",
            "formula 1",
            "formula one",
            "grand prix",
            "paddock",
            "autosport",
            "pole position",
            "christian horner",
            "horner",
            "toto wolff",
            "adrian newey",
            "team principal",
            "verstappen",
            "hamilton",
            "leclerc",
            "norris",
            "ferrari",
            "mclaren",
            "red bull racing",
        ),
    ),
    (
        "Cricket",
        (
            "cricket",
            "boxing day test",
            "melbourne cricket ground",
            "world test championship",
            "test cricket",
            "border-gavaskar",
            "the ashes",
            "ipl",
            "bcci",
            "espncricinfo",
            "wicket",
            "innings",
            "stumps",
            "test series",
            "test match",
            "t20",
            "odi",
            "bumrah",
            "kohli",
            "pat cummins",
        ),
    ),
    (
        "Tennis",
        (
            "tennis",
            "atp",
            "wta",
            "wimbledon",
            "roland garros",
            "australian open",
            "grand slam",
            "djokovic",
            "alcaraz",
            "sinner",
            "swiatek",
            "sabalenka",
        ),
    ),
    ("Golf", ("golf", "pga tour", "lpga", "ryder cup", "liv golf")),
    ("Badminton", ("badminton", "bwf", "all england", "thomas cup", "uber cup")),
)
_GEOPOLITICS_KEYWORDS = frozenset(
    {
        "parliament",
        "prime minister",
        "pm",
        "minister",
        "ministry",
        "government",
        "senate",
        "congress",
        "white house",
        "kremlin",
        "pentagon",
        "nato",
        "sanctions",
        "treaty",
        "diplomacy",
        "military",
        "defense",
        "defence",
        "missile",
        "missiles",
        "ceasefire",
        "cyberattack",
        "cyberattacks",
        "defaced",
        "security council",
    }
)
_TECH_KEYWORDS = frozenset(
    {
        "artificial intelligence",
        "openai",
        "gemini",
        "anthropic",
        "deepseek",
        "llm",
        "nvidia",
        "tsmc",
        "asml",
        "semiconductor",
        "semiconductors",
        "chip",
        "chips",
        "wafer",
        "foundry",
        "lithography",
        "cyber",
        "cybersecurity",
        "breach",
        "malware",
        "ransomware",
        "cloud",
        "datacenter",
        "data center",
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
        "interest rates",
        "central bank",
        "federal reserve",
        "ecb",
        "stocks",
        "equities",
        "treasury",
        "yields",
        "tariff",
        "tariffs",
        "gdp",
        "recession",
        "earnings",
        "revenue",
        "ipo",
        "merger",
        "acquisition",
        "currency",
        "forex",
        "bond",
        "bonds",
        "trade deficit",
        "private equity",
        "oil prices",
        "opec",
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

# Generic framing/competition tokens excluded when counting event-specific entity anchors
# so two distinct matches in the same league (e.g. two separate Premier League games) never
# merge solely because both mention "Premier League" or "Champions League".
_GENERIC_ENTITY_FRAMING = frozenset(
    {
        "premier",
        "league",
        "champions",
        "formula",
        "grand",
        "prix",
        "serie",
        "bundesliga",
        "laliga",
        "football",
        "soccer",
        "basketball",
        "cricket",
        "tennis",
        "match",
        "game",
        "season",
        "title",
        "race",
        "round",
        "final",
        "finals",
        "playoff",
        "playoffs",
        "test",
        "series",
        "boxing",
        "standings",
        "table",
        "points",
        "score",
        "scores",
        "paddock",
        "rumour",
        "rumours",
        "rumor",
        "rumors",
        "transfer",
        "trade",
        "coach",
        "manager",
        "player",
        "players",
        "club",
        "team",
        "minister",
        "ministers",
        "official",
        "officials",
        "leader",
        "leaders",
        "president",
        "country",
        "countries",
        "global",
        "national",
        "international",
        "market",
        "markets",
        "business",
        "economy",
        "economic",
        "policy",
        "breaking",
        "update",
        "review",
        "debate",
        "debates",
        "weigh",
        "weighs",
        "warn",
        "warns",
        "warned",
        "announce",
        "announces",
        "announced",
    }
)

_RU_UA_THEATRE_RE = re.compile(
    r"\b(?:russia|russian|ukraine|ukrainian|kyiv|kiev|moscow|kremlin|zelensky|zelenskyy|putin|donbas|crimea|kharkiv|odesa|zaporizhzhia)\b",
    re.IGNORECASE,
)
_REGION_THEATRE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("RU_UA", _RU_UA_THEATRE_RE),
    (
        "ME",
        re.compile(
            r"\b(?:israel|israeli|palestine|palestinian|gaza|west bank|tehran|iran|iranian|saudi|riyadh|uae|dubai|abu dhabi|qatar|doha|bahrain|manama|yemen|houthi|houthis|iraq|baghdad|turkey|turkish|ankara|istanbul|azerbaijan|baku|red sea)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "LATAM",
        re.compile(
            r"\b(?:brazil|brazilian|brasilia|argentina|argentine|buenos aires|milei|venezuela|venezuelan|caracas|uruguay|montevideo|cuba|cuban|havana|colombia|bogota|mexico|chile|peru)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "AF",
        re.compile(
            r"\b(?:south africa|johannesburg|pretoria|cape town|sudan|sudanese|khartoum|darfur|ethiopia|ethiopian|addis ababa|nigeria|kenya|african union|sahel)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "CA",
        re.compile(r"\b(?:canada|canadian|ottawa|toronto|montreal|vancouver)\b", re.IGNORECASE),
    ),
    (
        "AU",
        re.compile(r"\b(?:australia|australian|canberra|sydney|melbourne)\b", re.IGNORECASE),
    ),
    (
        "SG",
        re.compile(r"\b(?:singapore|singaporean|mas|changi)\b", re.IGNORECASE),
    ),
    (
        "TW",
        re.compile(r"\b(?:taiwan|taiwanese|taipei|tsmc)\b", re.IGNORECASE),
    ),
    (
        "KR",
        re.compile(r"\b(?:south korea|korean|seoul|pyongyang)\b", re.IGNORECASE),
    ),
    (
        "CN",
        re.compile(r"\b(?:china|chinese|beijing|shanghai|shenzhen|hong kong)\b", re.IGNORECASE),
    ),
    (
        "IN",
        re.compile(r"\b(?:india|indian|new delhi|mumbai|bengaluru|rbi|modi)\b", re.IGNORECASE),
    ),
    (
        "SA",
        re.compile(r"\b(?:pakistan|pakistani|islamabad|karachi|afghanistan|afghan|kabul)\b", re.IGNORECASE),
    ),
    (
        "SEA",
        re.compile(r"\b(?:indonesia|indonesian|jakarta|myanmar|yangon|asean|malaysia|vietnam|thailand|philippines)\b", re.IGNORECASE),
    ),
    (
        "US",
        re.compile(
            r"\b(?:united states|u\.s\.|us\b|white house|washington|pentagon|congress|senate|federal reserve|wall street|trump|biden|supreme court)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "EU",
        re.compile(
            r"\b(?:european union|\beu\b|brussels|eurozone|ecb|germany|berlin|france|paris|spain|madrid|italy|rome|hungary|budapest|poland|warsaw)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "UK",
        re.compile(
            r"\b(?:united kingdom|\buk\b|britain|british|london|westminster|downing street|bank of england)\b",
            re.IGNORECASE,
        ),
    ),
)

_REGION_ALIASES: dict[str, str] = {
    "US": "US",
    "USA": "US",
    "UNITED STATES": "US",
    "RU": "RU_UA",
    "UA": "RU_UA",
    "RU_UA": "RU_UA",
    "RUSSIA": "RU_UA",
    "UKRAINE": "RU_UA",
    "RUSSIA/UKRAINE": "RU_UA",
    "UK": "UK",
    "GB": "UK",
    "BRITAIN": "UK",
    "UNITED KINGDOM": "UK",
    "EU": "EU",
    "EUROPE": "EU",
    "ES": "EU",
    "SPAIN": "EU",
    "HU": "EU",
    "HUNGARY": "EU",
    "SG": "SG",
    "SINGAPORE": "SG",
    "TW": "TW",
    "TAIWAN": "TW",
    "KR": "KR",
    "SOUTH KOREA": "KR",
    "KOREA": "KR",
    "CN": "CN",
    "CHINA": "CN",
    "IN": "IN",
    "INDIA": "IN",
    "ME": "ME",
    "MENA": "ME",
    "MIDDLE EAST": "ME",
    "ISRAEL": "ME",
    "PALESTINE": "ME",
    "IRAN": "ME",
    "SAUDI ARABIA": "ME",
    "UAE": "ME",
    "QATAR": "ME",
    "BAHRAIN": "ME",
    "YEMEN": "ME",
    "IRAQ": "ME",
    "TURKEY": "ME",
    "AZERBAIJAN": "ME",
    "SA": "SA",
    "SOUTH ASIA": "SA",
    "PAKISTAN": "SA",
    "AFGHANISTAN": "SA",
    "SEA": "SEA",
    "SE ASIA": "SEA",
    "SOUTHEAST ASIA": "SEA",
    "INDONESIA": "SEA",
    "MYANMAR": "SEA",
    "AF": "AF",
    "AFRICA": "AF",
    "SOUTH AFRICA": "AF",
    "SUDAN": "AF",
    "ETHIOPIA": "AF",
    "LATAM": "LATAM",
    "LATIN AMERICA": "LATAM",
    "BRAZIL": "LATAM",
    "ARGENTINA": "LATAM",
    "VENEZUELA": "LATAM",
    "URUGUAY": "LATAM",
    "CUBA": "LATAM",
    "CA": "CA",
    "CANADA": "CA",
    "AU": "AU",
    "AUSTRALIA": "AU",
    "GLOBAL": "GLOBAL",
}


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
    topic_radar: bool = False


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
    """Parse Open RSS tables (Tables 1, 3, 4) and YouTube Topic Radar table (Table 2) from sources_rss.md."""
    text = md_path.read_text(encoding="utf-8")
    sources: list[SourceRecord] = []
    section: str | None = None

    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("## Table 2"):
            section = "youtube_rss"
            continue
        if stripped.startswith("## Table "):
            section = "rss"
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
            topic_radar = False
        elif section == "youtube_rss" and len(cols) >= 6:
            outlet, region, _channel, feed_url, bias_str, domains_str = cols[:6]
            paywalled = True
            topic_radar = True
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
                topic_radar=topic_radar,
            )
        )

    return sources


def extract_open_rss_text(url: str, fallback_summary: str) -> str:
    """Fetch clean article text with trafilatura on open RSS only, preserving longer RSS content if page extraction truncates."""
    clean_fallback = strip_html_text(fallback_summary)
    if trafilatura is None:
        return clean_fallback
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
                clean_extracted = strip_html_text(extracted)
                if word_count(clean_extracted) >= word_count(clean_fallback):
                    return clean_extracted
                if clean_extracted and clean_extracted.lower() not in clean_fallback.lower():
                    return f"{clean_fallback} {clean_extracted}".strip()
    except Exception:
        pass
    return clean_fallback


def word_count(text: str) -> int:
    return len(re.findall(r"\b\w+\b", text))


def split_into_chunks(
    source_prefix: str,
    title: str,
    body_text: str,
    source_url: str,
    *,
    max_chunks: int = 6,
) -> list[dict[str, str]]:
    """Split extracted article text into 1-6 clean sentence passages (`S1`..`S6`)."""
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
                "text": lead[:460],
                "source_url": source_url,
            }
        ]

    passages: list[str] = []
    current = f"{clean_title}. {sentences[0]}".strip() if clean_title else sentences[0]
    for sent in sentences[1:]:
        if len(current) + 1 + len(sent) <= 420:
            current = f"{current} {sent}"
        else:
            passages.append(current[:480])
            current = sent
            if len(passages) >= max_chunks - 1:
                break
    if current and len(passages) < max_chunks:
        passages.append(current[:480])

    return [
        {
            "chunk_id": f"{source_prefix}:S{idx}",
            "text": passage,
            "source_url": source_url,
        }
        for idx, passage in enumerate(passages[:max_chunks], start=1)
    ]


def is_topic_radar_item(item: Mapping[str, Any]) -> bool:
    """True when an item comes from a YouTube Topic Radar feed (non-citable, discovery only)."""
    return bool(item.get("topic_radar")) or item.get("feed_type") == "youtube_rss"


def _extract_entry_feed_summary(entry: Mapping[str, Any]) -> str:
    """Combine RSS summary/description with optional feedparser content:encoded blocks."""
    parts: list[str] = []
    raw_sum = strip_html_text(str(entry.get("summary") or entry.get("description") or ""))
    if raw_sum:
        parts.append(raw_sum)
    raw_content = entry.get("content")
    if isinstance(raw_content, list):
        for block in raw_content:
            if isinstance(block, Mapping) and block.get("value"):
                cleaned_block = strip_html_text(str(block["value"]))
                if cleaned_block and cleaned_block not in parts:
                    parts.append(cleaned_block)
    if not parts:
        return ""
    return max(parts, key=len)


def _fetch_single_source_raw(
    source: SourceRecord,
    max_per_feed: int,
    now_utc: datetime,
) -> tuple[SourceRecord, list[dict[str, Any]], dict[str, int], list[dict[str, str]], str | None]:
    stats = {
        "fetched": 0,
        "stale_dropped": 0,
        "stubs_dropped": 0,
    }
    sports_drops: list[dict[str, str]] = []
    is_table3_sports_source = bool(source.domains) and all(
        re.sub(r"\(.*?\)", "", d).strip().lower() in _SPORTS_SUBDOMAINS
        for d in source.domains
        if d.strip()
    )
    if feedparser is None:
        return source, [], stats, sports_drops, None

    try:
        parsed = feedparser.parse(source.feed_url, agent=USER_AGENT)
        entries = list(getattr(parsed, "entries", []))[:max_per_feed]
        candidates: list[dict[str, Any]] = []

        for seq, entry in enumerate(entries, start=1):
            stats["fetched"] += 1
            raw_link = str(entry.get("link") or "").strip()
            if not raw_link:
                continue

            title = strip_html_text(str(entry.get("title") or ""))
            published_raw = str(entry.get("published") or entry.get("updated") or "").strip()
            if not is_within_recency_window(published_raw, now_utc):
                stats["stale_dropped"] += 1
                if is_table3_sports_source:
                    sports_drops.append(
                        {
                            "outlet": source.outlet,
                            "title": title[:110],
                            "reason": "ingest_stale_7d",
                            "detail": f"Published outside {RECENCY_WINDOW_DAYS}d window ({published_raw or 'unknown'}).",
                        }
                    )
                continue

            canonical = canonicalize_url(raw_link)
            digest = url_sha256(canonical)
            summary = _extract_entry_feed_summary(entry)
            if not title:
                continue

            parsed_dt = parse_published_datetime(published_raw)
            iso_published = parsed_dt.isoformat() if parsed_dt else now_utc.isoformat()
            source_prefix = f"{source.id}_{seq:02d}"

            if source.feed_type == "youtube_rss":
                # YouTube Topic Radars are strictly for topic discovery & angle scouting:
                # never scrape/reconstruct paywalled bodies and never create citable chunk IDs.
                clean_text = summary
                wc = word_count(f"{title} {clean_text}")
                if wc < 8:
                    stats["stubs_dropped"] += 1
                    continue
                chunks: list[dict[str, str]] = []
            else:
                clean_text = extract_open_rss_text(canonical, summary)
                wc = word_count(clean_text)
                if wc < MIN_WORD_COUNT:
                    stats["stubs_dropped"] += 1
                    if is_table3_sports_source:
                        sports_drops.append(
                            {
                                "outlet": source.outlet,
                                "title": title[:110],
                                "reason": "ingest_stub_under_250w",
                                "detail": f"Extracted {wc} words (< {MIN_WORD_COUNT}w gate).",
                            }
                        )
                    continue
                chunks = split_into_chunks(source_prefix, title, clean_text, canonical)

            candidates.append(
                {
                    "source_id": source_prefix,
                    "outlet": source.outlet,
                    "region": source.region,
                    "bias_prior": source.bias_prior,
                    "feed_type": source.feed_type,
                    "paywalled": source.paywalled,
                    "topic_radar": source.topic_radar or source.feed_type == "youtube_rss",
                    "canonical_url": canonical,
                    "source_url": canonical,
                    "url": canonical,
                    "url_hash": digest,
                    "title": title,
                    "summary": (summary or clean_text)[:520],
                    "word_count": wc,
                    "published_at": iso_published,
                    "domains": source.domains,
                    "chunk_ids": [c["chunk_id"] for c in chunks],
                    "chunks": chunks,
                }
            )
        return source, candidates, stats, sports_drops, None
    except Exception as exc:
        if is_table3_sports_source:
            sports_drops.append(
                {
                    "outlet": source.outlet,
                    "title": "<feed_fetch_error>",
                    "reason": "ingest_feed_error",
                    "detail": str(exc)[:140],
                }
            )
        return source, [], stats, sports_drops, str(exc)


def _normalize_token_stem(low: str) -> str:
    if len(low) >= 6 and low.endswith("s") and not low.endswith(("ss", "us", "is", "as")):
        return low[:-1]
    return low


def extract_salient_tokens(text: str) -> set[str]:
    """Extract lowercase content words (>= 4 chars or uppercase acronyms, non-stopword)."""
    tokens = re.findall(r"[A-Za-z][A-Za-z0-9'-]{1,}", text)
    salient: set[str] = set()
    for tok in tokens:
        low = tok.lower().strip("'-")
        if len(low) >= 4 and low not in _STOPWORDS:
            salient.add(_normalize_token_stem(low))
        elif tok.isupper() and len(tok) >= 2 and low not in _STOPWORDS:
            # Preserve acronyms like AI, EU, UK, US, UN, IMF, MAS, TSMC, UCL, NBA, F1
            salient.add(low)
    return salient


def extract_entity_anchors(text: str) -> set[str]:
    """Extract specific event entity anchors, excluding generic competition/news framing words."""
    return {
        tok
        for tok in extract_salient_tokens(text)
        if tok not in _GENERIC_ENTITY_FRAMING
    }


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


def compute_text_cosine_matrix(
    texts: Sequence[str],
    *,
    use_embeddings: bool = True,
) -> list[list[float]]:
    """Compute pairwise cosine similarity matrix across arbitrary texts via all-MiniLM-L6-v2 (or TF-IDF fallback)."""
    n = len(texts)
    if n == 0:
        return []
    clean_texts = [str(t or "").strip() for t in texts]

    if use_embeddings and n >= 2:
        try:
            from sentence_transformers import SentenceTransformer  # type: ignore[import-untyped]

            model = SentenceTransformer(EMBEDDING_MODEL_NAME)
            emb = model.encode(clean_texts, normalize_embeddings=True, show_progress_bar=False)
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

    vecs = _compute_tfidf_vectors(clean_texts)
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


def _pairwise_cosine_matrix(
    items: list[dict[str, Any]],
    *,
    use_embeddings: bool = True,
) -> list[list[float]]:
    texts = [
        f"{it.get('title', '')}. {str(it.get('summary', ''))[:300]}".strip()
        for it in items
    ]
    return compute_text_cosine_matrix(texts, use_embeddings=use_embeddings)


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


def is_dedicated_sports_item(item: Mapping[str, Any]) -> bool:
    """True when an item comes from a dedicated Sports RSS feed (Table 3)."""
    raw_domains = [
        re.sub(r"\(.*?\)", "", str(d)).strip().lower()
        for d in item.get("domains", [])
        if str(d).strip()
    ]
    return bool(raw_domains) and all(d in _SPORTS_SUBDOMAINS for d in raw_domains)


_VERIFIED_SPORTS_OUTLET_PREFIXES = (
    "bbc sport",
    "sky sports",
    "espn",
    "the guardian — ",
    "cbs sports",
    "yahoo sports",
    "the athletic",
    "formula 1 official",
    "autosport",
)


def _has_strict_word_phrase(text: str, phrase: str) -> bool:
    """Match a keyword/phrase on strict non-hyphenated word boundaries (so 'right-winger' never matches 'winger')."""
    return bool(
        re.search(rf"(?<![a-z0-9-]){re.escape(phrase)}(?![a-z0-9-])", text)
    )


def is_verified_table3_sports_item(item: Mapping[str, Any]) -> bool:
    """True when an item comes from a verified Table 3 dedicated sports desk."""
    if is_topic_radar_item(item) or not is_dedicated_sports_item(item):
        return False
    outlet_low = str(item.get("outlet") or "").strip().lower()
    return outlet_low.startswith(_VERIFIED_SPORTS_OUTLET_PREFIXES)


def infer_sports_subtags(items: Sequence[Mapping[str, Any]], text: str = "") -> list[str]:
    """Infer specific sport/league tags strictly from verified Table 3 sports feeds or explicit word-boundary sports context."""
    combined = (
        text
        + " "
        + " ".join(
            f"{it.get('title', '')} {str(it.get('summary', ''))[:180]}" for it in items
        )
    ).lower()

    from_verified_sports_feed = bool(items) and any(
        is_verified_table3_sports_item(it) for it in items
    )

    if not from_verified_sports_feed:
        # Never infer sports/football subtags on non-Table-3 geopolitics/cyber/tech stories
        geo_or_tech_hits = sum(
            1
            for kw in (*_GEOPOLITICS_KEYWORDS, *_TECH_KEYWORDS)
            if _has_strict_word_phrase(combined, kw)
        )
        sport_hits = sum(
            1 for kw in _SPORTS_KEYWORDS if _has_strict_word_phrase(combined, kw)
        )
        if geo_or_tech_hits > 0 and geo_or_tech_hits >= sport_hits:
            return []

    matched: list[str] = []
    for label, patterns in _SPORTS_SUBTAG_PATTERNS:
        hit_count = sum(1 for pat in patterns if _has_strict_word_phrase(combined, pat))
        if hit_count == 0:
            continue
        if not from_verified_sports_feed and label in ({"Football"} | _FOOTBALL_LEAGUE_LABELS):
            has_explicit_comp = any(
                _has_strict_word_phrase(combined, comp)
                for comp in _EXPLICIT_FOOTBALL_COMPETITIONS
            )
            # Non-Table-3 articles require explicit competition/football word-boundary context (or 2+ distinct club matches)
            if not has_explicit_comp and hit_count < 2:
                continue
        if label not in matched:
            matched.append(label)

    # Ensure every matched European football league also carries the canonical "Football" tag
    if any(lbl in _FOOTBALL_LEAGUE_LABELS for lbl in matched) and "Football" not in matched:
        matched.append("Football")
    return matched


def is_verified_sports_fallback_item(item: Mapping[str, Any]) -> bool:
    """True strictly for open-RSS verified dedicated sports desks (Table 3) covering PL/top European football, NBA, F1, Cricket, or Tennis."""
    if not is_verified_table3_sports_item(item) or not item.get("chunk_ids"):
        return False

    raw_domains = {
        re.sub(r"\(.*?\)", "", str(d)).strip().lower()
        for d in item.get("domains", [])
        if str(d).strip()
    }
    if raw_domains & _VERIFIED_SPORTS_FALLBACK_BEATS:
        return True

    inferred = {tag.lower() for tag in infer_sports_subtags([item])}
    return bool(inferred & _VERIFIED_SPORTS_FALLBACK_BEATS)


def classify_cluster_lane(
    items: Sequence[Mapping[str, Any]],
    headline_candidates: Sequence[str] | None = None,
    primary_domains: Sequence[str] | None = None,
) -> str:
    """Classify a cluster into its editorial lane bucket:
    'sports', 'tech', 'markets', 'geopolitics', 'climate', 'culture', or 'current_affairs'.
    NEVER defaults unknown/ambiguous stories to 'geopolitics' — fallback is 'current_affairs'.
    """
    verified_sports_majority = bool(items) and (
        sum(1 for it in items if is_verified_table3_sports_item(it)) * 2 >= len(items)
    )
    dedicated_sports_majority = bool(items) and (
        sum(1 for it in items if is_dedicated_sports_item(it)) * 2 >= len(items)
    )

    headlines_list = [str(h).strip() for h in (headline_candidates or []) if str(h).strip()]
    lead_headline = headlines_list[0] if headlines_list else (
        str(items[0].get("title") or "").strip() if items else ""
    )
    summary_text = " ".join(
        headlines_list[1:4]
        + [f"{it.get('title', '')} {str(it.get('summary', ''))[:180]}" for it in items[:4]]
    ).strip()

    if primary_domains:
        lowered = [
            re.sub(r"\(.*?\)", "", str(d)).strip().lower()
            for d in primary_domains
            if str(d).strip()
        ]
        non_sports_domains = {
            "geopolitics",
            "defense",
            "defence",
            "policy",
            "diplomacy",
            "security",
            "energy",
            "ai",
            "technology",
            "tech",
            "semiconductors/chips",
            "chips",
            "semiconductors",
            "cybersecurity",
            "cloud",
            "markets",
            "business",
            "business & markets",
            "macroeconomics",
            "macro",
            "trade",
            "economy",
            "climate & science",
            "climate",
            "science",
            "culture & entertainment",
            "culture",
            "entertainment",
            "current affairs",
        }
        has_non_sports_primary = any(d in non_sports_domains for d in lowered)
        if any(d in _SPORTS_SUBDOMAINS for d in lowered) and (
            verified_sports_majority
            or dedicated_sports_majority
            or not has_non_sports_primary
            or (lowered and lowered[0] in _SPORTS_SUBDOMAINS)
        ):
            return "sports"

        for dom in lowered:
            if dom in {"climate & science", "climate", "science"}:
                return "climate"
            if dom in {"culture & entertainment", "culture", "entertainment"}:
                return "culture"
            if dom in {"current affairs", "current_affairs"}:
                return "current_affairs"
            if dom in {
                "ai",
                "technology",
                "tech",
                "semiconductors/chips",
                "chips",
                "semiconductors",
                "cybersecurity",
                "cloud",
            }:
                # Only allow Geopolitics to precede Tech when headline/items satisfy the Negative Geopolitics Rule
                if "geopolitics" in lowered and lowered.index("geopolitics") < lowered.index(dom):
                    det_check = classify_lane_deterministic(
                        headline=lead_headline,
                        summary=summary_text,
                        items=items,
                    )
                    if det_check.primary_lane is PrimaryLane.GEOPOLITICS:
                        return "geopolitics"
                return "tech"
            if dom in {
                "business & markets",
                "markets",
                "business",
                "macroeconomics",
                "macro",
                "trade",
                "economy",
            }:
                return "markets"
            if dom in {"geopolitics", "defense", "defence", "diplomacy", "security"}:
                # Enforce Negative Geopolitics Rule when text is available
                if lead_headline or summary_text:
                    det_check = classify_lane_deterministic(
                        headline=lead_headline,
                        summary=summary_text,
                        items=items,
                    )
                    if det_check.primary_lane is not PrimaryLane.GEOPOLITICS and det_check.primary_lane is not DEFAULT_PRIMARY_LANE:
                        return primary_lane_to_quota_bucket(det_check.primary_lane)
                    if not det_check.is_state_geopolitics and det_check.primary_lane is DEFAULT_PRIMARY_LANE:
                        return "current_affairs"
                return "geopolitics"

    if verified_sports_majority or dedicated_sports_majority:
        return "sports"

    text = " ".join(
        headlines_list
        if headlines_list
        else [f"{it.get('title', '')} {str(it.get('summary', ''))[:160]}" for it in items]
    ).lower()

    def _hits(keywords: frozenset[str]) -> int:
        return sum(1 for kw in keywords if _has_strict_word_phrase(text, kw))

    s_hits = _hits(_SPORTS_KEYWORDS)
    strong_sport = _hits(_STRONG_SPORTS_PHRASES) >= 1
    g_hits = _hits(_GEOPOLITICS_KEYWORDS)
    t_hits = _hits(_TECH_KEYWORDS)
    m_hits = _hits(_MARKETS_KEYWORDS)

    if (
        (s_hits >= 2 or (strong_sport and s_hits >= 1))
        and s_hits > g_hits
        and s_hits > t_hits
        and s_hits > m_hits
    ):
        return "sports"

    det = classify_lane_deterministic(
        headline=lead_headline,
        summary=summary_text,
        items=items,
        verified_sports=(verified_sports_majority or dedicated_sports_majority),
    )
    return primary_lane_to_quota_bucket(det.primary_lane)


def derive_cluster_domains(items: Sequence[Mapping[str, Any]], lane: str) -> list[str]:
    """Derive clean domains so general outlets' feed-level 'Geopolitics' or 'Sports' tags never contaminate unrelated stories."""
    bucket = primary_lane_to_quota_bucket(lane)
    if bucket == "sports":
        sub_domains: list[str] = ["Sports"]
        for it in items:
            if is_dedicated_sports_item(it):
                for d in it.get("domains", []):
                    clean_d = str(d).strip()
                    if clean_d and clean_d not in sub_domains:
                        sub_domains.append(clean_d)
        for tag in infer_sports_subtags(items):
            if tag not in sub_domains:
                sub_domains.append(tag)
        return sub_domains

    canonical_primary = quota_bucket_to_primary_lane(bucket)
    collected: list[str] = [canonical_primary.value]
    geo_restricted = {"geopolitics", "diplomacy", "defense", "defence"}

    for it in items:
        if is_topic_radar_item(it) and any(not is_topic_radar_item(x) for x in items):
            continue
        for d in it.get("domains", []):
            clean_d = re.sub(r"\s*\(.*?\)", "", str(d)).strip()
            low_d = clean_d.lower()
            if not clean_d or low_d in _SPORTS_SUBDOMAINS:
                continue
            # Never inherit feed-level 'Geopolitics' onto non-Geopolitics clusters
            if canonical_primary is not PrimaryLane.GEOPOLITICS and low_d in geo_restricted:
                continue
            # Only inherit feed domains aligned with the cluster's primary lane
            if canonical_primary in {
                PrimaryLane.CLIMATE_SCIENCE,
                PrimaryLane.CULTURE_ENTERTAINMENT,
                PrimaryLane.CURRENT_AFFAIRS,
            }:
                continue
            if all(existing.lower() != low_d for existing in collected):
                collected.append(clean_d)
    return collected[:5] or [DEFAULT_PRIMARY_LANE.value]


def normalize_region_code(raw_region: str | None) -> str:
    cleaned = str(raw_region or "").strip().rstrip("*").upper()
    if not cleaned:
        return "GLOBAL"
    return _REGION_ALIASES.get(cleaned, cleaned)


def infer_primary_story_region(
    cluster: Mapping[str, Any],
    primary_regions: Sequence[str] | None = None,
) -> str:
    """Infer the primary subject region of a cluster (e.g. 'US', 'RU_UA', 'ME', 'LATAM', 'AF', 'SG', 'IN') so per-region caps stop US or Russia/Ukraine flooding."""
    headlines = list(cluster.get("headline_candidates") or [])
    items = list(cluster.get("items") or [])
    lead_text = " ".join(
        headlines[:4]
        + [
            f"{it.get('title', '')} {str(it.get('summary', ''))[:160]}"
            for it in items[:4]
        ]
    ).strip()

    # Always classify Russia/Ukraine war stories into RU_UA even when reported by UK/EU/US outlets
    if lead_text and _RU_UA_THEATRE_RE.search(lead_text):
        return "RU_UA"

    if primary_regions:
        for reg in primary_regions:
            norm = normalize_region_code(reg)
            if norm != "GLOBAL":
                # Check if UK/EU/US outlet region masks a specific global theatre in the headline
                for theatre_code, pattern in _REGION_THEATRE_PATTERNS:
                    if theatre_code not in {"US", "UK", "EU"} and lead_text and pattern.search(lead_text):
                        return theatre_code
                return norm

    if lead_text:
        for theatre_code, pattern in _REGION_THEATRE_PATTERNS:
            if pattern.search(lead_text):
                return theatre_code

    for reg in cluster.get("regions") or []:
        norm = normalize_region_code(str(reg))
        if norm != "GLOBAL":
            return norm

    for it in items:
        norm = normalize_region_code(str(it.get("region") or ""))
        if norm != "GLOBAL":
            return norm

    return "GLOBAL"


def cluster_representation_text(cluster: Mapping[str, Any]) -> str:
    """Build combined title + lead summary text for cluster-level cosine deduplication."""
    headlines = [str(h).strip() for h in (cluster.get("headline_candidates") or []) if str(h).strip()]
    items = list(cluster.get("items") or [])
    if not headlines and items:
        headlines = [str(it.get("title") or "").strip() for it in items[:3] if str(it.get("title") or "").strip()]
    summaries = [
        str(it.get("summary") or "").strip()[:220]
        for it in items[:3]
        if str(it.get("summary") or "").strip()
    ]
    return ". ".join([*headlines[:3], *summaries[:2]]).strip()


def clusters_are_duplicate_event(
    cluster_a: Mapping[str, Any],
    cluster_b: Mapping[str, Any],
    *,
    cosine_sim: float | None = None,
    cosine_threshold: float = CLUSTER_MERGE_COSINE,
) -> bool:
    """Return True if two clusters cover the same breaking news event (cosine > 0.72 or overlapping top salient entities)."""
    if cosine_sim is not None and cosine_sim > cosine_threshold:
        return True

    text_a = " ".join((cluster_a.get("headline_candidates") or [])[:3]) or cluster_representation_text(cluster_a)
    text_b = " ".join((cluster_b.get("headline_candidates") or [])[:3]) or cluster_representation_text(cluster_b)

    anchors_a = extract_entity_anchors(text_a)
    anchors_b = extract_entity_anchors(text_b)
    if not anchors_a or not anchors_b:
        return False

    shared = anchors_a & anchors_b
    smaller = min(len(anchors_a), len(anchors_b))
    union = len(anchors_a | anchors_b)
    overlap_coeff = len(shared) / max(1, smaller)
    jaccard = len(shared) / max(1, union)

    if len(shared) >= 2 and overlap_coeff >= 0.48:
        return True
    if len(shared) >= 3 and jaccard >= 0.34:
        return True
    return False


def _merge_two_cluster_dicts(
    primary: dict[str, Any],
    secondary: Mapping[str, Any],
) -> dict[str, Any]:
    """Absorb non-duplicate outlet items, headlines, regions, and radar angles from secondary into primary."""
    merged = dict(primary)
    primary_items = list(primary.get("items") or [])
    seen_outlets = {str(it.get("outlet") or "") for it in primary_items if it.get("outlet")}
    seen_urls = {
        str(it.get("canonical_url") or it.get("url") or "")
        for it in primary_items
        if it.get("canonical_url") or it.get("url")
    }

    radar_angles = list(primary.get("radar_angles") or [])
    for sec_angle in secondary.get("radar_angles") or []:
        if sec_angle not in radar_angles:
            radar_angles.append(sec_angle)

    for it in secondary.get("items") or []:
        if is_topic_radar_item(it):
            angle = f"{it.get('outlet', 'Radar')}: {it.get('title', '')}".strip(": ")
            if angle and angle not in radar_angles:
                radar_angles.append(angle)
            continue
        outlet = str(it.get("outlet") or "")
        url = str(it.get("canonical_url") or it.get("url") or "")
        if (outlet and outlet in seen_outlets) or (url and url in seen_urls):
            continue
        if len(primary_items) < MAX_ITEMS_PER_CLUSTER:
            primary_items.append(it)
            if outlet:
                seen_outlets.add(outlet)
            if url:
                seen_urls.add(url)

    headlines = list(
        dict.fromkeys(
            [
                *(primary.get("headline_candidates") or []),
                *(secondary.get("headline_candidates") or []),
                *(it.get("title", "") for it in primary_items if it.get("title")),
            ]
        )
    )[:5]
    citable_items = [it for it in primary_items if not is_topic_radar_item(it)] or primary_items
    regions = list(
        dict.fromkeys(
            it.get("region")
            for it in citable_items
            if it.get("region") and str(it.get("region")) != "GLOBAL"
        )
    ) or list(primary.get("regions") or ["GLOBAL"])
    lane = str(primary.get("lane") or classify_cluster_lane(citable_items, headlines))

    merged["items"] = primary_items
    merged["headline_candidates"] = headlines
    merged["regions"] = regions
    merged["domains"] = derive_cluster_domains(citable_items, lane)
    merged["item_count"] = len(citable_items)
    merged["outlet_count"] = len({it.get("outlet") for it in primary_items if it.get("outlet")})
    merged["mean_bias_prior"] = round(
        sum(float(it.get("bias_prior", 0.0)) for it in citable_items) / max(1, len(citable_items)),
        3,
    )
    if radar_angles:
        merged["radar_angles"] = radar_angles[:5]
    return merged


def merge_duplicate_clusters(
    clusters: Sequence[dict[str, Any]],
    *,
    cosine_threshold: float = CLUSTER_MERGE_COSINE,
    use_embeddings: bool = True,
) -> list[dict[str, Any]]:
    """Merge/deduplicate clusters sharing cosine similarity > 0.72 or overlapping top salient entities."""
    if len(clusters) <= 1:
        return [dict(c) for c in clusters]

    rep_texts = [cluster_representation_text(c) for c in clusters]
    head_texts = [
        " ".join((c.get("headline_candidates") or [])[:2]).strip() or rep_texts[idx]
        for idx, c in enumerate(clusters)
    ]
    rep_sim = compute_text_cosine_matrix(rep_texts, use_embeddings=use_embeddings)
    head_sim = compute_text_cosine_matrix(head_texts, use_embeddings=use_embeddings)

    merged_list: list[dict[str, Any]] = []
    kept_orig_indices: list[int] = []

    for idx, cand in enumerate(clusters):
        matched_pos: int | None = None
        for pos, orig_idx in enumerate(kept_orig_indices):
            best_cos = max(rep_sim[idx][orig_idx], head_sim[idx][orig_idx]) if use_embeddings else None
            # Under pure TF-IDF fallback (`use_embeddings=False`), lexical cosine >= 0.55 on multi-sentence representations is also an exact-event duplicate.
            if not use_embeddings and max(rep_sim[idx][orig_idx], head_sim[idx][orig_idx]) > cosine_threshold:
                best_cos = max(rep_sim[idx][orig_idx], head_sim[idx][orig_idx])
            if clusters_are_duplicate_event(
                merged_list[pos],
                cand,
                cosine_sim=best_cos,
                cosine_threshold=cosine_threshold,
            ):
                matched_pos = pos
                break

        if matched_pos is not None:
            merged_list[matched_pos] = _merge_two_cluster_dicts(merged_list[matched_pos], cand)
        else:
            merged_list.append(dict(cand))
            kept_orig_indices.append(idx)

    return merged_list


def select_domain_balanced_entries(
    ranked_entries: list[tuple[str, Any]],
    *,
    quotas: dict[str, int],
    max_total: int,
    entry_regions: Sequence[str] | None = None,
    max_per_region: int | None = None,
) -> list[Any]:
    """Reserve per-lane minimum slots first, then fill remaining capacity by overall rank while enforcing optional per-region caps."""
    selected: list[Any] = []
    selected_idx: set[int] = set()
    region_counts: dict[str, int] = {}
    lane_order = ("sports", "tech", "markets", "geopolitics")

    def _region_allowed(idx: int, entry_lane: str) -> bool:
        if entry_lane == "sports":
            return True
        if max_per_region is None or entry_regions is None or idx >= len(entry_regions):
            return True
        reg = entry_regions[idx]
        if not reg or reg == "GLOBAL":
            return True
        return region_counts.get(reg, 0) < max_per_region

    def _record(idx: int, entry_lane: str, payload: Any) -> None:
        selected.append(payload)
        selected_idx.add(idx)
        if entry_lane != "sports" and entry_regions is not None and idx < len(entry_regions):
            reg = entry_regions[idx]
            if reg and reg != "GLOBAL":
                region_counts[reg] = region_counts.get(reg, 0) + 1

    for lane in lane_order:
        quota = quotas.get(lane, 0)
        taken = 0
        for idx, (entry_lane, payload) in enumerate(ranked_entries):
            if taken >= quota or len(selected) >= max_total:
                break
            if idx in selected_idx or entry_lane != lane or not _region_allowed(idx, entry_lane):
                continue
            _record(idx, entry_lane, payload)
            taken += 1

    for idx, (entry_lane, payload) in enumerate(ranked_entries):
        if len(selected) >= max_total:
            break
        if idx not in selected_idx and _region_allowed(idx, entry_lane):
            _record(idx, entry_lane, payload)

    return selected


def _assemble_cluster_dict(
    cluster_items: list[dict[str, Any]],
    *,
    coherence: float,
    date_tag: str,
    seq: int,
    verified_sports_single_outlet: bool = False,
) -> dict[str, Any]:
    citable_items = [it for it in cluster_items if not is_topic_radar_item(it)]
    radar_items = [it for it in cluster_items if is_topic_radar_item(it)]
    active_items = citable_items or cluster_items

    headlines = [it["title"] for it in active_items[:5] if it.get("title")]
    lane = "sports" if verified_sports_single_outlet else classify_cluster_lane(active_items, headlines)
    primary_lane_label = quota_bucket_to_primary_lane(lane).value
    regions = list(
        dict.fromkeys(
            it["region"]
            for it in active_items
            if it.get("region") and str(it.get("region")) != "GLOBAL"
        )
    ) or ["GLOBAL"]
    domains = derive_cluster_domains(active_items, lane)
    mean_bias = round(
        sum(float(it.get("bias_prior", 0.0)) for it in active_items) / max(1, len(active_items)),
        3,
    )
    lead_slug = slugify(active_items[0].get("title", "story"))[:42].strip("_") or "story"
    primary_region = infer_primary_story_region(
        {"headline_candidates": headlines, "items": active_items, "regions": regions}
    )
    cluster_dict: dict[str, Any] = {
        "cluster_id": f"event_{date_tag}_{seq:02d}_{lead_slug}",
        "lane": lane,
        "primary_lane": primary_lane_label,
        "primary_region": primary_region,
        "regions": regions,
        "domains": domains,
        "headline_candidates": headlines,
        "item_count": len(active_items),
        "outlet_count": len({it["outlet"] for it in cluster_items if it.get("outlet")}),
        "open_rss_outlet_count": len({it["outlet"] for it in active_items if it.get("outlet")}),
        "coherence_cosine": round(coherence, 3),
        "mean_bias_prior": mean_bias,
        "verified_sports_single_outlet": verified_sports_single_outlet,
        # Store only citable open-RSS items in `items` so downstream Stage 1 & Stage 3
        # never cite or quote YouTube Topic Radar feeds as factual sources.
        "items": active_items,
    }
    if radar_items:
        cluster_dict["radar_angles"] = [
            f"{it.get('outlet', 'Radar')}: {it.get('title', '')}".strip(": ")
            for it in radar_items[:5]
            if it.get("title")
        ]
    return cluster_dict


def build_candidate_clusters(
    items: list[dict[str, Any]],
    *,
    use_embeddings: bool = True,
    sports_drop_sink: list[dict[str, str]] | None = None,
) -> list[dict[str, Any]]:
    """Cluster ingested articles into coherent event clusters with zero duplicate breaking events and dedicated per-lane slots."""
    if not items:
        return []

    date_tag = datetime.now(timezone.utc).strftime("%Y%m%d")

    if len(items) == 1:
        if is_verified_sports_fallback_item(items[0]):
            return [
                _assemble_cluster_dict(
                    [items[0]],
                    coherence=1.0,
                    date_tag=date_tag,
                    seq=1,
                    verified_sports_single_outlet=True,
                )
            ]
        return []

    sim_matrix = _pairwise_cosine_matrix(items, use_embeddings=use_embeddings)
    kept_indices, _ = deduplicate_near_identical_items(items, sim_matrix)
    kept_set = set(kept_indices)
    if sports_drop_sink is not None:
        for idx_all, it_all in enumerate(items):
            if idx_all not in kept_set and is_dedicated_sports_item(it_all):
                sports_drop_sink.append(
                    {
                        "outlet": str(it_all.get("outlet") or ""),
                        "title": str(it_all.get("title") or "")[:110],
                        "reason": "ingest_duplicate_cosine",
                        "detail": "Dropped near-identical >0.85 same-outlet or >0.96 wire sports repost.",
                    }
                )
    if not kept_indices:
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
        if not use_embeddings and sim >= 0.30 and shared >= 2:
            return True
        return False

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
            0 if is_topic_radar_item(items[i]) else 1,
            len(neighbor_outlets[i]),
            items[i].get("word_count", 0),
        ),
        reverse=True,
    )

    assigned: set[int] = set()
    prelim_clusters: list[dict[str, Any]] = []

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
        # Prefer open-RSS factual articles first, then higher similarity
        candidates.sort(
            key=lambda j: (
                0 if is_topic_radar_item(items[j]) else 1,
                sim_matrix[seed][j],
            ),
            reverse=True,
        )

        for cand in candidates:
            cand_outlet = items[cand]["outlet"]
            if cand_outlet in seen_outlets:
                continue
            mean_sim = sum(sim_matrix[m][cand] for m in members) / len(members)
            min_mean = EVENT_CLUSTER_MEAN_COSINE if use_embeddings else 0.26
            if mean_sim < min_mean:
                continue
            open_count = sum(1 for m in members if not is_topic_radar_item(items[m]))
            if not is_topic_radar_item(items[cand]) and open_count >= MAX_ITEMS_PER_CLUSTER:
                continue
            members.append(cand)
            seen_outlets.add(cand_outlet)
            if sum(1 for m in members if not is_topic_radar_item(items[m])) >= MAX_ITEMS_PER_CLUSTER:
                break

        open_members = [m for m in members if not is_topic_radar_item(items[m])]
        # Require 2+ total distinct outlets AND at least 1 open-text RSS article with citable chunks
        if len(seen_outlets) >= 2 and len(open_members) >= 1:
            assigned.update(members)
            # Absorb overflow articles on the same mega-event
            for extra_j in candidates:
                if extra_j not in assigned and sim_matrix[seed][extra_j] >= 0.54:
                    assigned.add(extra_j)
            pair_sims = [
                sim_matrix[a][b]
                for idx_a, a in enumerate(members)
                for b in members[idx_a + 1 :]
            ]
            avg_coh = sum(pair_sims) / max(1, len(pair_sims))
            prelim_clusters.append(
                _assemble_cluster_dict(
                    [items[m] for m in members],
                    coherence=avg_coh,
                    date_tag=date_tag,
                    seq=len(prelim_clusters) + 1,
                )
            )

    prelim_clusters.sort(
        key=lambda c: (
            int(c.get("outlet_count", 0)),
            int(c.get("open_rss_outlet_count", 0)),
            float(c.get("coherence_cosine", 0.0)),
        ),
        reverse=True,
    )

    # Deduplicate/merge sibling clusters covering the same breaking event (cosine > 0.72 or entity overlap)
    deduped_clusters = merge_duplicate_clusters(
        prelim_clusters,
        cosine_threshold=CLUSTER_MERGE_COSINE,
        use_embeddings=use_embeddings,
    )

    # 1-outlet fallback strictly for verified sports outlets (PL/La Liga/Serie A/Bundesliga/UCL, NBA, F1, Cricket, Tennis)
    # when multi-outlet clustering leaves fewer Sports candidates than the reserved Sports quota.
    sports_count = sum(1 for c in deduped_clusters if c.get("lane") == "sports")
    sports_needed = max(0, LANE_CANDIDATE_QUOTAS.get("sports", 6) - sports_count)
    if sports_needed > 0:
        unassigned_sports = [
            i
            for i in kept_indices
            if i not in assigned and is_verified_sports_fallback_item(items[i])
        ]
        unassigned_sports.sort(
            key=lambda i: int(items[i].get("word_count", 0)),
            reverse=True,
        )
        added_fallbacks: list[dict[str, Any]] = []
        for idx_s in unassigned_sports:
            if len(added_fallbacks) >= sports_needed:
                break
            cand_cluster = _assemble_cluster_dict(
                [items[idx_s]],
                coherence=1.0,
                date_tag=date_tag,
                seq=len(deduped_clusters) + len(added_fallbacks) + 1,
                verified_sports_single_outlet=True,
            )
            if any(
                clusters_are_duplicate_event(existing, cand_cluster)
                for existing in (*deduped_clusters, *added_fallbacks)
            ):
                if sports_drop_sink is not None:
                    sports_drop_sink.append(
                        {
                            "outlet": str(items[idx_s].get("outlet") or ""),
                            "title": str(items[idx_s].get("title") or "")[:110],
                            "reason": "ingest_merged_duplicate_event",
                            "detail": "Single-outlet Table 3 sports item matched an existing Sports event cluster.",
                        }
                    )
                continue
            added_fallbacks.append(cand_cluster)
            assigned.add(idx_s)

        if added_fallbacks:
            deduped_clusters = merge_duplicate_clusters(
                [*deduped_clusters, *added_fallbacks],
                cosine_threshold=CLUSTER_MERGE_COSINE,
                use_embeddings=use_embeddings,
            )

    if sports_drop_sink is not None:
        for idx_rem in kept_indices:
            if idx_rem in assigned:
                continue
            rem_item = items[idx_rem]
            if is_dedicated_sports_item(rem_item):
                reason_code = (
                    "ingest_sports_candidate_quota_full"
                    if is_verified_sports_fallback_item(rem_item)
                    else "ingest_unverified_single_outlet"
                )
                detail_msg = (
                    f"Verified 1-outlet Table 3 sports item exceeded reserved sports candidate quota ({LANE_CANDIDATE_QUOTAS.get('sports', 12)})."
                    if reason_code == "ingest_sports_candidate_quota_full"
                    else "Single-outlet sports item from non-Table-3 feed lacked 2nd outlet corroboration."
                )
                sports_drop_sink.append(
                    {
                        "outlet": str(rem_item.get("outlet") or ""),
                        "title": str(rem_item.get("title") or "")[:110],
                        "reason": reason_code,
                        "detail": detail_msg,
                    }
                )

    ranked_entries = [(str(c.get("lane") or "current_affairs"), c) for c in deduped_clusters]
    entry_regions = [str(c.get("primary_region") or "GLOBAL") for c in deduped_clusters]

    chosen_clusters = select_domain_balanced_entries(
        ranked_entries,
        quotas=LANE_CANDIDATE_QUOTAS,
        max_total=MAX_CANDIDATE_CLUSTERS,
        entry_regions=entry_regions,
        max_per_region=MAX_CANDIDATES_PER_PRIMARY_REGION,
    )
    if sports_drop_sink is not None:
        chosen_ids = {id(c) for c in chosen_clusters}
        for c_cand in deduped_clusters:
            if id(c_cand) not in chosen_ids and c_cand.get("lane") == "sports":
                lead_t = ((c_cand.get("headline_candidates") or ["<sports_cluster>"])[0])[:110]
                sports_drop_sink.append(
                    {
                        "outlet": f"{c_cand.get('outlet_count', 1)} outlet(s)",
                        "title": str(lead_t),
                        "reason": "ingest_crowded_out_max_candidate_clusters",
                        "detail": f"Sports cluster exceeded MAX_CANDIDATE_CLUSTERS={MAX_CANDIDATE_CLUSTERS}.",
                    }
                )

    final_clusters: list[dict[str, Any]] = []
    for seq, cluster in enumerate(chosen_clusters, start=1):
        updated = dict(cluster)
        lead_title = (
            (updated.get("headline_candidates") or ["story"])[0]
            if updated.get("headline_candidates")
            else "story"
        )
        lead_slug = slugify(str(lead_title))[:42].strip("_") or "story"
        updated["cluster_id"] = f"event_{date_tag}_{seq:02d}_{lead_slug}"
        final_clusters.append(updated)

    return final_clusters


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
    sports_drop_log: list[dict[str, str]] = []

    if not parse_only:
        with ThreadPoolExecutor(max_workers=10) as pool:
            futures = [
                pool.submit(_fetch_single_source_raw, src, max_per_feed, now_utc)
                for src in enabled_sources
            ]
            results = [fut.result() for fut in futures]

        for src, candidates, st, src_sports_drops, err in results:
            totals["fetched"] += st["fetched"]
            totals["stale_dropped"] += st["stale_dropped"]
            totals["stubs_dropped"] += st["stubs_dropped"]
            sports_drop_log.extend(src_sports_drops)
            if err:
                errors.append({"source": src.id, "error": err})
                continue
            for item in candidates:
                digest = item["url_hash"]
                if digest in seen_hashes:
                    totals["duplicates_dropped"] += 1
                    if is_dedicated_sports_item(item):
                        sports_drop_log.append(
                            {
                                "outlet": str(item.get("outlet") or ""),
                                "title": str(item.get("title") or "")[:110],
                                "reason": "ingest_duplicate_url",
                                "detail": "Exact canonical URL SHA-256 already ingested from another feed.",
                            }
                        )
                    continue
                seen_hashes.add(digest)
                all_items.append(item)

        if len(all_items) >= 2:
            sim_matrix = _pairwise_cosine_matrix(all_items, use_embeddings=True)
            kept_idx, near_dups = deduplicate_near_identical_items(all_items, sim_matrix)
            kept_idx_set = set(kept_idx)
            for idx_item, it_obj in enumerate(all_items):
                if idx_item not in kept_idx_set and is_dedicated_sports_item(it_obj):
                    sports_drop_log.append(
                        {
                            "outlet": str(it_obj.get("outlet") or ""),
                            "title": str(it_obj.get("title") or "")[:110],
                            "reason": "ingest_duplicate_cosine",
                            "detail": "Near-identical >0.85 same-outlet or >0.96 wire sports repost.",
                        }
                    )
            totals["duplicates_dropped"] += near_dups
            all_items = [all_items[i] for i in kept_idx]

        totals["kept"] = len(all_items)

    candidate_clusters = (
        []
        if parse_only
        else build_candidate_clusters(
            all_items,
            use_embeddings=True,
            sports_drop_sink=sports_drop_log,
        )
    )
    sports_candidates_count = sum(
        1 for c in candidate_clusters if c.get("lane") == "sports"
    )
    sports_drop_counts: dict[str, int] = {}
    for entry in sports_drop_log:
        r_key = entry.get("reason", "unknown")
        sports_drop_counts[r_key] = sports_drop_counts.get(r_key, 0) + 1

    payload = {
        "generated_at": now_utc.isoformat(),
        "dry_run": parse_only,
        "parse_only": parse_only,
        "min_word_count_open_rss": MIN_WORD_COUNT,
        "registry_summary": {
            "total_sources": len(sources),
            "enabled_sources": len(enabled_sources),
            "enabled_open_rss": sum(1 for s in enabled_sources if s.feed_type == "rss"),
            "enabled_youtube_radars": sum(1 for s in enabled_sources if s.feed_type == "youtube_rss"),
            "skipped_todo_verify": len(skipped_sources),
            "skipped_ids": [s.id for s in skipped_sources],
        },
        "ingest_stats": totals,
        "cluster_count": len(candidate_clusters),
        "sports_diagnostics": {
            "sports_candidate_clusters": sports_candidates_count,
            "sports_dropped_total": len(sports_drop_log),
            "sports_drop_reasons": sports_drop_counts,
            "sports_drop_log": sports_drop_log[:60],
        },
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
    sp_diag = result.get("sports_diagnostics", {})
    print(
        f"Done: {summary['enabled_sources']} enabled "
        f"({summary['enabled_open_rss']} open RSS + {summary['enabled_youtube_radars']} YouTube radars) / "
        f"{summary['skipped_todo_verify']} skipped (TODO_VERIFY_*), "
        f"{result['ingest_stats']['kept']} items kept -> "
        f"{result['cluster_count']} candidate event cluster(s) "
        f"(sports_candidates={sp_diag.get('sports_candidate_clusters', 0)}, "
        f"sports_drops={sp_diag.get('sports_drop_reasons', {})}) -> {OUTPUT_PATH}"
    )


if __name__ == "__main__":
    main()
