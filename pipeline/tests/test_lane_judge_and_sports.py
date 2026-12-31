"""Unit tests for the LLM-as-a-Judge Lane Classifier, Negative Geopolitics Rule, and Sports Pipeline fixes."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from pipeline.db_writer import build_upsert_records
from pipeline.generate_stage3 import (
    SPORTS_MIN_QUOTA,
    normalize_live_briefing_payload,
    select_clusters_for_stage3,
    verify_briefing_lane_gate,
)
from pipeline.ingest import (
    build_candidate_clusters,
    classify_cluster_lane,
    derive_cluster_domains,
    infer_sports_subtags,
    split_into_chunks,
)
from pipeline.lane_judge import (
    coerce_primary_lane,
    judge_story_lane,
)
from pipeline.models import (
    DEFAULT_PRIMARY_LANE,
    LaneClassification,
    PrimaryLane,
)
from pipeline.score_stage1 import load_stage1_prompts, run_stage1, score_cluster


def _make_rss_item(
    source_id: str,
    outlet: str,
    region: str,
    title: str,
    body: str,
    feed_domains: list[str],
) -> dict[str, Any]:
    url = f"https://example-news.test/{source_id}"
    chunks = split_into_chunks(source_id, title, body, url)
    return {
        "source_id": source_id,
        "outlet": outlet,
        "region": region,
        "bias_prior": 0.0,
        "feed_type": "rss",
        "paywalled": False,
        "topic_radar": False,
        "canonical_url": url,
        "source_url": url,
        "url": url,
        "title": title,
        "summary": body[:380],
        "word_count": max(280, len(body.split())),
        "published_at": "2026-12-31T03:00:00+00:00",
        "domains": feed_domains,
        "chunk_ids": [c["chunk_id"] for c in chunks],
        "chunks": chunks,
    }


FIVE_MISLABELED_HEADLINES: tuple[tuple[str, str, str, set[PrimaryLane]], ...] = (
    (
        "Kering and Gucci Executives Face Backlash Over Leaked Customer Contempt Footage",
        "Luxury conglomerate Kering and Gucci executives apologized after leaked internal retail "
        "footage sparked consumer backlash and dragged European luxury shares lower.",
        "EU",
        {PrimaryLane.BUSINESS_MARKETS},
    ),
    (
        "Snapchat Parent Agrees to $500 Million Settlement With US States Over Teen Addiction",
        "Snap Inc agreed to pay $500 million to settle a multistate consumer-protection lawsuit "
        "brought by US state attorneys general alleging Snapchat product design fueled teen addiction.",
        "US",
        {PrimaryLane.TECH, PrimaryLane.BUSINESS_MARKETS},
    ),
    (
        "Record El Niño and Human-Driven Climate Change Drive Extreme Global Weather in 2026",
        "Meteorological agencies reported that a record El Niño cycle combined with human-driven "
        "climate change triggered severe heatwaves, floods, and droughts across multiple continents.",
        "GLOBAL",
        {PrimaryLane.CLIMATE_SCIENCE, PrimaryLane.CURRENT_AFFAIRS},
    ),
    (
        "Samsung SDI to Acquire Stellantis Stake in U.S. Battery Venture for €760M",
        "South Korean battery maker Samsung SDI agreed to acquire automaker Stellantis's equity "
        "stake in their Indiana U.S. EV battery joint venture for €760 million.",
        "KR",
        {PrimaryLane.BUSINESS_MARKETS, PrimaryLane.TECH},
    ),
    (
        "Dune: Part Three Set for China Release Following Costume Controversy",
        "Warner Bros secured theatrical release approval in China for Dune: Part Three after "
        "studio editors addressed online debate surrounding desert costume designs.",
        "CN",
        {PrimaryLane.CULTURE_ENTERTAINMENT, PrimaryLane.BUSINESS_MARKETS},
    ),
)


class _StubRouter:
    """Mock lib/model_router.py router recording calls without hitting network."""

    def __init__(self, responses: list[str] | dict[str, str]) -> None:
        self.responses = responses
        self.calls: list[dict[str, Any]] = []

    def generate(self, prompt: str, **kwargs: Any) -> str:
        self.calls.append({"prompt": prompt, **kwargs})
        if isinstance(self.responses, list):
            return self.responses.pop(0) if len(self.responses) > 1 else self.responses[0]
        for needle, payload in self.responses.items():
            if needle.lower() in prompt.lower():
                return payload
        return json.dumps(
            {
                "primary_lane": "Current Affairs",
                "secondary_domains": [],
                "is_state_geopolitics": False,
                "rationale": "Default stub response.",
            }
        )


def test_five_live_mislabeled_headlines_are_never_geopolitics() -> None:
    """All 5 live misclassified headlines must NEVER be tagged Geopolitics in ingest, Stage 1 judge, Stage 3 gate, or Supabase upsert records."""
    sys_prompt, user_tmpl = load_stage1_prompts()

    router_map = {
        "Kering": json.dumps(
            {
                "primary_lane": "Business & Markets",
                "secondary_domains": ["Business"],
                "is_state_geopolitics": False,
                "rationale": "Corporate executive scandal at luxury group Kering/Gucci.",
            }
        ),
        "Snapchat": json.dumps(
            {
                "primary_lane": "Tech",
                "secondary_domains": ["Business & Markets"],
                "is_state_geopolitics": False,
                "rationale": "Domestic social-media platform settlement with US states.",
            }
        ),
        "El Ni": json.dumps(
            {
                "primary_lane": "Climate & Science",
                "secondary_domains": ["Current Affairs"],
                "is_state_geopolitics": False,
                "rationale": "Global El Nino weather and climate science report.",
            }
        ),
        "Samsung SDI": json.dumps(
            {
                "primary_lane": "Business & Markets",
                "secondary_domains": ["Tech", "Business"],
                "is_state_geopolitics": False,
                "rationale": "Cross-border corporate EV battery joint-venture acquisition.",
            }
        ),
        "Dune: Part Three": json.dumps(
            {
                "primary_lane": "Culture & Entertainment",
                "secondary_domains": ["Business & Markets"],
                "is_state_geopolitics": False,
                "rationale": "Theatrical film release in China following costume controversy.",
            }
        ),
    }

    for idx, (headline, body, region, expected_lanes) in enumerate(FIVE_MISLABELED_HEADLINES, start=1):
        # Deliberately use general Table 1 outlets whose feed-level domains start with "Geopolitics"
        items = [
            _make_rss_item(
                f"bbc_gen_{idx}",
                "BBC News — World",
                "UK",
                headline,
                body,
                ["Geopolitics", "Macroeconomics", "Technology", "Sports"],
            ),
            _make_rss_item(
                f"scmp_gen_{idx}",
                "South China Morning Post",
                region if region != "GLOBAL" else "CN",
                headline,
                body,
                ["Geopolitics", "Business", "Markets", "Technology"],
            ),
        ]

        # 1. Stage 1 Ingest lane & derived domains
        bucket = classify_cluster_lane(items, [headline])
        assert bucket != "geopolitics", f"Ingest classified '{headline}' as geopolitics"
        derived_domains = derive_cluster_domains(items, bucket)
        assert all(d.lower() != "geopolitics" for d in derived_domains), (
            f"Feed-level Geopolitics leaked into cluster domains for '{headline}': {derived_domains}"
        )

        # 2. LLM-as-a-Judge via mocked lib/model_router.py
        stub_router = _StubRouter(router_map)
        judged_live = judge_story_lane(
            headline=headline,
            summary=body,
            items=items,
            regions=[region],
            dry_run=False,
            router=stub_router,
        )
        assert len(stub_router.calls) == 1
        assert judged_live.primary_lane in expected_lanes
        assert judged_live.primary_lane is not PrimaryLane.GEOPOLITICS

        # 3. Negative Geopolitics Guardrail: even if a noisy LLM hallucinates "Geopolitics" on these 5 corporate/tech/climate/movie headlines, the guard overrides it!
        rogue_router = _StubRouter(
            [
                json.dumps(
                    {
                        "primary_lane": "Geopolitics",
                        "secondary_domains": ["Geopolitics"],
                        "is_state_geopolitics": True,
                        "rationale": "Mentions US, China, or Korea.",
                    }
                )
            ]
        )
        guarded = judge_story_lane(
            headline=headline,
            summary=body,
            items=items,
            regions=[region],
            dry_run=False,
            router=rogue_router,
        )
        assert guarded.primary_lane is not PrimaryLane.GEOPOLITICS, (
            f"Negative Geopolitics guard failed on '{headline}'"
        )
        assert guarded.primary_lane in expected_lanes

        # 4. Stage 1 score_cluster stamps judged primary_lane and purges Geopolitics
        cluster = {
            "cluster_id": f"cluster_bugfix_{idx}",
            "regions": [region],
            "domains": ["Geopolitics", "Business"],
            "headline_candidates": [headline],
            "items": items,
        }
        stage1_router = _StubRouter(
            [
                router_map[next(k for k in router_map if k.lower() in headline.lower())],
                json.dumps(
                    {
                        "cluster_id": cluster["cluster_id"],
                        "coherent": True,
                        "sub_scores": {
                            "reach": 2,
                            "consequence": 2,
                            "youth_structural_relevance": 1,
                            "evidence_quality": 2,
                            "durability_and_novelty": 1,
                        },
                        "significance_score": 8,
                        "decision": "publish",
                        "primary_domains": ["Geopolitics"],
                        "primary_regions": [region],
                        "rationale": "Multi-outlet corroborated report.",
                        "evidence_chunk_ids": [items[0]["chunk_ids"][0]],
                        "missing_evidence": [],
                        "duplicate_of_story_id": None,
                    }
                ),
            ]
        )
        s1_res = score_cluster(
            cluster,
            system_prompt=sys_prompt,
            user_template=user_tmpl,
            dry_run=False,
            router=stage1_router,
        )
        assert s1_res.primary_domains[0] in {lane.value for lane in expected_lanes}
        assert all(d.lower() != "geopolitics" for d in s1_res.primary_domains)

        # 5. Final Stage 3 verification gate + db_writer tags check
        allowed_chunks = [cid for it in items for cid in it["chunk_ids"]]
        norm_briefing = normalize_live_briefing_payload(
            {
                "headline": headline,
                "dek": body[:120],
                "domains": ["Geopolitics"],
                "regions": [region],
                "body": {
                    "what_happened": body,
                    "why_it_matters": body,
                    "what_happens_next": "Further filings and market reaction are expected next month.",
                },
                "include_gen_z_implications": False,
                "citations": {
                    "what_happened": [allowed_chunks[0]],
                    "why_it_matters": [allowed_chunks[1]],
                    "what_happens_next": [],
                    "gen_z_implications": [],
                },
                "source_outlets": ["BBC News — World", "South China Morning Post"],
            },
            cluster,
            allowed_chunks,
        )
        gated_briefing, final_lane = verify_briefing_lane_gate(
            norm_briefing,
            cluster,
            dry_run=False,
            router=_StubRouter(router_map),
        )
        assert final_lane.primary_lane in expected_lanes
        assert gated_briefing["domains"][0] == final_lane.primary_lane.value
        assert all(d.lower() != "geopolitics" for d in gated_briefing["domains"])

        records = build_upsert_records(
            {
                "stories": [
                    {
                        "story_id": gated_briefing["story_id"],
                        "significance_score": 8,
                        "briefing": gated_briefing,
                        "facet_breakdown": {
                            "story_id": gated_briefing["story_id"],
                            "facets": [],
                            "points_of_agreement": [],
                            "points_of_disagreement": [],
                            "coverage_gaps": ["Unit test stub"],
                        },
                        "bias_metrics": {"balance_status": "balanced"},
                        "telemetry": {"latency_ms": 10, "json_compliant": True},
                    }
                ]
            }
        )
        article_row = records["articles"][0]
        assert "Geopolitics" not in article_row["domains"]
        assert "geopolitics" not in article_row["tags"]


def test_default_fallback_is_current_affairs_never_geopolitics() -> None:
    """Unknown or ambiguous stories must default to 'Current Affairs', and Pydantic must enforce the Negative Geopolitics invariant."""
    assert DEFAULT_PRIMARY_LANE is PrimaryLane.CURRENT_AFFAIRS
    assert coerce_primary_lane("") is PrimaryLane.CURRENT_AFFAIRS
    assert coerce_primary_lane("unknown_mystery_category") is PrimaryLane.CURRENT_AFFAIRS

    ambiguous_headline = "Municipal volunteers restore century-old harbor clocktower after storm"
    ambiguous_summary = "Civic volunteers completed repairs on the historic harbor clocktower ahead of New Year celebrations."
    judged = judge_story_lane(
        headline=ambiguous_headline,
        summary=ambiguous_summary,
        dry_run=True,
    )
    assert judged.primary_lane is PrimaryLane.CURRENT_AFFAIRS
    assert classify_cluster_lane([], [ambiguous_headline]) == "current_affairs"

    with pytest.raises(ValidationError, match="Negative Geopolitics Rule violated"):
        LaneClassification.model_validate(
            {
                "primary_lane": "Geopolitics",
                "secondary_domains": [],
                "is_state_geopolitics": False,
                "rationale": "Invalid non-state geopolitics assignment.",
            }
        )


def test_pl_nba_boxing_day_cricket_and_f1_horner_rumour_pass_into_sports_lane(
    tmp_path: Path,
) -> None:
    """Sample PL, NBA, Boxing Day Cricket, and Christian Horner F1 paddock rumour clusters all pass into the Sports lane with 3-5 guaranteed Stage 3 slots."""
    sys_prompt, user_tmpl = load_stage1_prompts()

    sports_samples = [
        (
            "pl_01",
            "BBC Sport — Premier League",
            "UK",
            ["Sports", "Football", "Premier League"],
            "Liverpool beat Nottingham Forest to extend lead atop Premier League table",
            "Mohamed Salah scored and assisted at Anfield as Arne Slot's Liverpool moved six points clear at the top of the Premier League table.",
            {"Sports", "Football", "Premier League"},
        ),
        (
            "nba_01",
            "ESPN — NBA",
            "US",
            ["Sports", "Basketball"],
            "Cavaliers defeat Celtics in Eastern Conference NBA thriller as trade talks intensify",
            "Donovan Mitchell poured in 35 points as Cleveland edged Boston in a marquee NBA clash ahead of the February NBA trade window.",
            {"Sports", "Basketball"},
        ),
        (
            "cricket_01",
            "ESPNcricinfo",
            "IN",
            ["Sports", "Cricket"],
            "Australia clinch Boxing Day Test win over India at Melbourne Cricket Ground",
            "Pat Cummins took three late wickets on Day 5 at the Melbourne Cricket Ground as Australia defeated India in the Boxing Day Test to lead the Border-Gavaskar series.",
            {"Sports", "Cricket"},
        ),
        (
            "f1_horner_01",
            "Autosport — Formula 1",
            "UK",
            ["Sports", "F1"],
            "Christian Horner faces renewed Red Bull Racing leadership rumours in Formula 1 paddock",
            "Autosport paddock sources reported renewed internal discussions around team principal Christian Horner's long-term role at Red Bull Racing ahead of the 2027 Formula 1 season.",
            {"Sports", "F1"},
        ),
    ]

    single_outlet_items = [
        _make_rss_item(sid, outlet, reg, hl, body, doms)
        for sid, outlet, reg, doms, hl, body, _expected in sports_samples
    ]

    # 1. Verify all 4 (including 1-outlet verified Table 3 desks and Christian Horner F1 rumour) build Sports candidate clusters
    drop_sink: list[dict[str, str]] = []
    clusters = build_candidate_clusters(
        single_outlet_items,
        use_embeddings=False,
        sports_drop_sink=drop_sink,
    )
    assert len(clusters) == 4
    for cluster in clusters:
        assert cluster["lane"] == "sports"
        assert cluster["primary_lane"] == "Sports"
        assert cluster["verified_sports_single_outlet"] is True
        assert "Sports" in cluster["domains"]

    # Check subtag inference on Christian Horner F1 rumour & Boxing Day Cricket specifically
    assert "F1" in infer_sports_subtags([single_outlet_items[3]], sports_samples[3][4])
    assert "Cricket" in infer_sports_subtags([single_outlet_items[2]], sports_samples[2][4])

    # 2. Verify Christian Horner F1 paddock rumour passes Stage 1 even if LLM puts "unconfirmed rumour" in missing_evidence
    horner_cluster = next(c for c in clusters if "horner" in c["cluster_id"])
    horner_router = _StubRouter(
        [
            json.dumps(
                {
                    "primary_lane": "Sports",
                    "secondary_domains": ["F1"],
                    "is_state_geopolitics": False,
                    "rationale": "Formula 1 team-principal paddock report from Autosport.",
                }
            ),
            json.dumps(
                {
                    "cluster_id": horner_cluster["cluster_id"],
                    "coherent": True,
                    "sub_scores": {
                        "reach": 2,
                        "consequence": 2,
                        "youth_structural_relevance": 2,
                        "evidence_quality": 1,
                        "durability_and_novelty": 1,
                    },
                    "significance_score": 8,
                    "decision": "hold_for_more_evidence",
                    "primary_domains": ["Sports", "F1"],
                    "primary_regions": ["UK"],
                    "rationale": "High-profile Autosport F1 paddock report on Red Bull team principal Christian Horner.",
                    "evidence_chunk_ids": [horner_cluster["items"][0]["chunk_ids"][0]],
                    "missing_evidence": [
                        "Single-outlet Autosport report; unconfirmed rumour awaiting official confirmation."
                    ],
                    "duplicate_of_story_id": None,
                }
            ),
        ]
    )
    horner_scored = score_cluster(
        horner_cluster,
        system_prompt=sys_prompt,
        user_template=user_tmpl,
        dry_run=False,
        router=horner_router,
    )
    assert horner_scored.should_publish is True
    assert horner_scored.significance_score == 8
    assert horner_scored.primary_domains[:2] == ["Sports", "F1"]
    assert horner_scored.missing_evidence == []

    # 3. Verify Stage 1 batch scoring + guaranteed 4 Sports slots in Stage 3 even against 18 higher-scoring 10/10 non-Sports stories!
    assert SPORTS_MIN_QUOTA >= 3
    clusters_path = tmp_path / "sports_clusters.json"
    scores_path = tmp_path / "sports_scores.json"
    clusters_path.write_text(json.dumps({"candidate_clusters": clusters}), encoding="utf-8")
    stage1_results = run_stage1(clusters_path, scores_path, dry_run=True)
    assert len(stage1_results) == 4
    assert all(r.should_publish for r in stage1_results)
    assert all(r.primary_domains[0] == "Sports" for r in stage1_results)

    clusters_by_id: dict[str, dict[str, Any]] = {c["cluster_id"]: c for c in clusters}
    stage3_candidates: list[dict[str, Any]] = [r.model_dump(mode="json") for r in stage1_results]

    # Add 18 non-sports stories all with significance_score=10 and 5 outlets (composite 11.25 > sports 7.25)
    other_lanes = ["markets", "tech", "geopolitics", "climate", "culture", "current_affairs"]
    other_regions = ["US", "EU", "SG", "IN", "KR", "LATAM"]
    for idx in range(18):
        lane = other_lanes[idx % len(other_lanes)]
        reg = other_regions[idx % len(other_regions)]
        cid = f"high_non_sports_{idx}"
        clusters_by_id[cid] = {
            "cluster_id": cid,
            "lane": lane,
            "outlet_count": 5,
            "regions": [reg],
            "headline_candidates": [f"Major {lane} story {idx} in {reg}"],
        }
        stage3_candidates.append(
            {
                "cluster_id": cid,
                "significance_score": 10,
                "primary_domains": [lane],
                "primary_regions": [reg],
            }
        )

    selected, _dropped, lane_counts = select_clusters_for_stage3(
        stage3_candidates,
        clusters_by_id,
        max_stories=20,
    )
    assert len(selected) == 20
    # All 4 Sports stories (PL, NBA, Boxing Day Cricket, Christian Horner F1) are guaranteed slots!
    assert lane_counts["sports"] == 4
    selected_ids = {r["cluster_id"] for r in selected}
    assert {c["cluster_id"] for c in clusters} <= selected_ids
