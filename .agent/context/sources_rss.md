# SPLTNEWS (Project Prism) — Source Registry: Open RSS + Paywalled-Outlet YouTube

> Audience: Gen Z / university students (18–25), Singapore + global.
> Regions: EU, UK, SG, TW, KR, CN, IN, US.
> Domains: Geopolitics, Macroeconomics, Business, Markets, AI, Semiconductors/Chips, Technology, Sports (Football, Cricket, Tennis, Basketball, F1).

## Rules (non-negotiable)

1. **Never bypass a paywall.** No credential sharing, archive mirrors, text-extraction proxies, or scraping paywalled article bodies.
2. For paywalled outlets, monitor **only** their free public YouTube RSS feed (Table 2). Use title/description/public captions only where the platform terms allow; always link back to the original.
3. For open RSS, store headline, summary supplied by the feed, timestamp, canonical URL, and outlet metadata. Fetch full text only if the outlet's terms/robots allow it; otherwise work from feed-supplied text.
4. `TODO_VERIFY_*` URLs are placeholders: the ingester **must skip** them until a human replaces them with a tested feed URL. Do not guess-fix them in code.
5. Poll politely (e.g. every 15–30 min, conditional GET / ETag, identifiable User-Agent with contact), dedupe by canonical URL + GUID, and keep an audit log of feed health.
6. Bias prior is a **starting prior only**, on a continuous scale: `-1.0` Left, `0.0` Center, `+1.0` Right, in the spirit of AllSides / Ad Fontes rubrics. It is not an official score from either organisation. Recalibrate from labelled SPLTNEWS data; never present the prior to readers as a measured fact about an individual article.
7. Left–Right maps imperfectly outside the US/UK/EU. For CN state media, a positive prior encodes *pro-establishment / nationalist* positioning for clustering purposes, not Western conservatism. For SG outlets, priors reflect establishment proximity more than party ideology. Keep a `bias_notes` field in code for these cases.

## Table 1 — Open RSS outlets (32; 4 per region)

| Outlet | Region | Open RSS URL (or placeholder if uncertain) | Bias Prior (-1.0 to +1.0) | Primary Domains |
|---|---|---|---:|---|
| Euronews | EU | https://www.euronews.com/rss | -0.10 | Geopolitics, Macroeconomics, Business, Technology |
| Deutsche Welle (DW) English | EU | https://rss.dw.com/rdf/rss-en-all | -0.20 | Geopolitics, Macroeconomics, Technology, Sports (Football) |
| FRANCE 24 English | EU | https://www.france24.com/en/rss | -0.15 | Geopolitics, Macroeconomics, Business |
| POLITICO Europe | EU | https://www.politico.eu/feed/ | -0.05 | Geopolitics, Macroeconomics, Technology, AI |
| BBC News — World | UK | https://feeds.bbci.co.uk/news/world/rss.xml | -0.10 | Geopolitics, Macroeconomics, Technology, Sports |
| The Guardian — World | UK | https://www.theguardian.com/world/rss | -0.55 | Geopolitics, Macroeconomics, AI, Technology, Sports (Football, Cricket, Tennis) |
| Sky News — World | UK | https://feeds.skynews.com/feeds/rss/world.xml | +0.05 | Geopolitics, Business, Markets, Sports (Football, F1) |
| The Independent — World | UK | https://www.independent.co.uk/news/world/rss | -0.35 | Geopolitics, Business, Technology, Sports |
| CNA (Channel NewsAsia) | SG | https://www.channelnewsasia.com/rss/latest_cna_frontpage_rss.xml | +0.10 | Geopolitics, Macroeconomics, Business, Markets, AI, Technology, Sports |
| TODAY | SG | TODO_VERIFY_TODAY_RSS_URL | +0.10 | Macroeconomics, Business, Technology, Sports |
| The Straits Times | SG | TODO_VERIFY_STRAITS_TIMES_RSS_URL | +0.15 | Geopolitics, Macroeconomics, Business, Markets, Technology, Sports |
| The Business Times (Singapore) | SG | TODO_VERIFY_BUSINESS_TIMES_SG_RSS_URL | +0.20 | Macroeconomics, Business, Markets, Semiconductors/Chips |
| Focus Taiwan (CNA English) | TW | TODO_VERIFY_FOCUS_TAIWAN_RSS_URL | 0.00 | Geopolitics, Macroeconomics, Semiconductors/Chips, Technology |
| Taipei Times | TW | TODO_VERIFY_TAIPEI_TIMES_RSS_URL | -0.15 | Geopolitics, Macroeconomics, Business, Sports (Basketball) |
| Taiwan News | TW | TODO_VERIFY_TAIWAN_NEWS_RSS_URL | -0.15 | Geopolitics, Technology, Semiconductors/Chips, Business |
| DIGITIMES Asia | TW | TODO_VERIFY_DIGITIMES_RSS_URL | +0.05 | Semiconductors/Chips, AI, Technology, Business |
| Yonhap News Agency English | KR | TODO_VERIFY_YONHAP_ENGLISH_RSS_URL | 0.00 | Geopolitics, Macroeconomics, Business, Semiconductors/Chips, Sports |
| The Korea Herald | KR | TODO_VERIFY_KOREA_HERALD_RSS_URL | +0.10 | Geopolitics, Business, Technology, AI, Sports |
| Korea JoongAng Daily | KR | TODO_VERIFY_KOREA_JOONGANG_DAILY_RSS_URL | +0.35 | Geopolitics, Macroeconomics, Business, Markets |
| Arirang News | KR | TODO_VERIFY_ARIRANG_RSS_URL | 0.00 | Geopolitics, Macroeconomics, Technology, Sports |
| South China Morning Post | CN | https://www.scmp.com/rss/91/feed | -0.05 | Geopolitics, Macroeconomics, Business, Markets, AI, Semiconductors/Chips |
| Xinhua English | CN | TODO_VERIFY_XINHUA_ENGLISH_RSS_URL | +0.60 | Geopolitics, Macroeconomics, Business, Technology |
| CGTN | CN | TODO_VERIFY_CGTN_RSS_URL | +0.60 | Geopolitics, Macroeconomics, Business, Technology |
| Sixth Tone | CN | TODO_VERIFY_SIXTH_TONE_RSS_URL | +0.20 | Geopolitics, Technology, Business, Sports |
| The Hindu | IN | https://www.thehindu.com/feeder/default.rss | -0.35 | Geopolitics, Macroeconomics, Business, Technology, Sports (Cricket, Tennis) |
| The Indian Express | IN | https://indianexpress.com/feed/ | -0.10 | Geopolitics, Macroeconomics, Business, AI, Sports (Cricket, Football) |
| NDTV | IN | https://feeds.feedburner.com/ndtvnews-top-stories | -0.20 | Geopolitics, Macroeconomics, Markets, Technology, Sports (Cricket) |
| Mint (Livemint) | IN | https://www.livemint.com/rss/news | +0.25 | Macroeconomics, Business, Markets, AI, Technology |
| NPR | US | https://feeds.npr.org/1001/rss.xml | -0.45 | Geopolitics, Macroeconomics, AI, Technology, Sports |
| Fox News | US | https://moxie.foxnews.com/google-publisher/latest.xml | +0.65 | Geopolitics, Macroeconomics, Business, Sports |
| CNBC | US | https://www.cnbc.com/id/100003114/device/rss/rss.html | +0.15 | Macroeconomics, Business, Markets, AI, Semiconductors/Chips |
| Axios | US | https://api.axios.com/feed/ | -0.25 | Geopolitics, Macroeconomics, Business, AI, Technology |

## Table 2 — Paywalled outlets: free public YouTube RSS only (6)

Pattern: `https://www.youtube.com/feeds/videos.xml?channel_id=CHANNEL_ID`
Ingest title, description, publish time, and video URL only. Do not fetch or reconstruct the paywalled article. Note: YouTube feeds typically expose only the most recent uploads and may mix in Shorts/live items — filter by duration/type downstream if needed.

| Outlet | Region | YouTube Channel | Open RSS URL (or placeholder if uncertain) | Bias Prior (-1.0 to +1.0) | Primary Domains |
|---|---|---|---|---:|---|
| Financial Times | UK | Financial Times (@FinancialTimes) | https://www.youtube.com/feeds/videos.xml?channel_id=UCoUxsWakJucWg46KW5RsvPw | +0.15 | Macroeconomics, Business, Markets, Geopolitics, AI |
| The Wall Street Journal | US | The Wall Street Journal (@wsj) | https://www.youtube.com/feeds/videos.xml?channel_id=UCK7tptUDHh-RYDsdxO1-5QQ | +0.45 | Macroeconomics, Business, Markets, Technology |
| Bloomberg | US | Bloomberg Television / Markets & Finance (@markets) | https://www.youtube.com/feeds/videos.xml?channel_id=UCIALMKvObZNtJ6AmdCLP7Lg | +0.10 | Macroeconomics, Business, Markets, AI, Semiconductors/Chips |
| The Economist | UK | The Economist (@TheEconomist) | https://www.youtube.com/feeds/videos.xml?channel_id=UC0p5jTq6Xx_DosDFxVXnWaQ | +0.20 | Geopolitics, Macroeconomics, Business, AI, Technology |
| Nikkei Asia | CN* | Nikkei Asia (@nikkeiasia) | https://www.youtube.com/feeds/videos.xml?channel_id=UCg5HQ8yI3f43ogvFJyVMfhQ | +0.15 | Geopolitics, Macroeconomics, Business, Semiconductors/Chips, Technology |
| The Economic Times | IN | ET Now (@etnow) — Economic Times' business-TV channel | https://www.youtube.com/feeds/videos.xml?channel_id=TODO_VERIFY_ET_NOW_CHANNEL_ID | +0.30 | Macroeconomics, Business, Markets, Technology |

\* Nikkei Asia is Japan-headquartered with pan-Asia coverage; `CN` here means "primary relevance to the CN/Asia chip-and-trade beat", not country of origin. If your schema requires origin country, store `region_origin=JP`, `region_coverage=CN,SG,TW,KR,IN`.

## Table 3 — Dedicated Sports Open RSS outlets (15; Football/Premier League, Basketball/NBA, F1, Cricket, Tennis)

| Outlet | Region | Open RSS URL (or placeholder if uncertain) | Bias Prior (-1.0 to +1.0) | Primary Domains |
|---|---|---|---:|---|
| BBC Sport — Football | UK | https://feeds.bbci.co.uk/sport/football/rss.xml | -0.10 | Sports, Football |
| Sky Sports — Football | UK | https://www.skysports.com/rss/11095 | +0.05 | Sports, Football |
| ESPN FC | US | https://www.espn.com/espn/rss/soccer/news | 0.00 | Sports, Football |
| The Guardian — Football | UK | https://www.theguardian.com/football/rss | -0.35 | Sports, Football |
| CBS Sports — Soccer | US | https://www.cbssports.com/rss/headlines/soccer/ | 0.00 | Sports, Football |
| ESPN — NBA | US | https://www.espn.com/espn/rss/nba/news | 0.00 | Sports, Basketball |
| CBS Sports — NBA | US | https://www.cbssports.com/rss/headlines/nba/ | 0.00 | Sports, Basketball |
| The Guardian — NBA | UK | https://www.theguardian.com/sport/nba/rss | -0.35 | Sports, Basketball |
| Yahoo Sports — NBA | US | https://sports.yahoo.com/nba/rss.xml | 0.00 | Sports, Basketball |
| BBC Sport — Formula 1 | UK | https://feeds.bbci.co.uk/sport/formula1/rss.xml | -0.10 | Sports, F1 |
| The Guardian — Formula One | UK | https://www.theguardian.com/sport/formulaone/rss | -0.35 | Sports, F1 |
| ESPNcricinfo | IN | https://www.espncricinfo.com/rss/content/story/feeds/0.xml | 0.00 | Sports, Cricket |
| BBC Sport — Cricket | UK | https://feeds.bbci.co.uk/sport/cricket/rss.xml | -0.10 | Sports, Cricket |
| BBC Sport — Tennis | UK | https://feeds.bbci.co.uk/sport/tennis/rss.xml | -0.10 | Sports, Tennis |
| ESPN — Tennis | US | https://www.espn.com/espn/rss/tennis/news | 0.00 | Sports, Tennis |

## Implementation notes

- Suggested source record: `{id, outlet, region, feed_url, feed_type: "rss"|"youtube_rss", bias_prior, domains[], paywalled: bool, enabled: bool, last_ok_at, consecutive_failures}`.
- Set `enabled=false` automatically for any `TODO_VERIFY_*` URL and after repeated 404/410s; alert instead of silently retrying forever.
- Chunk IDs for citation must be stable and source-prefixed, e.g. `cna_02:S1`, `ndtv_01:S4` (`<source_slug>_<article_seq>:S<sentence_or_chunk_seq>`).
- Keep opinion/analysis labelled separately from straight news in metadata; bias calibration should not conflate the two.
