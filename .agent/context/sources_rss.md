# SPLTNEWS (Project Prism) — Source Registry: Open RSS + YouTube Topic Radars

> Audience: Gen Z / university students (18–25), Singapore + global.
> Core & Expanded Regions: EU (incl. Spain, Hungary), UK, SG, TW, KR, CN, IN, US + Middle East & Gulf (`ME`), South & SE Asia (`SA`, `SEA`), Africa (`AF`), Latin America (`LATAM`), Canada (`CA`), Australia (`AU`).
> Domains: Geopolitics, Macroeconomics, Business, Markets, AI, Semiconductors/Chips, Technology, Sports (Football — Premier League, La Liga, Serie A, Bundesliga, Champions League; Basketball/NBA; Formula 1; Cricket; Tennis; Golf; Badminton).

## Rules (non-negotiable)

1. **Never bypass a paywall.** No credential sharing, archive mirrors, text-extraction proxies, or scraping paywalled article bodies.
2. **YouTube Topic Radars (Table 2) are STRICTLY for topic discovery & angle scouting — NEVER cited or quoted as factual sources.** Ingest public title, description, publish time, and video URL only to detect breaking topics and analytical angles; cross-verify and cite 100% of facts exclusively from open-text RSS journalism (Tables 1, 3, and 4).
3. For open RSS, store headline, summary supplied by the feed, timestamp, canonical URL, and outlet metadata. Fetch full text via `trafilatura` only if the outlet's terms/robots allow it; otherwise work from feed-supplied text.
4. `TODO_VERIFY_*` URLs are placeholders for feeds that block automated fetching (HTTP 403/timeout) or lack a verified public XML endpoint: the ingester **must skip** them (`enabled=false`) until verified live (`HTTP 200` + valid XML). Never guess URLs.
5. Poll politely (conditional GET / identifiable User-Agent), dedupe by canonical URL SHA-256 + cosine similarity, and keep an audit log of feed health.
6. Bias prior is a **starting prior only**, on a continuous scale: `-1.0` Left, `0.0` Center, `+1.0` Right, in the spirit of AllSides / Ad Fontes rubrics. Never present the prior to readers as a measured fact about an individual article.
7. Left–Right maps imperfectly outside the US/UK/EU. For state-aligned media (e.g., CN, IR, TR, AZ, Gulf), a positive prior encodes *pro-establishment / state-aligned* positioning for clustering diversity rather than Western fiscal conservatism.

## Table 1 — Core 8-Region Open RSS outlets (32; 4 per region)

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
| The Straits Times | SG | https://www.straitstimes.com/news/singapore/rss.xml | +0.15 | Geopolitics, Macroeconomics, Business, Markets, Technology, Sports |
| The Business Times (Singapore) | SG | https://www.businesstimes.com.sg/rss.xml | +0.20 | Macroeconomics, Business, Markets, Semiconductors/Chips |
| Focus Taiwan (CNA English) | TW | https://feeds.feedburner.com/rsscna/engnews | 0.00 | Geopolitics, Macroeconomics, Semiconductors/Chips, Technology |
| Taipei Times | TW | https://www.taipeitimes.com/xml/index.rss | -0.15 | Geopolitics, Macroeconomics, Business, Sports (Basketball) |
| Taiwan News | TW | TODO_VERIFY_TAIWAN_NEWS_RSS_URL | -0.15 | Geopolitics, Technology, Semiconductors/Chips, Business |
| DIGITIMES Asia | TW | https://www.digitimes.com/rss/daily.xml | +0.05 | Semiconductors/Chips, AI, Technology, Business |
| Yonhap News Agency English | KR | https://en.yna.co.kr/RSS/news.xml | 0.00 | Geopolitics, Macroeconomics, Business, Semiconductors/Chips, Sports |
| The Korea Herald | KR | https://www.koreaherald.com/rss/newsAll | +0.10 | Geopolitics, Business, Technology, AI, Sports |
| Korea JoongAng Daily | KR | TODO_VERIFY_KOREA_JOONGANG_DAILY_RSS_URL | +0.35 | Geopolitics, Macroeconomics, Business, Markets |
| Arirang News | KR | TODO_VERIFY_ARIRANG_RSS_URL | 0.00 | Geopolitics, Macroeconomics, Technology, Sports |
| South China Morning Post | CN | https://www.scmp.com/rss/91/feed | -0.05 | Geopolitics, Macroeconomics, Business, Markets, AI, Semiconductors/Chips |
| Xinhua English | CN | https://english.news.cn/rss/worldrss.xml | +0.60 | Geopolitics, Macroeconomics, Business, Technology |
| CGTN | CN | https://www.cgtn.com/subscribe/rss/section/world.xml | +0.60 | Geopolitics, Macroeconomics, Business, Technology |
| Sixth Tone | CN | https://www.sixthtone.com/rss | +0.20 | Geopolitics, Technology, Business, Sports |
| The Hindu | IN | https://www.thehindu.com/feeder/default.rss | -0.35 | Geopolitics, Macroeconomics, Business, Technology, Sports (Cricket, Tennis) |
| The Indian Express | IN | https://indianexpress.com/feed/ | -0.10 | Geopolitics, Macroeconomics, Business, AI, Sports (Cricket, Football) |
| NDTV | IN | https://feeds.feedburner.com/ndtvnews-top-stories | -0.20 | Geopolitics, Macroeconomics, Markets, Technology, Sports (Cricket) |
| Mint (Livemint) | IN | https://www.livemint.com/rss/news | +0.25 | Macroeconomics, Business, Markets, AI, Technology |
| NPR | US | https://feeds.npr.org/1001/rss.xml | -0.45 | Geopolitics, Macroeconomics, AI, Technology, Sports |
| Fox News | US | https://moxie.foxnews.com/google-publisher/latest.xml | +0.65 | Geopolitics, Macroeconomics, Business, Sports |
| CNBC | US | https://www.cnbc.com/id/100003114/device/rss/rss.html | +0.15 | Macroeconomics, Business, Markets, AI, Semiconductors/Chips |
| Axios | US | https://api.axios.com/feed/ | -0.25 | Geopolitics, Macroeconomics, Business, AI, Technology |

## Table 2 — YouTube Topic Radars & Paywalled Outlets: Free Public YouTube RSS Only (15)

Pattern: `https://www.youtube.com/feeds/videos.xml?channel_id=CHANNEL_ID`
**Topic Discovery Only:** Ingest public title, description, publish time, and video URL strictly for topic discovery and angle scouting. **NEVER** cite or quote YouTube radar items as factual evidence chunks in Stage 3 briefings or Facets; all published facts must be cross-verified and cited from open-text RSS articles.

| Outlet | Region | YouTube Channel | Open RSS URL (or placeholder if uncertain) | Bias Prior (-1.0 to +1.0) | Primary Domains |
|---|---|---|---|---:|---|
| Financial Times | UK | Financial Times (@FinancialTimes) | https://www.youtube.com/feeds/videos.xml?channel_id=UCoUxsWakJucWg46KW5RsvPw | +0.15 | Macroeconomics, Business, Markets, Geopolitics, AI |
| The Wall Street Journal | US | The Wall Street Journal (@wsj) | https://www.youtube.com/feeds/videos.xml?channel_id=UCK7tptUDHh-RYDsdxO1-5QQ | +0.45 | Macroeconomics, Business, Markets, Technology |
| Bloomberg | US | Bloomberg Television / Markets & Finance (@markets) | https://www.youtube.com/feeds/videos.xml?channel_id=UCIALMKvObZNtJ6AmdCLP7Lg | +0.10 | Macroeconomics, Business, Markets, AI, Semiconductors/Chips |
| Bloomberg Originals | US | Bloomberg Originals (@business) | https://www.youtube.com/feeds/videos.xml?channel_id=UCUMZ7gohGI9HcU9VNsr2FJQ | +0.10 | Macroeconomics, Business, Markets, Technology, Geopolitics |
| The Economist | UK | The Economist (@TheEconomist) | https://www.youtube.com/feeds/videos.xml?channel_id=UC0p5jTq6Xx_DosDFxVXnWaQ | +0.20 | Geopolitics, Macroeconomics, Business, AI, Technology |
| Nikkei Asia | CN* | Nikkei Asia (@nikkeiasia) | https://www.youtube.com/feeds/videos.xml?channel_id=UCg5HQ8yI3f43ogvFJyVMfhQ | +0.15 | Geopolitics, Macroeconomics, Business, Semiconductors/Chips, Technology |
| The Economic Times | IN | ET Now (@ETNow) — Economic Times' business-TV channel | https://www.youtube.com/feeds/videos.xml?channel_id=UCI_mwTKUhicNzFrhm33MzBQ | +0.30 | Macroeconomics, Business, Markets, Technology |
| TLDR News Global | GLOBAL | TLDR News Global (@TLDRnewsGLOBAL) | https://www.youtube.com/feeds/videos.xml?channel_id=UC-uhvujip5deVcEtLxnW8qg | 0.00 | Geopolitics, Macroeconomics |
| TLDR Business | GLOBAL | TLDR Business (@TLDRbusiness) | https://www.youtube.com/feeds/videos.xml?channel_id=UCEVRlkXYhvrtfdqRNvydl3w | +0.05 | Macroeconomics, Business, Markets, Technology |
| TLDR News EU | EU | TLDR News EU (@TLDRnewsEU) | https://www.youtube.com/feeds/videos.xml?channel_id=UC-eegKVWEgBCa4OzjnK_PtA | -0.05 | Geopolitics, Macroeconomics, Business |
| TLDR News UK | UK | TLDR News (@TLDRnews) | https://www.youtube.com/feeds/videos.xml?channel_id=UCSMqateX8OA2s1wsOR2EgJA | -0.05 | Geopolitics, Macroeconomics, Business |
| How Money Works | US | How Money Works (@HowMoneyWorks) | https://www.youtube.com/feeds/videos.xml?channel_id=UCkCGANrihzExmu9QiqZpPlQ | -0.10 | Macroeconomics, Business, Markets |
| Groww | IN | Groww (@Groww) | https://www.youtube.com/feeds/videos.xml?channel_id=UCw5TLrz3qADabwezTEcOmgQ | +0.10 | Macroeconomics, Business, Markets |
| StockEdge | IN | StockEdge (@StockEdge) | https://www.youtube.com/feeds/videos.xml?channel_id=UCmkNoDHBfKzPnXWTNoYQc7A | +0.15 | Business, Markets, Macroeconomics |
| upGrad | IN | upGrad (@upGrad_edu) | https://www.youtube.com/feeds/videos.xml?channel_id=UCO3pT4ZI8x2RVqYWxxcrZsw | +0.10 | Business, Technology, AI |

\* Nikkei Asia is Japan-headquartered with pan-Asia coverage; `CN` here means "primary relevance to the CN/Asia chip-and-trade beat", not country of origin.

## Table 3 — Dedicated Sports & League Open RSS outlets (32; PL, La Liga, Serie A, Bundesliga, UCL, NBA, F1, Cricket, Tennis, Golf, Badminton)

| Outlet | Region | Open RSS URL (or placeholder if uncertain) | Bias Prior (-1.0 to +1.0) | Primary Domains |
|---|---|---|---:|---|
| The Athletic | US | https://theathletic.com/rss-feed/ | 0.00 | Sports, Football, Basketball, F1, Tennis |
| BBC Sport — Football | UK | https://feeds.bbci.co.uk/sport/football/rss.xml | -0.10 | Sports, Football |
| Sky Sports — Football | UK | https://www.skysports.com/rss/11095 | +0.05 | Sports, Football |
| ESPN FC | US | https://www.espn.com/espn/rss/soccer/news | 0.00 | Sports, Football |
| The Guardian — Football | UK | https://www.theguardian.com/football/rss | -0.35 | Sports, Football |
| CBS Sports — Soccer | US | https://www.cbssports.com/rss/headlines/soccer/ | 0.00 | Sports, Football |
| BBC Sport — Premier League | UK | https://feeds.bbci.co.uk/sport/football/premier-league/rss.xml | -0.10 | Sports, Football, Premier League |
| The Guardian — Premier League | UK | https://www.theguardian.com/football/premierleague/rss | -0.35 | Sports, Football, Premier League |
| BBC Sport — Champions League | EU | https://feeds.bbci.co.uk/sport/football/champions-league/rss.xml | -0.10 | Sports, Football, Champions League |
| The Guardian — Champions League | EU | https://www.theguardian.com/football/championsleague/rss | -0.35 | Sports, Football, Champions League |
| BBC Sport — La Liga | EU | https://feeds.bbci.co.uk/sport/football/spanish-la-liga/rss.xml | -0.10 | Sports, Football, La Liga |
| The Guardian — La Liga | EU | https://www.theguardian.com/football/laligafootball/rss | -0.35 | Sports, Football, La Liga |
| BBC Sport — Serie A | EU | https://feeds.bbci.co.uk/sport/football/italian-serie-a/rss.xml | -0.10 | Sports, Football, Serie A |
| The Guardian — Serie A | EU | https://www.theguardian.com/football/serieafootball/rss | -0.35 | Sports, Football, Serie A |
| BBC Sport — Bundesliga | EU | https://feeds.bbci.co.uk/sport/football/german-bundesliga/rss.xml | -0.10 | Sports, Football, Bundesliga |
| The Guardian — Bundesliga | EU | https://www.theguardian.com/football/bundesligafootball/rss | -0.35 | Sports, Football, Bundesliga |
| ESPN — NBA | US | https://www.espn.com/espn/rss/nba/news | 0.00 | Sports, Basketball |
| CBS Sports — NBA | US | https://www.cbssports.com/rss/headlines/nba/ | 0.00 | Sports, Basketball |
| The Guardian — NBA | UK | https://www.theguardian.com/sport/nba/rss | -0.35 | Sports, Basketball |
| Yahoo Sports — NBA | US | https://sports.yahoo.com/nba/rss.xml | 0.00 | Sports, Basketball |
| Formula 1 Official | UK | https://www.formula1.com/content/fom-website/en/latest/all.xml | 0.00 | Sports, F1 |
| Autosport — Formula 1 | UK | https://www.autosport.com/rss/f1/news | 0.00 | Sports, F1 |
| BBC Sport — Formula 1 | UK | https://feeds.bbci.co.uk/sport/formula1/rss.xml | -0.10 | Sports, F1 |
| The Guardian — Formula One | UK | https://www.theguardian.com/sport/formulaone/rss | -0.35 | Sports, F1 |
| ESPNcricinfo | IN | https://www.espncricinfo.com/rss/content/story/feeds/0.xml | 0.00 | Sports, Cricket |
| BBC Sport — Cricket | UK | https://feeds.bbci.co.uk/sport/cricket/rss.xml | -0.10 | Sports, Cricket |
| BBC Sport — Tennis | UK | https://feeds.bbci.co.uk/sport/tennis/rss.xml | -0.10 | Sports, Tennis |
| ESPN — Tennis | US | https://www.espn.com/espn/rss/tennis/news | 0.00 | Sports, Tennis |
| BBC Sport — Golf | UK | https://feeds.bbci.co.uk/sport/golf/rss.xml | -0.10 | Sports, Golf |
| ESPN — Golf | US | https://www.espn.com/espn/rss/golf/news | 0.00 | Sports, Golf |
| BBC Sport — Badminton | UK | https://feeds.bbci.co.uk/sport/badminton/rss.xml | -0.10 | Sports, Badminton |
| The Guardian — Badminton | UK | https://www.theguardian.com/sport/badminton/rss | -0.35 | Sports, Badminton |

## Table 4 — Expanded Global Regional Open RSS outlets (27; Middle East & Gulf, South & SE Asia, Africa, Latin America, Europe, Canada, Australia)

| Outlet | Region | Open RSS URL (or placeholder if uncertain) | Bias Prior (-1.0 to +1.0) | Primary Domains |
|---|---|---|---:|---|
| Al Jazeera English | ME | https://www.aljazeera.com/xml/rss/all.xml | -0.20 | Geopolitics, Macroeconomics, Business |
| The Jerusalem Post | ME | https://rss.jpost.com/rss/rssfeedsfrontpage.aspx | +0.25 | Geopolitics, Technology, Business |
| +972 Magazine | ME | https://www.972mag.com/feed/ | -0.45 | Geopolitics |
| Middle East Eye | ME | https://www.middleeasteye.net/rss | -0.25 | Geopolitics, Macroeconomics |
| Tehran Times | ME | https://www.tehrantimes.com/rss | +0.55 | Geopolitics, Macroeconomics, Business |
| Saudi Gazette | ME | https://saudigazette.com.sa/rssFeed/74 | +0.35 | Geopolitics, Macroeconomics, Business, Markets |
| The National (UAE) | ME | https://www.thenationalnews.com/arc/outboundfeeds/rss/?outputType=xml | +0.20 | Geopolitics, Macroeconomics, Business, Markets, Technology |
| News of Bahrain | ME | https://www.newsofbahrain.com/rss | +0.25 | Geopolitics, Business, Macroeconomics |
| Yemen News Agency (SABA) | ME | TODO_VERIFY_YEMEN_OPEN_RSS_URL | 0.00 | Geopolitics |
| Iraqi News | ME | https://www.iraqinews.com/feed/ | 0.00 | Geopolitics, Macroeconomics, Business |
| TRT World | ME | https://www.trtworld.com/feed/rss.xml | +0.35 | Geopolitics, Macroeconomics, Business |
| Bianet English | ME | https://bianet.org/rss/english | -0.30 | Geopolitics, Macroeconomics |
| AzerNews | ME | https://www.azernews.az/rss/ | +0.30 | Geopolitics, Business, Markets |
| Dawn (Pakistan) | SA | TODO_VERIFY_DAWN_PAKISTAN_RSS_URL | -0.10 | Geopolitics, Macroeconomics, Business, Sports (Cricket) |
| Khaama Press (Afghanistan) | SA | https://www.khaama.com/feed/ | 0.00 | Geopolitics, Macroeconomics |
| The Irrawaddy (Myanmar) | SEA | https://www.irrawaddy.com/feed | -0.15 | Geopolitics, Macroeconomics, Business |
| ANTARA News English (Indonesia) | SEA | https://en.antaranews.com/rss/news.xml | +0.15 | Geopolitics, Macroeconomics, Business, Technology, Sports (Badminton) |
| Daily Maverick (South Africa) | AF | https://www.dailymaverick.co.za/dmrss/ | -0.15 | Geopolitics, Macroeconomics, Business |
| Dabanga Sudan | AF | https://www.dabangasudan.org/en/feed | -0.10 | Geopolitics |
| Addis Standard (Ethiopia) | AF | TODO_VERIFY_ADDIS_STANDARD_ETHIOPIA_RSS_URL | -0.10 | Geopolitics, Macroeconomics |
| Africanews | AF | https://www.africanews.com/feed/rss | 0.00 | Geopolitics, Macroeconomics, Business, Sports (Football) |
| The Rio Times (Brazil) | LATAM | https://www.riotimesonline.com/feed/ | +0.15 | Geopolitics, Macroeconomics, Business, Markets |
| Buenos Aires Times (Argentina) | LATAM | https://www.batimes.com.ar/feed | 0.00 | Geopolitics, Macroeconomics, Business, Markets |
| Caracas Chronicles (Venezuela) | LATAM | https://www.caracaschronicles.com/feed/ | -0.10 | Geopolitics, Macroeconomics |
| MercoPress (Uruguay / South Atlantic) | LATAM | https://en.mercopress.com/rss/ | +0.05 | Geopolitics, Macroeconomics, Business, Markets |
| EL PAÍS English (Spain) | EU | https://feeds.elpais.com/mrss-s/pages/ep/site/english.elpais.com/portada | -0.20 | Geopolitics, Macroeconomics, Business, Technology |
| Daily News Hungary | EU | https://dailynewshungary.com/feed/ | +0.05 | Geopolitics, Macroeconomics, Business |
| Hungary Today | EU | https://hungarytoday.hu/feed/ | +0.25 | Geopolitics, Macroeconomics, Business |
| CBC News — World | CA | https://www.cbc.ca/webfeed/rss/rss-world | -0.15 | Geopolitics, Macroeconomics, Business, Technology |
| Global News Canada | CA | https://globalnews.ca/feed/ | 0.00 | Geopolitics, Macroeconomics, Business |
| ABC News Australia | AU | https://www.abc.net.au/news/feed/51120/rss.xml | -0.10 | Geopolitics, Macroeconomics, Business, Technology |
| SBS News Australia | AU | https://www.sbs.com.au/news/feed | -0.10 | Geopolitics, Macroeconomics, Business |

## Implementation notes

- Suggested source record: `{id, outlet, region, feed_url, feed_type: "rss"|"youtube_rss", bias_prior, domains[], paywalled: bool, topic_radar: bool, enabled: bool}`.
- Set `enabled=false` automatically for any `TODO_VERIFY_*` URL and after repeated 404/410s; alert instead of silently retrying forever.
- YouTube feeds (`feed_type="youtube_rss"`, `topic_radar=true`) are strictly non-citable topic discovery radars; open-text chunks (`feed_type="rss"`) supply 100% of citable `chunk_id` evidence.
- Chunk IDs for citation must be stable and source-prefixed, e.g. `cna_02:S1`, `ndtv_01:S4` (`<source_slug>_<article_seq>:S<sentence_or_chunk_seq>`).
