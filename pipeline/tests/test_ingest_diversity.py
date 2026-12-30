"""Unit tests for breaking-event cluster deduplication, Sports lane reservation & 1-outlet fallback, YouTube radar isolation, 48h dedup, and per-region Stage 3 caps."""

from __future__ import annotations

import json
from pathlib import Path

from pipeline.generate_stage3 import (
    MAX_LIVE_STORIES_PER_RUN,
    MAX_QUOTA_PER_LANE,
    MAX_STORIES_PER_PRIMARY_REGION,
    MIN_QUOTA_PER_LANE,
    build_chunks_from_cluster,
    compute_cluster_composite_score,
    extract_cluster_sources,
    normalize_live_briefing_payload,
    select_clusters_for_stage3,
    select_stage3_publish_queue,
)
from pipeline.ingest import (
    LANE_CANDIDATE_QUOTAS,
    MAX_CANDIDATE_CLUSTERS,
    build_candidate_clusters,
    classify_cluster_lane,
    infer_primary_story_region,
    merge_duplicate_clusters,
    parse_sources_registry,
    split_into_chunks,
)
from pipeline.score_stage1 import run_stage1


def _make_item(
    source_id: str,
    outlet: str,
    region: str,
    title: str,
    body: str,
    domains: list[str],
    *,
    feed_type: str = "rss",
    topic_radar: bool = False,
) -> dict:
    url = f"https://example-news.test/{source_id}"
    chunks = (
        []
        if (feed_type == "youtube_rss" or topic_radar)
        else split_into_chunks(source_id, title, body, url)
    )
    return {
        "source_id": source_id,
        "outlet": outlet,
        "region": region,
        "bias_prior": 0.0,
        "feed_type": feed_type,
        "paywalled": feed_type == "youtube_rss",
        "topic_radar": topic_radar or feed_type == "youtube_rss",
        "canonical_url": url,
        "source_url": url,
        "url": url,
        "title": title,
        "summary": body[:360],
        "word_count": max(260, len(body.split())),
        "published_at": "2026-12-30T12:00:00+00:00",
        "domains": domains,
        "chunk_ids": [c["chunk_id"] for c in chunks],
        "chunks": chunks,
    }


def test_duplicate_breaking_clusters_merge_strictly_to_one() -> None:
    """(a) Duplicate Kyiv-style and Cuba-style breaking clusters merge strictly to 1 before scoring and before Stage 3 publishing."""
    kyiv_cluster_a = {
        "cluster_id": "event_kyiv_a",
        "lane": "geopolitics",
        "regions": ["UK", "EU"],
        "domains": ["Geopolitics"],
        "headline_candidates": [
            "Russian missile strikes hit Kyiv power grid substations overnight"
        ],
        "outlet_count": 2,
        "items": [
            _make_item(
                "bbc_01",
                "BBC News — World",
                "UK",
                "Russian missile strikes hit Kyiv power grid substations overnight",
                "Emergency crews worked across Kyiv after Russian missile strikes hit power grid substations and disrupted heating.",
                ["Geopolitics"],
            ),
            _make_item(
                "dw_01",
                "Deutsche Welle (DW) English",
                "EU",
                "Kyiv energy infrastructure damaged in overnight Russian missile barrage",
                "Ukrainian officials reported overnight Russian missile strikes targeting Kyiv power grid substations.",
                ["Geopolitics"],
            ),
        ],
    }
    kyiv_cluster_b = {
        "cluster_id": "event_kyiv_b",
        "lane": "geopolitics",
        "regions": ["US", "EU"],
        "domains": ["Geopolitics"],
        "headline_candidates": [
            "Ukraine air defenses intercept Russian missiles targeting Kyiv power grid"
        ],
        "outlet_count": 2,
        "items": [
            _make_item(
                "npr_01",
                "NPR",
                "US",
                "Ukraine air defenses intercept Russian missiles targeting Kyiv power grid",
                "Air defense units over Kyiv intercepted incoming Russian missiles aimed at municipal power grid facilities.",
                ["Geopolitics"],
            ),
            _make_item(
                "f24_01",
                "FRANCE 24 English",
                "EU",
                "Kyiv power grid targeted as Ukraine repels Russian missile strikes",
                "Kyiv authorities ordered emergency outages after Russian missiles targeted power grid transformers.",
                ["Geopolitics"],
            ),
        ],
    }
    distinct_pl_match_a = {
        "cluster_id": "event_pl_a",
        "lane": "sports",
        "regions": ["UK"],
        "domains": ["Sports", "Football", "Premier League"],
        "headline_candidates": [
            "Arsenal beat Liverpool at Emirates in Premier League title clash"
        ],
        "outlet_count": 2,
        "items": [
            _make_item(
                "bbc_sp_01",
                "BBC Sport — Premier League",
                "UK",
                "Arsenal beat Liverpool at Emirates in Premier League title clash",
                "Bukayo Saka scored twice as Arsenal defeated Liverpool at the Emirates Stadium.",
                ["Sports", "Football", "Premier League"],
            )
        ],
    }
    distinct_pl_match_b = {
        "cluster_id": "event_pl_b",
        "lane": "sports",
        "regions": ["UK"],
        "domains": ["Sports", "Football", "Premier League"],
        "headline_candidates": [
            "Chelsea edge Tottenham in dramatic Premier League London derby"
        ],
        "outlet_count": 2,
        "items": [
            _make_item(
                "sky_sp_01",
                "Sky Sports — Football",
                "UK",
                "Chelsea edge Tottenham in dramatic Premier League London derby",
                "Cole Palmer converted a late penalty as Chelsea beat Tottenham at Stamford Bridge.",
                ["Sports", "Football"],
            )
        ],
    }

    merged = merge_duplicate_clusters(
        [kyiv_cluster_a, kyiv_cluster_b, distinct_pl_match_a, distinct_pl_match_b],
        cosine_threshold=0.72,
        use_embeddings=False,
    )
    kyiv_survivors = [
        c
        for c in merged
        if "kyiv" in " ".join(c["headline_candidates"]).lower()
    ]
    pl_survivors = [c for c in merged if c["lane"] == "sports"]
    assert len(kyiv_survivors) == 1
    assert kyiv_survivors[0]["outlet_count"] == 4
    # Two distinct matches in the same league remain separate
    assert len(pl_survivors) == 2

    # Also verify Stage 3 queue merges/drops duplicate Cuba clusters and 48h already-published topics
    stage3_clusters = {
        "cuba_1": {
            "headline_candidates": ["UN Security Council convenes over US naval blockade of Cuba"],
            "items": [
                _make_item(
                    "aj_01",
                    "Al Jazeera English",
                    "ME",
                    "UN Security Council convenes over US naval blockade of Cuba",
                    "Diplomats at the UN Security Council debated Washington's naval blockade of Cuba.",
                    ["Geopolitics"],
                )
            ],
        },
        "cuba_2_dup": {
            "headline_candidates": ["Emergency UN Security Council debate on US blockade of Cuba"],
            "items": [
                _make_item(
                    "cbc_01",
                    "CBC News — World",
                    "CA",
                    "Emergency UN Security Council debate on US blockade of Cuba",
                    "Envoys met in New York for an emergency UN Security Council session on Cuba.",
                    ["Geopolitics"],
                )
            ],
        },
        "already_48h": {
            "headline_candidates": ["Focus Taiwan reports TSMC expands Kaohsiung 2nm wafer fab"],
            "items": [
                _make_item(
                    "ftw_01",
                    "Focus Taiwan (CNA English)",
                    "TW",
                    "Focus Taiwan reports TSMC expands Kaohsiung 2nm wafer fab",
                    "TSMC confirmed phase-two equipment installation at its Kaohsiung 2nm wafer fab.",
                    ["Semiconductors/Chips", "Technology"],
                )
            ],
        },
    }
    stage1_results = [
        {"cluster_id": "cuba_1", "significance_score": 9, "primary_domains": ["Geopolitics"]},
        {"cluster_id": "cuba_2_dup", "significance_score": 8, "primary_domains": ["Geopolitics"]},
        {"cluster_id": "already_48h", "significance_score": 8, "primary_domains": ["Technology"]},
    ]
    recent_48h = [
        {
            "story_id": "live-20261229-tsmc-kaohsiung-2nm",
            "headline": "TSMC expands Kaohsiung 2nm semiconductor wafer fab capacity",
            "dek": "Equipment installation accelerates at TSMC's Kaohsiung 2nm fab in southern Taiwan.",
        }
    ]
    selected, dropped = select_stage3_publish_queue(
        stage1_results,
        stage3_clusters,
        max_stories=8,
        recent_articles=recent_48h,
        use_embeddings=False,
    )
    assert [r["cluster_id"] for r in selected] == ["cuba_1"]
    # Parent cluster absorbed the second corroborating open-RSS outlet
    assert len(stage3_clusters["cuba_1"]["items"]) == 2
    drop_map = {d["cluster_id"]: d["reason"] for d in dropped}
    assert drop_map["cuba_2_dup"] == "duplicate_topic"
    assert drop_map["already_48h"] == "duplicate_recent_48h"


def test_sports_reserved_slots_league_tags_and_single_outlet_verified_fallback(
    tmp_path: Path,
) -> None:
    """(b) Sports gets reserved candidate/publish slots, explicit league classification, and 1-outlet verified sports fallback."""
    assert MAX_CANDIDATE_CLUSTERS >= 24
    assert MAX_LIVE_STORIES_PER_RUN >= 6

    # Verify explicit European football leagues, NBA, F1, Cricket, Tennis, Golf & Badminton classify into sports
    for sample_headline in (
        "Real Madrid beat Barcelona in El Clasico to top La Liga standings",
        "Inter Milan edge Juventus at San Siro in Serie A title race",
        "Bayern Munich defeat Leverkusen in Bundesliga top-of-table clash",
        "UEFA Champions League quarter-final draw pairs Arsenal with Bayern",
        "Autosport paddock report reveals Ferrari floor upgrade for Silverstone Grand Prix",
        "India clinch decisive Test series victory at Melbourne Cricket Ground",
        "Alcaraz outlasts Sinner in five-set Roland Garros semi-final",
        "Celtics defeat Lakers in overtime NBA clash",
    ):
        assert classify_cluster_lane([], [sample_headline]) == "sports", sample_headline

    # Build 6 distinct 2-outlet geopolitics clusters + 2 single-outlet verified sports reports (F1 paddock + La Liga transfer)
    items: list[dict] = []
    geo_topics = [
        ("MercoPress", "Buenos Aires Times", "LATAM", "Argentina central bank overhauls currency crawl band in Buenos Aires"),
        ("Daily Maverick (South Africa)", "Africanews", "AF", "South Africa coalition passes national transmission grid reform bill"),
        ("Al Jazeera English", "The National (UAE)", "ME", "Gulf energy ministers announce joint Red Sea maritime insurance facility"),
        ("The Straits Times", "CNA (Channel NewsAsia)", "SG", "Singapore MAS tightens cross-border digital payment licensing rules"),
        ("Yonhap News Agency English", "The Korea Herald", "KR", "Seoul unveils sovereign AI compute cluster funding for Korean chipmakers"),
        ("EL PAÍS English (Spain)", "Euronews", "EU", "Madrid and Brussels finalize Iberian high-speed rail grid interconnectors"),
    ]
    for idx, (out_a, out_b, reg, headline) in enumerate(geo_topics, start=1):
        items.append(
            _make_item(
                f"geo_a_{idx}",
                out_a,
                reg,
                headline,
                f"{headline}. Officials detailed implementation timelines and regional fiscal impacts.",
                ["Geopolitics", "Macroeconomics"],
            )
        )
        items.append(
            _make_item(
                f"geo_b_{idx}",
                out_b,
                reg,
                headline,
                f"{headline}. Analysts noted institutional consequences across regional markets.",
                ["Geopolitics", "Macroeconomics"],
            )
        )

    # Add 2 single-outlet verified sports reports (no second outlet matching the exact paddock/transfer report)
    items.append(
        _make_item(
            "autosport_01",
            "Autosport — Formula 1",
            "UK",
            "McLaren introduces revised front wing aero package in Formula 1 paddock",
            "McLaren engineers unveiled a revised carbon front wing assembly in the Formula 1 paddock ahead of qualifying.",
            ["Sports", "F1"],
        )
    )
    items.append(
        _make_item(
            "guardian_laliga_01",
            "The Guardian — La Liga",
            "EU",
            "Atletico Madrid trigger release clause to sign Villarreal playmaker in La Liga",
            "Atletico Madrid completed a five-year transfer deal after activating the Villarreal midfielder's La Liga release clause.",
            ["Sports", "Football", "La Liga"],
        )
    )
    # Add 1 single-outlet NON-sports item (must NOT trigger 1-outlet fallback)
    items.append(
        _make_item(
            "lone_geo_01",
            "Axios",
            "US",
            "Unmatched municipal zoning dispute in suburban county council",
            "County commissioners postponed a routine municipal zoning vote until next month.",
            ["Geopolitics"],
        )
    )

    clusters = build_candidate_clusters(items, use_embeddings=False)
    sports_clusters = [c for c in clusters if c["lane"] == "sports"]
    assert len(sports_clusters) == 2
    assert all(c["verified_sports_single_outlet"] is True for c in sports_clusters)
    assert not any("zoning dispute" in " ".join(c["headline_candidates"]).lower() for c in clusters)

    # Verify Stage 1 dry-run marks verified 1-outlet sports clusters publish-ready (>= 7/10)
    clusters_json = tmp_path / "clusters.json"
    scores_json = tmp_path / "scores.json"
    clusters_json.write_text(json.dumps({"candidate_clusters": clusters}), encoding="utf-8")
    scored = run_stage1(clusters_json, scores_json, dry_run=True)
    sports_ids = {c["cluster_id"] for c in sports_clusters}
    published_sports = [r for r in scored if r.cluster_id in sports_ids and r.should_publish]
    assert len(published_sports) == 2


def test_per_region_cap_prevents_us_and_russia_flooding_and_isolates_youtube_radars() -> None:
    """(c) Non-sports primary region cap prevents US and Russia/Ukraine flooding while exempting Sports and isolating YouTube radars."""
    assert MAX_STORIES_PER_PRIMARY_REGION == 4

    clusters_by_id: dict[str, dict] = {}
    publish_results: list[dict] = []

    # 4 distinct US geopolitics clusters + 4 distinct Russia/Ukraine clusters (even reported by UK/EU outlets!)
    us_headlines = [
        "US Senate passes federal border appropriations package in Washington",
        "White House announces new executive order on federal procurement",
        "Pentagon restructures Atlantic naval command headquarters in Virginia",
        "US Supreme Court hears arguments on interstate administrative authority",
    ]
    for i, hl in enumerate(us_headlines, start=1):
        cid = f"us_geo_{i}"
        clusters_by_id[cid] = {
            "lane": "geopolitics",
            "regions": ["US"],
            "headline_candidates": [hl],
            "items": [_make_item(cid, "NPR", "US", hl, hl, ["Geopolitics"])],
        }
        publish_results.append(
            {"cluster_id": cid, "significance_score": 10, "primary_domains": ["Geopolitics"], "primary_regions": ["US"]}
        )

    ru_ua_headlines = [
        "Kremlin announces winter conscription decree in Moscow",
        "Ukrainian parliament approves wartime defense tax amendment in Kyiv",
        "Black Sea grain corridor negotiations stall between Moscow and Kyiv",
        "Russian drones target Kharkiv rail logistics junction",
    ]
    for i, hl in enumerate(ru_ua_headlines, start=1):
        cid = f"ru_ua_{i}"
        # Even when outlet region is UK/EU, infer_primary_story_region maps Russia/Ukraine conflict to RU_UA
        clusters_by_id[cid] = {
            "lane": "geopolitics",
            "regions": ["UK", "EU"],
            "headline_candidates": [hl],
            "items": [_make_item(cid, "BBC News — World", "UK", hl, hl, ["Geopolitics"])],
        }
        assert infer_primary_story_region(clusters_by_id[cid], ["UK"]) == "RU_UA"
        publish_results.append(
            {"cluster_id": cid, "significance_score": 10, "primary_domains": ["Geopolitics"], "primary_regions": ["UK"]}
        )

    # Add balanced Sports (2), Markets (2), Tech (2), and Global Regions ME / AF / LATAM (3)
    balanced_specs = [
        ("sp_f1", "sports", "UK", ["Sports", "F1"], "Verstappen takes pole position at Monza Formula 1 Grand Prix"),
        ("sp_ucl", "sports", "EU", ["Sports", "Football"], "Real Madrid defeat Bayern in UEFA Champions League semi-final"),
        ("mkt_sg", "markets", "SG", ["Markets", "Macroeconomics"], "Business Times reports ASEAN bond yields ease after MAS policy review"),
        ("mkt_in", "markets", "IN", ["Markets", "Business"], "Indian equities rally as RBI holds repo interest rate steady in Mumbai"),
        ("tech_tw", "tech", "TW", ["Technology", "AI"], "DIGITIMES reports TSMC accelerates CoWoS AI chip packaging in Taiwan"),
        ("tech_kr", "tech", "KR", ["Technology", "Chips"], "Yonhap reports Samsung expands HBM4 memory wafer lines in Pyeongtaek"),
        ("glob_me", "geopolitics", "ME", ["Geopolitics"], "Saudi Arabia and Qatar sign Gulf cross-border rail treaty in Riyadh"),
        ("glob_af", "geopolitics", "AF", ["Geopolitics"], "African Union brokers Sudan humanitarian corridor talks in Addis Ababa"),
        ("glob_la", "geopolitics", "LATAM", ["Geopolitics"], "Brazil and Uruguay ratify Mercosur clean energy customs accord"),
    ]
    for cid, lane, reg, doms, hl in balanced_specs:
        clusters_by_id[cid] = {
            "lane": lane,
            "regions": [reg],
            "headline_candidates": [hl],
            "items": [_make_item(cid, "CNA (Channel NewsAsia)", reg, hl, hl, doms)],
        }
        publish_results.append(
            {"cluster_id": cid, "significance_score": 8, "primary_domains": doms, "primary_regions": [reg]}
        )

    selected, dropped = select_stage3_publish_queue(
        publish_results,
        clusters_by_id,
        max_stories=11,
        max_per_region=2,
        use_embeddings=False,
    )
    assert len(selected) == 11
    selected_regions = [
        infer_primary_story_region(clusters_by_id[r["cluster_id"]], r.get("primary_regions"))
        for r in selected
        if clusters_by_id[r["cluster_id"]]["lane"] != "sports"
    ]
    assert selected_regions.count("US") <= 2
    assert selected_regions.count("RU_UA") <= 2

    selected_ids = {r["cluster_id"] for r in selected}
    assert {"sp_f1", "sp_ucl"} <= selected_ids
    assert {"mkt_sg", "mkt_in"} <= selected_ids
    assert {"tech_tw", "tech_kr"} <= selected_ids
    # Geopolitics lane is capped at max 5 (2 US + 2 RU_UA + 1 Global Region)
    geo_selected = [
        r["cluster_id"] for r in selected if clusters_by_id[r["cluster_id"]]["lane"] == "geopolitics"
    ]
    assert len(geo_selected) == 5
    assert len({"glob_me", "glob_af", "glob_la"} & selected_ids) == 1

    # Verify every unselected cluster was explicitly logged
    assert len(selected) + len(dropped) == len(publish_results)

    # Also test pure region_cap enforcement when ONLY 4 US non-sports stories exist with max_per_region=2
    only_us_results = publish_results[:4]
    sel_us, drop_us = select_stage3_publish_queue(
        only_us_results,
        clusters_by_id,
        max_stories=8,
        max_per_region=2,
        use_embeddings=False,
    )
    assert len(sel_us) == 2
    assert len(drop_us) == 2
    assert all(d["reason"] == "region_cap" for d in drop_us)

    # Verify YouTube Topic Radars are never cited or listed in sources / source_outlets
    radar_cluster = {
        "cluster_id": "radar_test_01",
        "domains": ["Macroeconomics", "Business"],
        "regions": ["IN"],
        "headline_candidates": ["India sovereign bond inflows hit record pace"],
        "items": [
            _make_item(
                "mint_01",
                "Mint (Livemint)",
                "IN",
                "India sovereign bond inflows hit record pace",
                "Foreign portfolio inflows into Indian government bonds rose sharply after index inclusion.",
                ["Macroeconomics", "Markets"],
            ),
            _make_item(
                "groww_01",
                "Groww",
                "IN",
                "Why foreign investors are buying Indian bonds",
                "Topic radar video breakdown on bond index inflows.",
                ["Macroeconomics", "Markets"],
                feed_type="youtube_rss",
                topic_radar=True,
            ),
        ],
    }
    chunks = build_chunks_from_cluster(radar_cluster)
    sources = extract_cluster_sources(radar_cluster)
    assert len(chunks) >= 1 and all(c["outlet"] == "Mint (Livemint)" for c in chunks)
    assert [s["outlet"] for s in sources] == ["Mint (Livemint)"]
    norm_b = normalize_live_briefing_payload(
        {
            "headline": "Foreign inflows into Indian sovereign bonds accelerate",
            "dek": "Index inclusion drives institutional demand for Indian government debt.",
            "body": {
                "what_happened": "Foreign inflows into Indian sovereign bonds rose sharply.",
                "why_it_matters": "Lower yields reduce government borrowing costs.",
                "what_happens_next": "Monthly settlement data arrives next week.",
            },
            "include_gen_z_implications": False,
            "citations": {"what_happened": [chunks[0]["chunk_id"]], "why_it_matters": [chunks[0]["chunk_id"]], "what_happens_next": [], "gen_z_implications": []},
            "source_outlets": ["Mint (Livemint)", "Groww"],
        },
        radar_cluster,
        [c["chunk_id"] for c in chunks],
    )
    assert norm_b["source_outlets"] == ["Mint (Livemint)"]

    # Confirm registry summary counts reflect the expanded verified feeds
    sources_reg = parse_sources_registry()
    enabled_reg = [s for s in sources_reg if s.enabled]
    todo_reg = [s for s in sources_reg if not s.enabled]
    assert len(enabled_reg) >= 90
    assert len(todo_reg) <= 8


def test_model_router_module_level_pacing_guard(monkeypatch) -> None:
    import lib.model_router as mr

    assert mr.MIN_CALL_INTERVAL_S == 4.9
    monkeypatch.setattr(mr, "_LAST_CALL_MONOTONIC", None)

    clock = [100.0]
    slept: list[float] = []

    def _fake_clock() -> float:
        return clock[0]

    def _fake_sleep(seconds: float) -> None:
        slept.append(round(seconds, 2))
        clock[0] += seconds

    # First call does not sleep; second call 2.0s later sleeps 2.9s to honor 4.9s spacing
    assert mr._pace_before_live_call(4.9, sleep_fn=_fake_sleep, clock_fn=_fake_clock) == 0.0
    clock[0] += 2.0
    waited = mr._pace_before_live_call(4.9, sleep_fn=_fake_sleep, clock_fn=_fake_clock)
    assert round(waited, 2) == 2.9
    assert slept == [2.9]

    # Env var GEMINI_MIN_INTERVAL_S overrides default
    monkeypatch.setenv("GEMINI_MIN_INTERVAL_S", "4.5")
    assert mr._resolve_min_call_interval() == 4.5


def test_two_pass_stage3_selector_min2_max5_per_lane_and_20_story_rollover() -> None:
    """Verify 2-pass Stage 3 selector:
    1) Each lane gets >= 2 slots when available,
    2) No lane exceeds 5 slots even with 8 high-scoring candidates (and US/NBA sports are exempt from region cap),
    3) Total reaches up to 20 and unused lane slots roll over cleanly by composite score.
    """
    assert MAX_CANDIDATE_CLUSTERS == 40
    assert LANE_CANDIDATE_QUOTAS == {
        "sports": 12,
        "markets": 8,
        "tech": 8,
        "geopolitics": 12,
    }
    assert MAX_LIVE_STORIES_PER_RUN == 20
    assert MIN_QUOTA_PER_LANE == 2
    assert MAX_QUOTA_PER_LANE == 5

    # Verify composite score formula: significance_score + min(outlet_count, 6) * 0.25
    assert (
        compute_cluster_composite_score(
            {"significance_score": 8}, {"outlet_count": 6}
        )
        == 9.5
    )
    assert (
        compute_cluster_composite_score(
            {"significance_score": 9}, {"outlet_count": 1}
        )
        == 9.25
    )

    # Case A: Full 20-story slate where every lane has 7-8 candidates (including 8 US/NBA sports games).
    # Sports must NOT be truncated at 4 by regional caps, and NO lane may exceed 5 -> exact 5+5+5+5 = 20!
    full_clusters: dict[str, dict] = {}
    full_candidates: list[dict] = []
    non_sports_regions = ["US", "EU", "SG", "IN", "ME", "LATAM", "AF", "KR"]
    for idx in range(1, 9):
        # 8 US NBA sports candidates (all region="US")
        sp_id = f"sports_nba_{idx}"
        full_clusters[sp_id] = {
            "lane": "sports",
            "outlet_count": 4,
            "regions": ["US"],
            "headline_candidates": [f"NBA playoff game {idx} overtime result"],
        }
        full_candidates.append(
            {"cluster_id": sp_id, "significance_score": 10, "primary_regions": ["US"]}
        )

        for lane, base_score in (("markets", 9), ("tech", 8), ("geopolitics", 10)):
            cid = f"{lane}_{idx}"
            reg = non_sports_regions[idx - 1]
            full_clusters[cid] = {
                "lane": lane,
                "outlet_count": 3,
                "regions": [reg],
                "headline_candidates": [f"Distinct {lane} headline {idx} in {reg}"],
            }
            full_candidates.append(
                {"cluster_id": cid, "significance_score": base_score, "primary_regions": [reg]}
            )

    selected_20, dropped_20, lane_counts_20 = select_clusters_for_stage3(
        full_candidates,
        full_clusters,
        max_stories=20,
        min_per_lane=2,
        max_per_lane=5,
        max_per_region=4,
    )
    assert len(selected_20) == 20
    assert lane_counts_20 == {
        "sports": 5,
        "markets": 5,
        "tech": 5,
        "geopolitics": 5,
    }
    assert all(count <= 5 for count in lane_counts_20.values())
    assert any(d["reason"] == "lane_cap" for d in dropped_20)
    assert len(selected_20) + len(dropped_20) == len(full_candidates)

    # Case B: Tight 10-story cap where Geopolitics & Sports have 7 candidates at 10/10,
    # while Tech and Markets have 2 candidates at 7/10 -> Pass 1 guarantees Tech=2 and Markets=2!
    selected_10, _dropped_10, lane_counts_10 = select_clusters_for_stage3(
        full_candidates,
        full_clusters,
        max_stories=10,
        min_per_lane=2,
        max_per_lane=5,
    )
    assert len(selected_10) == 10
    assert lane_counts_10["tech"] >= 2
    assert lane_counts_10["markets"] >= 2
    assert lane_counts_10["sports"] >= 2
    assert lane_counts_10["geopolitics"] >= 2
    assert all(count <= 5 for count in lane_counts_10.values())

    # Case C: Rollover + composite-score ordering when Tech has only 1 candidate (< 2 min quota)
    # and Markets has only 3 candidates, with max_stories=14 -> unused Tech reserved slot rolls over
    # cleanly so total reaches 14 (Sports=5, Geopolitics=5, Markets=3, Tech=1) without any lane > 5!
    rollover_clusters: dict[str, dict] = {}
    rollover_candidates: list[dict] = []

    rollover_clusters["tech_only_1"] = {
        "lane": "tech",
        "outlet_count": 2,
        "regions": ["TW"],
        "headline_candidates": ["Single tech candidate"],
    }
    rollover_candidates.append({"cluster_id": "tech_only_1", "significance_score": 7, "primary_regions": ["TW"]})

    for idx in range(1, 4):
        cid = f"mkt_roll_{idx}"
        reg = non_sports_regions[idx]
        # Give mkt_roll_3 score=8 with 6 outlets (composite 9.50) so it beats a score=9, 1-outlet item (9.25)
        outlets = 6 if idx == 3 else 2
        rollover_clusters[cid] = {
            "lane": "markets",
            "outlet_count": outlets,
            "regions": [reg],
            "headline_candidates": [f"Markets rollover candidate {idx}"],
        }
        rollover_candidates.append({"cluster_id": cid, "significance_score": 8, "primary_regions": [reg]})

    for lane in ("sports", "geopolitics"):
        for idx in range(1, 8):
            cid = f"{lane}_roll_{idx}"
            reg = non_sports_regions[idx % len(non_sports_regions)]
            rollover_clusters[cid] = {
                "lane": lane,
                "outlet_count": 1,
                "regions": [reg],
                "headline_candidates": [f"{lane} candidate {idx}"],
            }
            rollover_candidates.append({"cluster_id": cid, "significance_score": 9, "primary_regions": [reg]})

    selected_roll, _dropped_roll, counts_roll = select_clusters_for_stage3(
        rollover_candidates,
        rollover_clusters,
        max_stories=14,
        min_per_lane=2,
        max_per_lane=5,
        max_per_region=4,
    )
    assert len(selected_roll) == 14
    assert counts_roll == {
        "sports": 5,
        "markets": 3,
        "tech": 1,
        "geopolitics": 5,
    }
    # Verify composite score (8 + 6*0.25 = 9.50) ranked mkt_roll_3 ahead of 9 + 1*0.25 = 9.25 Pass-2 contenders
    selected_roll_ids = [r["cluster_id"] for r in selected_roll]
    assert "mkt_roll_3" in selected_roll_ids


def test_french_pm_lecornu_cyberattack_headline_never_tagged_sports_or_football() -> None:
    """Regression test: Geopolitics/AI cyberattack articles containing words like defense, attack,
    national, goal, match, league, transfer, club, or right-winger must NEVER be tagged Sports or Football.
    """
    from pipeline.ingest import derive_cluster_domains, infer_sports_subtags

    headline = (
        "French PM Lecornu Blames AI for Industrial-Scale Cyberattacks After Parliament Site Defaced"
    )
    tricky_body = (
        "French Prime Minister Sebastien Lecornu warned national defense officials that AI tools "
        "enabled industrial-scale cyberattacks after the National Assembly site was defaced. "
        "Right-winger opposition MPs argued the attack's goal was to match foreign league capabilities "
        "and disrupt cross-border data transfer across the European club of allies."
    )
    # Include general Table 1 outlets whose feed-level domains include 'Sports (Football)'
    items = [
        _make_item(
            "dw_cyber_01",
            "Deutsche Welle (DW) English",
            "EU",
            headline,
            tricky_body,
            ["Geopolitics", "Macroeconomics", "Technology", "Sports (Football)"],
        ),
        _make_item(
            "f24_cyber_01",
            "FRANCE 24 English",
            "EU",
            headline,
            tricky_body,
            ["Geopolitics", "Defense", "Policy", "AI"],
        ),
    ]

    assert infer_sports_subtags(items, headline) == []
    lane = classify_cluster_lane(items, [headline])
    assert lane in {"geopolitics", "tech"}
    assert lane != "sports"

    assert (
        classify_cluster_lane(
            items,
            [headline],
            primary_domains=["Geopolitics", "Defense", "Policy", "AI"],
        )
        == "geopolitics"
    )

    derived_domains = derive_cluster_domains(items, lane)
    lowered_derived = {d.lower() for d in derived_domains}
    assert "sports" not in lowered_derived
    assert "football" not in lowered_derived

    # Even if an LLM hallucinated 'Football' into raw Stage 3 domains on a geopolitics cluster, it is stripped
    cluster = {
        "cluster_id": "event_lecornu_cyber",
        "lane": lane,
        "domains": ["Geopolitics", "Defense", "Policy", "AI"],
        "regions": ["EU"],
        "headline_candidates": [headline],
        "items": items,
    }
    allowed = [cid for it in items for cid in it["chunk_ids"]]
    norm_briefing = normalize_live_briefing_payload(
        {
            "headline": headline,
            "dek": "French officials warn AI accelerated coordinated cyberattacks against parliamentary infrastructure.",
            "domains": ["Geopolitics", "Defense", "Policy", "AI", "Football"],
            "regions": ["EU"],
            "body": {
                "what_happened": tricky_body,
                "why_it_matters": "State infrastructure faces automated intrusion attempts.",
                "what_happens_next": "French cyber defense agencies will audit parliamentary networks.",
            },
            "include_gen_z_implications": False,
            "citations": {
                "what_happened": [allowed[0]],
                "why_it_matters": [allowed[1]],
                "what_happens_next": [],
                "gen_z_implications": [],
            },
            "source_outlets": ["Deutsche Welle (DW) English", "FRANCE 24 English"],
        },
        cluster,
        allowed,
    )
    norm_domains_low = {d.lower() for d in norm_briefing["domains"]}
    assert "sports" not in norm_domains_low
    assert "football" not in norm_domains_low

    # Meanwhile, a verified Table 3 football story cleanly receives both 'Sports' and 'Football'
    verified_fb_item = _make_item(
        "guardian_ll_01",
        "The Guardian — La Liga",
        "EU",
        "Real Madrid beat Barcelona in La Liga title clash",
        "Jude Bellingham scored late as Real Madrid defeated Barcelona at the Bernabeu.",
        ["Sports", "La Liga"],
    )
    fb_lane = classify_cluster_lane([verified_fb_item], [verified_fb_item["title"]])
    assert fb_lane == "sports"
    fb_domains = derive_cluster_domains([verified_fb_item], fb_lane)
    assert "Sports" in fb_domains and "Football" in fb_domains
