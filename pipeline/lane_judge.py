"""LLM-as-a-Judge Editorial Lane Classifier & Negative Geopolitics Gate for SPLTNEWS.

Routes lane classification strictly through ``lib/model_router.py`` (never
hardcoding model strings) and validates output against ``LaneClassification``:
  primary_lane in [
    "Sports",
    "Tech",
    "Business & Markets",
    "Geopolitics",
    "Climate & Science",
    "Culture & Entertainment",
    "Current Affairs",
  ]

Hard invariants:
1. Unknown or ambiguous stories NEVER default to "Geopolitics" — fallback is
   always "Current Affairs".
2. Negative Geopolitics Rule: "Geopolitics" is assigned ONLY for state-to-state
   diplomacy, military conflict, sovereign sanctions, international treaties, or
   national elections/foreign policy. Corporate earnings/M&A/scandals (Kering,
   Samsung SDI), domestic tech lawsuits/regulations (Snapchat), weather/climate
   events (El Niño), and film/entertainment releases (Dune: Part Three) are
   strictly routed to their non-Geopolitics lanes even when country codes or
   names (US, CN, EU, KR, China, U.S. States) appear.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Mapping, Sequence

from pydantic import ValidationError

from pipeline.models import (
    DEFAULT_PRIMARY_LANE,
    LaneClassification,
    PrimaryLane,
)

logger = logging.getLogger(__name__)

LANE_JUDGE_SYSTEM_PROMPT = """You are the Editorial Lane Judge for SPLTNEWS.
Classify ONE news story or event cluster into its single true primary_lane.

Allowed primary_lane values (pick EXACTLY ONE):
- "Sports"
- "Tech"
- "Business & Markets"
- "Geopolitics"
- "Climate & Science"
- "Culture & Entertainment"
- "Current Affairs"

HARD RULES (NON-NEGOTIABLE):
1. NEVER use "Geopolitics" as a catch-all or default fallback. If a story is
   ambiguous, domestic civic/social/legal news, or does not cleanly fit a
   specialist lane, set "primary_lane": "Current Affairs".
2. NEGATIVE GEOPOLITICS RULE:
   Assign "Geopolitics" ONLY when the primary event is state-to-state diplomacy,
   military conflict/war/defense operations, sovereign sanctions, international
   treaties/summits, or national elections/foreign policy (set
   "is_state_geopolitics": true ONLY in those cases; otherwise false).
   - Corporate earnings, M&A, joint ventures, executive scandals, retail/luxury/
     automotive/battery deals (e.g. Kering & Gucci executive customer-contempt
     footage; Samsung SDI acquiring Stellantis stake in a U.S. battery venture)
     MUST be "Business & Markets" (NOT "Geopolitics"), even if country names or
     codes (US, CN, EU, KR) appear.
   - Domestic tech lawsuits, state attorney-general settlements, youth-addiction
     platform litigation, consumer tech regulation, AI products, semiconductors,
     cybersecurity, or software (e.g. Snapchat parent $500M settlement with US
     states over teen addiction) MUST be "Tech" (NOT "Geopolitics").
   - Weather, El Nino / La Nina, climate change, extreme heat/floods/wildfires,
     emissions science, space, or medical/scientific research (e.g. Record El
     Nino and human-driven climate change driving extreme global weather) MUST
     be "Climate & Science" (NOT "Geopolitics").
   - Film, television, streaming, box office, music, gaming, fashion/costume
     controversies, arts, or celebrity/cultural releases (e.g. Dune: Part Three
     set for China release following costume controversy) MUST be
     "Culture & Entertainment" (NOT "Geopolitics"), even if China or foreign
     markets are mentioned.
   - Football/Premier League/Champions League, NBA basketball, Boxing Day/Test/
     IPL cricket, Formula 1 races & paddock rumours (e.g. Christian Horner),
     tennis, golf, and badminton MUST be "Sports".
3. Output STRICT JSON only with keys:
   {
     "primary_lane": one of the 7 exact strings above,
     "secondary_domains": string[] (0-3 clean sub-tags, NEVER include "Geopolitics" unless primary_lane is "Geopolitics"),
     "is_state_geopolitics": boolean,
     "rationale": string (max 35 words)
   }"""

LANE_JUDGE_USER_TEMPLATE = """Classify this story under the Negative Geopolitics Rule.

<story_input>
{{story_input_json}}
</story_input>

Return strict JSON matching the schema."""

_PRIMARY_LANE_BY_LOWER: dict[str, PrimaryLane] = {
    lane.value.lower(): lane for lane in PrimaryLane
}
_PRIMARY_LANE_ALIASES: dict[str, PrimaryLane] = {
    **_PRIMARY_LANE_BY_LOWER,
    "sports": PrimaryLane.SPORTS,
    "sport": PrimaryLane.SPORTS,
    "tech": PrimaryLane.TECH,
    "technology": PrimaryLane.TECH,
    "ai": PrimaryLane.TECH,
    "semiconductors": PrimaryLane.TECH,
    "semiconductors/chips": PrimaryLane.TECH,
    "chips": PrimaryLane.TECH,
    "business": PrimaryLane.BUSINESS_MARKETS,
    "markets": PrimaryLane.BUSINESS_MARKETS,
    "markets & economy": PrimaryLane.BUSINESS_MARKETS,
    "business & markets": PrimaryLane.BUSINESS_MARKETS,
    "macro": PrimaryLane.BUSINESS_MARKETS,
    "macroeconomics": PrimaryLane.BUSINESS_MARKETS,
    "economy": PrimaryLane.BUSINESS_MARKETS,
    "finance": PrimaryLane.BUSINESS_MARKETS,
    "geopolitics": PrimaryLane.GEOPOLITICS,
    "climate": PrimaryLane.CLIMATE_SCIENCE,
    "science": PrimaryLane.CLIMATE_SCIENCE,
    "climate & science": PrimaryLane.CLIMATE_SCIENCE,
    "culture": PrimaryLane.CULTURE_ENTERTAINMENT,
    "entertainment": PrimaryLane.CULTURE_ENTERTAINMENT,
    "culture & entertainment": PrimaryLane.CULTURE_ENTERTAINMENT,
    "current affairs": PrimaryLane.CURRENT_AFFAIRS,
    "current_affairs": PrimaryLane.CURRENT_AFFAIRS,
    "general": PrimaryLane.CURRENT_AFFAIRS,
    "world": PrimaryLane.CURRENT_AFFAIRS,
}

_LANE_TO_QUOTA_BUCKET: dict[PrimaryLane, str] = {
    PrimaryLane.SPORTS: "sports",
    PrimaryLane.TECH: "tech",
    PrimaryLane.BUSINESS_MARKETS: "markets",
    PrimaryLane.GEOPOLITICS: "geopolitics",
    PrimaryLane.CLIMATE_SCIENCE: "climate",
    PrimaryLane.CULTURE_ENTERTAINMENT: "culture",
    PrimaryLane.CURRENT_AFFAIRS: "current_affairs",
}

_QUOTA_BUCKET_TO_PRIMARY_LANE: dict[str, PrimaryLane] = {
    "sports": PrimaryLane.SPORTS,
    "tech": PrimaryLane.TECH,
    "markets": PrimaryLane.BUSINESS_MARKETS,
    "geopolitics": PrimaryLane.GEOPOLITICS,
    "climate": PrimaryLane.CLIMATE_SCIENCE,
    "culture": PrimaryLane.CULTURE_ENTERTAINMENT,
    "current_affairs": PrimaryLane.CURRENT_AFFAIRS,
}

_GEO_ONLY_DOMAIN_TOKENS = frozenset(
    {"geopolitics", "diplomacy", "defense", "defence"}
)

_SPORTS_SUBDOMAIN_TOKENS = frozenset(
    {
        "sports",
        "football",
        "soccer",
        "premier league",
        "la liga",
        "laliga",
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

# Deterministic Negative-Geopolitics keyword sets (strict word-boundary matched)
_STATE_GEOPOLITICS_ANCHORS = (
    "diplomacy",
    "diplomatic",
    "diplomat",
    "diplomats",
    "treaty",
    "ceasefire",
    "sanctions",
    "nato",
    "security council",
    "un security council",
    "united nations",
    "military",
    "missile",
    "missiles",
    "airstrike",
    "airstrikes",
    "strikes",
    "drone strike",
    "invasion",
    "troops",
    "warship",
    "blockade",
    "naval",
    "pentagon",
    "kremlin",
    "foreign minister",
    "foreign ministers",
    "foreign ministry",
    "prime minister",
    "pm",
    "parliament",
    "parliamentary",
    "national election",
    "presidential election",
    "general election",
    "coalition government",
    "conscription",
    "summit",
    "bilateral",
    "sovereignty",
    "annexation",
    "embassy",
    "g7",
    "g20",
    "asean summit",
    "african union",
    "wartime",
    "cyberattack",
    "cyberattacks",
)

_SPORTS_ANCHORS = (
    "premier league",
    "la liga",
    "laliga",
    "serie a",
    "bundesliga",
    "champions league",
    "europa league",
    "el clasico",
    "nba",
    "lakers",
    "celtics",
    "warriors",
    "knicks",
    "nuggets",
    "cavaliers",
    "mavericks",
    "thunder",
    "bucks",
    "timberwolves",
    "formula 1",
    "formula one",
    "f1",
    "grand prix",
    "paddock",
    "autosport",
    "christian horner",
    "horner",
    "red bull racing",
    "verstappen",
    "hamilton",
    "leclerc",
    "norris",
    "ferrari",
    "mclaren",
    "toto wolff",
    "adrian newey",
    "team principal",
    "cricket",
    "boxing day test",
    "test match",
    "test series",
    "melbourne cricket ground",
    "border-gavaskar",
    "the ashes",
    "wicket",
    "innings",
    "espncricinfo",
    "ipl",
    "bcci",
    "bumrah",
    "kohli",
    "arsenal",
    "liverpool",
    "manchester city",
    "manchester united",
    "chelsea",
    "tottenham",
    "real madrid",
    "barcelona",
    "bayern munich",
    "inter milan",
    "juventus",
    "wimbledon",
    "roland garros",
    "australian open",
    "grand slam",
    "alcaraz",
    "sinner",
    "djokovic",
    "pga tour",
    "badminton",
    "bwf",
)

_CLIMATE_SCIENCE_ANCHORS = (
    "el nino",
    "el niño",
    "la nina",
    "la niña",
    "climate change",
    "human-driven climate",
    "global warming",
    "extreme weather",
    "extreme global weather",
    "heatwave",
    "heatwaves",
    "greenhouse gas",
    "carbon emissions",
    "emissions",
    "ipcc",
    "cop29",
    "cop30",
    "cop31",
    "glacier",
    "sea level",
    "wildfire",
    "wildfires",
    "hurricane",
    "typhoon",
    "monsoon",
    "drought",
    "biodiversity",
    "astrophysics",
    "nasa",
    "exoplanet",
    "genome",
    "clinical trial",
    "vaccine",
)

_CULTURE_ENTERTAINMENT_ANCHORS = (
    "dune: part three",
    "dune part three",
    "dune",
    "box office",
    "movie",
    "film",
    "cinema",
    "theatrical release",
    "china release",
    "costume controversy",
    "hollywood",
    "netflix",
    "disney",
    "warner bros",
    "oscars",
    "academy awards",
    "grammys",
    "emmys",
    "cannes",
    "album",
    "concert",
    "tour",
    "k-pop",
    "anime",
    "video game",
    "soundtrack",
    "streaming series",
    "director",
    "actor",
    "actress",
)

_TECH_ANCHORS = (
    "snapchat",
    "snap inc",
    "social media",
    "teen addiction",
    "online safety",
    "platform",
    "app store",
    "artificial intelligence",
    "ai",
    "openai",
    "gemini",
    "anthropic",
    "deepseek",
    "llm",
    "semiconductor",
    "semiconductors",
    "chip",
    "chips",
    "chipmaker",
    "chipmakers",
    "wafer",
    "tsmc",
    "nvidia",
    "asml",
    "hbm",
    "hbm4",
    "cowos",
    "lithography",
    "cybersecurity",
    "ransomware",
    "malware",
    "data breach",
    "cloud computing",
    "datacenter",
    "data center",
    "apple",
    "microsoft",
    "google",
    "meta",
    "tiktok",
    "software",
    "robotics",
    "quantum",
)

_BUSINESS_MARKETS_ANCHORS = (
    "kering",
    "gucci",
    "lvmh",
    "samsung sdi",
    "stellantis",
    "battery venture",
    "joint venture",
    "acquire",
    "acquires",
    "acquisition",
    "merger",
    "stake",
    "settlement",
    "executives",
    "executive",
    "ceo",
    "cfo",
    "earnings",
    "revenue",
    "profit",
    "ipo",
    "valuation",
    "shareholders",
    "shares",
    "stocks",
    "equities",
    "bond",
    "bonds",
    "yields",
    "treasury",
    "central bank",
    "federal reserve",
    "ecb",
    "rbi",
    "mas",
    "interest rate",
    "interest rates",
    "inflation",
    "gdp",
    "recession",
    "currency",
    "forex",
    "private equity",
    "corporate",
    "retail",
    "luxury",
    "automaker",
    "ev battery",
    "tariff",
    "tariffs",
    "sovereign bond",
)


def _strip_json_fences(raw: str) -> str:
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def _has_phrase(text_low: str, phrase: str) -> bool:
    return bool(
        re.search(rf"(?<![a-z0-9-]){re.escape(phrase)}(?![a-z0-9-])", text_low)
    )


def _count_hits(text_low: str, phrases: Sequence[str]) -> int:
    return sum(1 for p in phrases if _has_phrase(text_low, p))


def coerce_primary_lane(raw: Any) -> PrimaryLane:
    """Coerce an arbitrary string into a valid PrimaryLane; fallback is ALWAYS Current Affairs (never Geopolitics)."""
    if isinstance(raw, PrimaryLane):
        return raw
    key = str(raw or "").strip().lower()
    if not key:
        return DEFAULT_PRIMARY_LANE
    return _PRIMARY_LANE_ALIASES.get(key, DEFAULT_PRIMARY_LANE)


def primary_lane_to_quota_bucket(lane: PrimaryLane | str | None) -> str:
    """Map a PrimaryLane (or legacy bucket name) to a Stage 1/3 quota bucket without ever defaulting to 'geopolitics'."""
    if isinstance(lane, PrimaryLane):
        return _LANE_TO_QUOTA_BUCKET[lane]
    raw = str(lane or "").strip().lower()
    if raw in _QUOTA_BUCKET_TO_PRIMARY_LANE:
        return raw
    coerced = coerce_primary_lane(raw)
    return _LANE_TO_QUOTA_BUCKET[coerced]


def quota_bucket_to_primary_lane(bucket: str | None) -> PrimaryLane:
    raw = str(bucket or "").strip().lower()
    return _QUOTA_BUCKET_TO_PRIMARY_LANE.get(raw, DEFAULT_PRIMARY_LANE)


def classify_lane_deterministic(
    *,
    headline: str = "",
    summary: str = "",
    items: Sequence[Mapping[str, Any]] | None = None,
    verified_sports: bool = False,
) -> LaneClassification:
    """Deterministic Negative-Geopolitics lane classifier used in --dry-run and as a post-LLM safety guardrail."""
    item_list = list(items or [])
    lead_text = f"{headline}. {summary}".strip()
    if not lead_text and item_list:
        lead_text = " ".join(
            f"{it.get('title', '')}. {str(it.get('summary', ''))[:200]}"
            for it in item_list[:4]
        ).strip()
    low = lead_text.lower()
    head_low = (
        headline
        or (str(item_list[0].get("title", "")) if item_list else "")
    ).lower()

    if verified_sports:
        return LaneClassification(
            primary_lane=PrimaryLane.SPORTS,
            secondary_domains=["Sports"],
            is_state_geopolitics=False,
            rationale="Verified dedicated sports desk coverage.",
        )

    sports_hits = _count_hits(low, _SPORTS_ANCHORS) + _count_hits(head_low, _SPORTS_ANCHORS)
    climate_hits = _count_hits(low, _CLIMATE_SCIENCE_ANCHORS) + _count_hits(head_low, _CLIMATE_SCIENCE_ANCHORS) * 2
    culture_hits = _count_hits(low, _CULTURE_ENTERTAINMENT_ANCHORS) + _count_hits(head_low, _CULTURE_ENTERTAINMENT_ANCHORS) * 2
    tech_hits = _count_hits(low, _TECH_ANCHORS) + _count_hits(head_low, _TECH_ANCHORS) * 2
    biz_hits = _count_hits(low, _BUSINESS_MARKETS_ANCHORS) + _count_hits(head_low, _BUSINESS_MARKETS_ANCHORS) * 2
    geo_hits = _count_hits(low, _STATE_GEOPOLITICS_ANCHORS) + _count_hits(head_low, _STATE_GEOPOLITICS_ANCHORS) * 2

    # 1. Sports (when unambiguous sports anchors lead and outscore state/tech)
    if sports_hits >= 2 and sports_hits >= geo_hits and sports_hits >= tech_hits:
        return LaneClassification(
            primary_lane=PrimaryLane.SPORTS,
            secondary_domains=[],
            is_state_geopolitics=False,
            rationale="Matched explicit sports competition, club, or paddock anchors.",
        )

    # 2. Climate & Science (El Niño, climate change, extreme weather, scientific studies)
    if climate_hits >= 2 and climate_hits >= geo_hits:
        return LaneClassification(
            primary_lane=PrimaryLane.CLIMATE_SCIENCE,
            secondary_domains=["Current Affairs"],
            is_state_geopolitics=False,
            rationale="Weather, climate science, or environmental event (not state geopolitics).",
        )

    # 3. Culture & Entertainment (movie releases, box office, arts/costume controversies)
    if culture_hits >= 2 and culture_hits > geo_hits:
        sec = ["Business & Markets"] if biz_hits >= 1 else []
        return LaneClassification(
            primary_lane=PrimaryLane.CULTURE_ENTERTAINMENT,
            secondary_domains=sec,
            is_state_geopolitics=False,
            rationale="Film, cultural, or entertainment release story (not state geopolitics).",
        )

    # 4. Negative Geopolitics check for Corporate M&A / Battery Ventures / Luxury Scandals vs Tech Settlements
    has_headline_state_geo = _count_hits(head_low, _STATE_GEOPOLITICS_ANCHORS) >= 1
    if not has_headline_state_geo:
        # Domestic tech platform lawsuits/settlements (e.g. Snapchat $500M US states teen addiction settlement)
        if tech_hits >= 2 and tech_hits >= biz_hits:
            sec = ["Business & Markets"] if biz_hits >= 1 else []
            return LaneClassification(
                primary_lane=PrimaryLane.TECH,
                secondary_domains=sec,
                is_state_geopolitics=False,
                rationale="Technology platform, AI, chip, or tech-litigation story without state diplomacy.",
            )
        # Corporate M&A, joint ventures, executive scandals, earnings (e.g. Kering/Gucci, Samsung SDI/Stellantis)
        if biz_hits >= 2:
            sec = ["Tech"] if tech_hits >= 1 else ["Business"]
            return LaneClassification(
                primary_lane=PrimaryLane.BUSINESS_MARKETS,
                secondary_domains=sec,
                is_state_geopolitics=False,
                rationale="Corporate, M&A, market, or macroeconomic story without state diplomacy.",
            )
        if climate_hits >= 1:
            return LaneClassification(
                primary_lane=PrimaryLane.CLIMATE_SCIENCE,
                secondary_domains=[],
                is_state_geopolitics=False,
                rationale="Climate or scientific report without state geopolitics.",
            )
        if culture_hits >= 1:
            return LaneClassification(
                primary_lane=PrimaryLane.CULTURE_ENTERTAINMENT,
                secondary_domains=[],
                is_state_geopolitics=False,
                rationale="Cultural or entertainment report without state geopolitics.",
            )
        if tech_hits >= 1:
            return LaneClassification(
                primary_lane=PrimaryLane.TECH,
                secondary_domains=[],
                is_state_geopolitics=False,
                rationale="Technology report without state geopolitics.",
            )
        if biz_hits >= 1:
            return LaneClassification(
                primary_lane=PrimaryLane.BUSINESS_MARKETS,
                secondary_domains=[],
                is_state_geopolitics=False,
                rationale="Business or markets report without state geopolitics.",
            )

    # 5. State-to-state Geopolitics ONLY when genuine diplomatic, military, sanctions, treaty, or national-election anchors exist
    if geo_hits >= 2 or has_headline_state_geo:
        # Still check if it's purely a central-bank / semiconductor story with minor government mention
        if tech_hits > geo_hits + 2 and not any(
            _has_phrase(head_low, w)
            for w in ("parliament", "prime minister", "pm", "military", "sanctions", "treaty", "security council", "nato", "export controls")
        ):
            return LaneClassification(
                primary_lane=PrimaryLane.TECH,
                secondary_domains=[],
                is_state_geopolitics=False,
                rationale="Primary subject is technology/semiconductors rather than state diplomacy.",
            )
        return LaneClassification(
            primary_lane=PrimaryLane.GEOPOLITICS,
            secondary_domains=[],
            is_state_geopolitics=True,
            rationale="Direct state-to-state diplomacy, military conflict, sanctions, treaty, or national government action.",
        )

    # 6. Default fallback is ALWAYS Current Affairs — NEVER Geopolitics
    return LaneClassification(
        primary_lane=DEFAULT_PRIMARY_LANE,
        secondary_domains=[],
        is_state_geopolitics=False,
        rationale="General/ambiguous news story routed to Current Affairs fallback (never Geopolitics).",
    )


def enforce_negative_geopolitics_guard(
    candidate: LaneClassification,
    *,
    headline: str,
    summary: str,
    items: Sequence[Mapping[str, Any]] | None = None,
    verified_sports: bool = False,
) -> LaneClassification:
    """Ensure an LLM-judged 'Geopolitics' label actually satisfies the Negative Geopolitics Rule."""
    if verified_sports and candidate.primary_lane is not PrimaryLane.SPORTS:
        return LaneClassification(
            primary_lane=PrimaryLane.SPORTS,
            secondary_domains=["Sports"],
            is_state_geopolitics=False,
            rationale="Overridden to Sports for verified dedicated Table 3 sports desk.",
        )

    if candidate.primary_lane is not PrimaryLane.GEOPOLITICS:
        cleaned_sec = [
            d
            for d in candidate.secondary_domains
            if d.strip().lower() not in _GEO_ONLY_DOMAIN_TOKENS
            and d.strip() != candidate.primary_lane.value
        ]
        return LaneClassification(
            primary_lane=candidate.primary_lane,
            secondary_domains=list(dict.fromkeys(cleaned_sec))[:4],
            is_state_geopolitics=False,
            rationale=candidate.rationale,
        )

    # Candidate claims Geopolitics: verify genuine state-geopolitics anchors exist and it isn't a corporate/tech/climate/culture false positive
    det = classify_lane_deterministic(
        headline=headline,
        summary=summary,
        items=items,
        verified_sports=verified_sports,
    )
    combined_low = f"{headline}. {summary}".lower()
    state_hits = _count_hits(combined_low, _STATE_GEOPOLITICS_ANCHORS)
    if state_hits == 0 or det.primary_lane in {
        PrimaryLane.SPORTS,
        PrimaryLane.CLIMATE_SCIENCE,
        PrimaryLane.CULTURE_ENTERTAINMENT,
    }:
        fallback_lane = (
            det.primary_lane
            if det.primary_lane is not PrimaryLane.GEOPOLITICS
            else DEFAULT_PRIMARY_LANE
        )
        return LaneClassification(
            primary_lane=fallback_lane,
            secondary_domains=det.secondary_domains,
            is_state_geopolitics=False,
            rationale=f"Negative Geopolitics guard overrode false Geopolitics tag -> {fallback_lane.value}.",
        )

    # Corporate M&A / executive scandal / domestic state-AG tech settlement without sovereign foreign policy in headline
    head_state_hits = _count_hits(headline.lower(), _STATE_GEOPOLITICS_ANCHORS)
    if head_state_hits == 0 and det.primary_lane in {
        PrimaryLane.BUSINESS_MARKETS,
        PrimaryLane.TECH,
    }:
        return det

    return candidate


def judge_story_lane(
    *,
    headline: str,
    summary: str = "",
    items: Sequence[Mapping[str, Any]] | None = None,
    outlets: Sequence[str] | None = None,
    regions: Sequence[str] | None = None,
    verified_sports: bool = False,
    dry_run: bool = False,
    router: Any | None = None,
) -> LaneClassification:
    """Run the LLM-as-a-Judge Lane Classifier via lib/model_router.py with strict Pydantic validation."""
    if dry_run:
        return classify_lane_deterministic(
            headline=headline,
            summary=summary,
            items=items,
            verified_sports=verified_sports,
        )

    item_list = list(items or [])
    story_input = {
        "headline": headline,
        "summary": summary[:900],
        "outlets": list(outlets or [it.get("outlet", "") for it in item_list if it.get("outlet")])[:6],
        "regions": list(regions or [])[:4],
        "verified_sports_desk": verified_sports,
        "sample_titles": [str(it.get("title", "")) for it in item_list[:4] if it.get("title")],
    }
    user_prompt = LANE_JUDGE_USER_TEMPLATE.replace(
        "{{story_input_json}}", json.dumps(story_input, ensure_ascii=False, indent=2)
    )

    try:
        active_router = router
        if active_router is None:
            from lib.model_router import get_router

            active_router = get_router()

        raw_text = active_router.generate(
            user_prompt,
            system_instruction=LANE_JUDGE_SYSTEM_PROMPT,
            temperature=0.0,
            response_mime_type="application/json",
        )
        parsed = json.loads(_strip_json_fences(raw_text))
        if not isinstance(parsed, dict):
            raise ValueError("Lane judge returned non-object JSON")

        raw_lane_str = str(parsed.get("primary_lane") or "").strip()
        coerced_lane = coerce_primary_lane(raw_lane_str)
        is_state_geo = bool(parsed.get("is_state_geopolitics", False))

        # Enforce Negative Geopolitics invariant prior to strict Pydantic validation:
        # If the LLM set is_state_geopolitics=False while outputting primary_lane='Geopolitics',
        # immediately reroute via deterministic Negative-Geopolitics fallback (never Geopolitics).
        if coerced_lane is PrimaryLane.GEOPOLITICS and not is_state_geo:
            det_fallback = classify_lane_deterministic(
                headline=headline,
                summary=summary,
                items=items,
                verified_sports=verified_sports,
            )
            coerced_lane = (
                det_fallback.primary_lane
                if det_fallback.primary_lane is not PrimaryLane.GEOPOLITICS
                else DEFAULT_PRIMARY_LANE
            )
            is_state_geo = False

        if coerced_lane is not PrimaryLane.GEOPOLITICS:
            is_state_geo = False

        raw_sec = parsed.get("secondary_domains")
        clean_sec: list[str] = []
        if isinstance(raw_sec, list):
            for entry in raw_sec:
                tok = str(entry or "").strip()
                if not tok or tok == coerced_lane.value:
                    continue
                if coerced_lane is not PrimaryLane.GEOPOLITICS and tok.lower() in _GEO_ONLY_DOMAIN_TOKENS:
                    continue
                if coerced_lane is not PrimaryLane.SPORTS and tok.lower() in _SPORTS_SUBDOMAIN_TOKENS:
                    continue
                if tok not in clean_sec:
                    clean_sec.append(tok)

        rationale = str(parsed.get("rationale") or f"Classified as {coerced_lane.value}.").strip()
        words = rationale.split()
        if len(words) > 48:
            rationale = " ".join(words[:48]).rstrip(",;:") + "."

        validated = LaneClassification.model_validate(
            {
                "primary_lane": coerced_lane.value,
                "secondary_domains": clean_sec[:4],
                "is_state_geopolitics": is_state_geo,
                "rationale": rationale,
            }
        )
        return enforce_negative_geopolitics_guard(
            validated,
            headline=headline,
            summary=summary,
            items=items,
            verified_sports=verified_sports,
        )
    except (
        ValidationError,
        ValueError,
        json.JSONDecodeError,
        EnvironmentError,
        TimeoutError,
        ConnectionError,
         Exception,
    ) as exc:
        logger.warning(
            "Lane judge fallback to deterministic Negative-Geopolitics classifier for '%s': %s",
            headline[:70],
            exc,
        )
        return classify_lane_deterministic(
            headline=headline,
            summary=summary,
            items=items,
            verified_sports=verified_sports,
        )


def apply_judged_lane_to_domains(
    judged: LaneClassification,
    existing_domains: Sequence[str] | None = None,
    *,
    sports_subtags: Sequence[str] | None = None,
) -> list[str]:
    """Build canonical ordered domains list with judged.primary_lane strictly first and zero leaked Geopolitics/Sports tags."""
    primary = judged.primary_lane
    ordered: list[str] = [primary.value]

    def _add(tag: str) -> None:
        cleaned = re.sub(r"\s*\(.*?\)", "", str(tag or "")).strip()
        if not cleaned:
            return
        low = cleaned.lower()
        if primary is not PrimaryLane.GEOPOLITICS and low in _GEO_ONLY_DOMAIN_TOKENS:
            return
        if primary is not PrimaryLane.SPORTS and low in _SPORTS_SUBDOMAIN_TOKENS:
            return
        if all(existing.lower() != low for existing in ordered):
            ordered.append(cleaned)

    if primary is PrimaryLane.SPORTS:
        for st in sports_subtags or []:
            _add(st)

    for sec in judged.secondary_domains:
        _add(sec)

    for dom in existing_domains or []:
        _add(dom)

    return ordered[:6]
