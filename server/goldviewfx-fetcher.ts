import { pool, storage } from "./storage";

const FETCH_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_IDEAS_IN_CONTEXT = 5;

// --- Source reliability (how often a source's directional lean matched price) ---
// We grade each idea's bullish/bearish lean against the gold move over the next
// RELIABILITY_LOOKAHEAD_HOURS, using 1h closes. Moves smaller than the flat
// threshold are treated as "no clear move" and left ungraded (noise filter).
const RELIABILITY_LOOKAHEAD_HOURS = 24;
const RELIABILITY_FLAT_PCT = 0.1; // |move| < 0.1% of price = flat, not scored
const RELIABILITY_WINDOW_DAYS = 60; // how far back we look for gradeable ideas
const RELIABILITY_MAX_IDEAS = 400; // safety cap on rows scanned

// --- Source staleness (a working source that quietly stops producing) ---
// A source "goes silent" when its newest ingested idea ages past a threshold.
// Consensus sources drive trade direction, so they're flagged sooner & louder
// than learning-only sources. With a 6h fetch interval (4 runs/day) a healthy
// gold analyst should yield a fresh idea well within these windows.
const CONSENSUS_STALE_DAYS = 4;
const LEARNING_STALE_DAYS = 7;

// --- Publish-time coverage (a live TradingView layout change the fixtures miss) ---
// `extractPublishedAt()` is guarded offline by publish-time-parser.test.ts, but
// fixtures are frozen snapshots. A REAL TradingView redesign into a shape no
// fixture anticipated would still pass the offline test while every fresh idea
// silently records published_at = NULL, reverting grading to scrape-time (the
// #19/#30 fairness bug) with nothing to catch it. So we also watch the LIVE
// share of recently-ingested ideas that carry a non-NULL published_at: if it
// collapses, a layout change is the likely cause. Publish time is legitimately
// absent on many pages, so the threshold is deliberately low — it exists to
// catch a near-total collapse, not normal partial absence — and we require a
// minimum sample so a cold/small table can't cry wolf.
const PUBLISH_TIME_COVERAGE_SAMPLE = 20; // newest N ingested ideas examined
const PUBLISH_TIME_COVERAGE_MIN_SAMPLE = 10; // fewer rows than this → don't judge
const PUBLISH_TIME_COVERAGE_MIN_PCT = 25; // coverage below this (with enough rows) = alarm
// Per-source variant (diversity table): the blended number above can stay over
// the alarm threshold for weeks while a SINGLE source's layout is broken, so we
// also compute coverage of each source's own newest ideas. Smaller minimum
// sample because each source ingests slowly (a few ideas per fetch run).
const PUBLISH_TIME_COVERAGE_PER_SOURCE_MIN_SAMPLE = 5; // fewer rows → don't judge that source

/**
 * Classify a piece of analyst text as a bullish / bearish / neutral directional
 * lean. Shared by the 4-source consensus route and the source-reliability
 * scorer so both judge direction the same way.
 */
export function classifyDirection(text: string): "bullish" | "bearish" | "neutral" {
  const t = (text || "").toLowerCase();
  const bullWords = ["bullish", "long", "buy", "upside", "rally", "support holds", "higher low", "breakout up"];
  const bearWords = ["bearish", "short", "sell", "downside", "drop", "rejection", "lower high", "breakdown"];
  let bull = 0, bear = 0;
  for (const w of bullWords) if (t.includes(w)) bull++;
  for (const w of bearWords) if (t.includes(w)) bear++;
  if (bull > bear + 1) return "bullish";
  if (bear > bull + 1) return "bearish";
  return "neutral";
}

interface AnalystIdea {
  title: string;
  url: string;
  content: string;
  chartUrl: string | null;
  videoUrl: string | null;
  publishedAt?: string;
}

async function safeFetch(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.5",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

function extractContentFromIdeaPage(html: string): string {
  let content = "";

  const metaDesc = html.match(/<meta[^>]*name="description"[^>]*content="([^"]*)"[^>]*/i);
  if (metaDesc?.[1]) {
    content = metaDesc[1];
  }

  const ogDesc = html.match(/<meta[^>]*property="og:description"[^>]*content="([^"]*)"[^>]*/i);
  if (ogDesc?.[1] && ogDesc[1].length > content.length) {
    content = ogDesc[1];
  }

  const jsonLdPattern = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let jsonMatch;
  while ((jsonMatch = jsonLdPattern.exec(html)) !== null) {
    try {
      const data = JSON.parse(jsonMatch[1]);
      const text = data?.articleBody || data?.description || data?.text || "";
      if (text.length > content.length) {
        content = text;
      }
    } catch { /* skip */ }
  }

  return content
    .replace(/\\n/g, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .substring(0, 5000);
}

function extractChartImage(html: string): string | null {
  const ogImage = html.match(/<meta[^>]*property="og:image"[^>]*content="([^"]*)"[^>]*/i);
  if (ogImage?.[1] && ogImage[1].startsWith("http")) return ogImage[1];

  const twitterImage = html.match(/<meta[^>]*name="twitter:image"[^>]*content="([^"]*)"[^>]*/i);
  if (twitterImage?.[1] && twitterImage[1].startsWith("http")) return twitterImage[1];

  const jsonLdPattern = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let jsonMatch;
  while ((jsonMatch = jsonLdPattern.exec(html)) !== null) {
    try {
      const data = JSON.parse(jsonMatch[1]);
      const img = data?.image?.url || data?.image || data?.thumbnailUrl;
      if (typeof img === "string" && img.startsWith("http")) return img;
    } catch { /* skip */ }
  }

  return null;
}

function extractVideoUrl(html: string): string | null {
  const ogVideo = html.match(/<meta[^>]*property="og:video(?::url)?"[^>]*content="([^"]*)"[^>]*/i);
  if (ogVideo?.[1] && ogVideo[1].startsWith("http")) return ogVideo[1];

  const jsonLdPattern = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let jsonMatch;
  while ((jsonMatch = jsonLdPattern.exec(html)) !== null) {
    try {
      const data = JSON.parse(jsonMatch[1]);
      const vid = data?.video?.contentUrl || data?.video?.embedUrl || data?.video?.url;
      if (typeof vid === "string" && vid.startsWith("http")) return vid;
      if (data?.video && typeof data.video === "string" && data.video.startsWith("http")) return data.video;
    } catch { /* skip */ }
  }

  const youtubeEmbed = html.match(/(?:src|href)="(https?:\/\/(?:www\.)?youtube\.com\/(?:embed|watch)[^"]+)"/i);
  if (youtubeEmbed?.[1]) return youtubeEmbed[1];

  const youtubeShort = html.match(/(?:src|href)="(https?:\/\/youtu\.be\/[^"]+)"/i);
  if (youtubeShort?.[1]) return youtubeShort[1];

  return null;
}

/**
 * Best-effort extraction of an idea's real publish timestamp from its detail
 * page. TradingView markup varies, so we try several sources in order of
 * reliability: JSON-LD "datePublished", a <time datetime="..."> attribute, then
 * og/article meta tags. Returns an ISO string when found & parseable, else
 * undefined — publish time is frequently absent, so callers must tolerate that.
 */
export function extractPublishedAt(html: string): string | undefined {
  const normalize = (raw: string | undefined | null): string | undefined => {
    if (!raw) return undefined;
    const s = raw.trim();
    if (!s) return undefined;
    const t = Date.parse(s);
    if (Number.isNaN(t)) return undefined;
    return new Date(t).toISOString();
  };

  const jsonLdPattern = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let jsonMatch;
  while ((jsonMatch = jsonLdPattern.exec(html)) !== null) {
    try {
      const data = JSON.parse(jsonMatch[1]);
      const candidates = Array.isArray(data) ? data : [data];
      for (const d of candidates) {
        const dp = d?.datePublished || d?.dateCreated || d?.uploadDate;
        const norm = normalize(typeof dp === "string" ? dp : undefined);
        if (norm) return norm;
      }
    } catch { /* skip */ }
  }

  const timeAttr = html.match(/<time[^>]*\sdatetime="([^"]+)"/i);
  const fromTime = normalize(timeAttr?.[1]);
  if (fromTime) return fromTime;

  const articlePublished = html.match(/<meta[^>]*property="article:published_time"[^>]*content="([^"]*)"[^>]*/i);
  const fromArticle = normalize(articlePublished?.[1]);
  if (fromArticle) return fromArticle;

  const ogPublished = html.match(/<meta[^>]*property="og:(?:updated_time|published_time)"[^>]*content="([^"]*)"[^>]*/i);
  const fromOg = normalize(ogPublished?.[1]);
  if (fromOg) return fromOg;

  return undefined;
}

function extractTitleFromPage(html: string): string {
  const ogTitle = html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]*)"[^>]*/i);
  if (ogTitle?.[1]) return ogTitle[1];

  const titleTag = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleTag?.[1]) return titleTag[1].replace(/ — TradingView$/, '').trim();

  return "";
}

function extractIdeaLinksFromPage(html: string): string[] {
  const links: string[] = [];

  const fullUrlPattern = /"(https:\/\/www\.tradingview\.com\/chart\/XAUUSD\/[a-zA-Z0-9]+-[^"#]+)"/gi;
  let match;
  while ((match = fullUrlPattern.exec(html)) !== null && links.length < 15) {
    const url = match[1].replace(/\/$/, '') + '/';
    if (!links.includes(url)) links.push(url);
  }

  const relPattern = /href="(\/chart\/XAUUSD\/[a-zA-Z0-9]+-[^"#]+)"/gi;
  while ((match = relPattern.exec(html)) !== null && links.length < 15) {
    const url = `https://www.tradingview.com${match[1].replace(/\/$/, '')}/`;
    if (!links.includes(url)) links.push(url);
  }

  return links;
}

async function fetchIdeaDetails(url: string): Promise<AnalystIdea | null> {
  const html = await safeFetch(url);
  if (!html) return null;

  const title = extractTitleFromPage(html);
  const content = extractContentFromIdeaPage(html);
  const chartUrl = extractChartImage(html);
  const videoUrl = extractVideoUrl(html);
  const publishedAt = extractPublishedAt(html);

  if (content.length < 50) return null;

  return {
    title: title || url.split('/').pop()?.replace(/-/g, ' ') || "Goldviewfx Analysis",
    url,
    content,
    chartUrl,
    videoUrl,
    publishedAt,
  };
}

interface AnalystSource {
  source: string;
  label: string;
  searchUrls: string[];
  fallbackUrls?: string[];
}

// CONSENSUS CORE (do not change without updating the consensus logic):
// These 4 — and ONLY these 4 — drive the directional "4-source consensus" in
// getLatestAnalystIdeas(), the /api/analyst-consensus route, and the UI panel.
// Adding/removing entries here changes how the bot decides direction, so it is
// deliberately frozen. To broaden what the AI *learns* from, add to
// LEARNING_SOURCES below instead — those feed distillation without touching
// the consensus vote.
const ANALYST_SOURCES: AnalystSource[] = [
  {
    source: "goldviewfx",
    label: "GoldViewFX (Mr Gold)",
    searchUrls: [
      "https://www.tradingview.com/ideas/search/goldviewfx/?sort=recent",
      "https://www.tradingview.com/symbols/XAUUSD/ideas/?sort=recent",
    ],
    fallbackUrls: [
      "https://www.tradingview.com/chart/XAUUSD/rdMiNZHu-Gold-Spotting-Higher-Lows-Before-the-Move-Up/",
    ],
  },
  {
    source: "projectsyndicate",
    label: "ProjectSyndicate (Institutional / SMC)",
    searchUrls: [
      "https://www.tradingview.com/u/ProjectSyndicate/#published-ideas",
      "https://www.tradingview.com/ideas/search/projectsyndicate/?sort=recent",
    ],
  },
  {
    source: "vasilytrader",
    label: "VasilyTrader",
    searchUrls: [
      "https://www.tradingview.com/u/VasilyTrader/#published-ideas",
      "https://www.tradingview.com/ideas/search/vasilytrader/?sort=recent",
    ],
  },
  {
    source: "unitedsignals",
    label: "UnitedSignals",
    searchUrls: [
      "https://www.tradingview.com/u/UnitedSignals/#published-ideas",
      "https://www.tradingview.com/ideas/search/unitedsignals/?sort=recent",
    ],
  },
];

// LEARNING-ONLY SOURCES: additional reputable TradingView gold analysts whose
// ideas are ingested into analyst_ideas so the self-distillation loop
// (strategy-learner.ts → getRecentAnalystIdeas, which reads ALL sources) can
// learn from a broader, more diverse pool of professional method. These do NOT
// participate in the 4-source directional consensus — they widen the bot's
// "Learned Edge", not its trade-direction vote. Feeds that return nothing are
// logged and skipped (non-fatal), so a dead author never breaks a fetch run.
const LEARNING_SOURCES: AnalystSource[] = [
  {
    // Replaced FXProfessor (June 2026): its profile/search pages loaded fine
    // (HTTP 200) but yielded 0 XAUUSD chart links across every production fetch
    // cycle — it doesn't publish scrape-able gold ideas via this path, so it sat
    // permanently at 0 ideas. KlejdiCuni is a reputable named gold analyst whose
    // ideas-search page reliably returns attributed XAUUSD ideas with full content.
    source: "klejdicuni",
    label: "KlejdiCuni (Gold Structure / SMC)",
    searchUrls: [
      "https://www.tradingview.com/u/KlejdiCuni/#published-ideas",
      "https://www.tradingview.com/ideas/search/klejdicuni/?sort=recent",
    ],
  },
  {
    source: "tradingshot",
    label: "TradingShot (Classical TA)",
    searchUrls: [
      "https://www.tradingview.com/u/TradingShot/#published-ideas",
      "https://www.tradingview.com/ideas/search/tradingshot/?sort=recent",
    ],
  },
  {
    source: "investroy",
    label: "Investroy (Price Action)",
    searchUrls: [
      "https://www.tradingview.com/u/Investroy/#published-ideas",
      "https://www.tradingview.com/ideas/search/investroy/?sort=recent",
    ],
  },
];

// Everything we ingest into analyst_ideas: the frozen consensus core PLUS the
// broader learning-only pool. Distillation reads all of these.
const ALL_FETCH_SOURCES: AnalystSource[] = [...ANALYST_SOURCES, ...LEARNING_SOURCES];

async function fetchIdeasForSource(src: AnalystSource): Promise<number> {
  console.log(`[analyst:${src.source}] Fetching latest ideas from TradingView...`);
  const ideas: AnalystIdea[] = [];
  let ideaUrls: string[] = [];

  for (const searchUrl of src.searchUrls) {
    if (ideaUrls.length >= 5) break;
    const html = await safeFetch(searchUrl);
    if (html) {
      const found = extractIdeaLinksFromPage(html);
      for (const u of found) {
        if (!ideaUrls.includes(u)) ideaUrls.push(u);
      }
    }
  }
  console.log(`[analyst:${src.source}] Found ${ideaUrls.length} idea URLs from search pages`);

  if (ideaUrls.length === 0) {
    console.log(`[analyst:${src.source}] No URLs from search — using stored/fallback URLs`);
    try {
      const stored = await pool.query(
        `SELECT url FROM analyst_ideas WHERE source = $1 ORDER BY fetched_at DESC LIMIT 5`,
        [src.source]
      );
      ideaUrls = stored.rows.map((r: any) => r.url);
    } catch { /* ignore */ }

    if (ideaUrls.length === 0 && src.fallbackUrls) {
      ideaUrls = [...src.fallbackUrls];
    }
  }

  for (const url of ideaUrls.slice(0, 5)) {
    const idea = await fetchIdeaDetails(url);
    if (idea) ideas.push(idea);
  }

  if (ideas.length === 0) {
    console.log(`[analyst:${src.source}] No ideas could be fetched`);
    return 0;
  }

  let saved = 0;
  for (const idea of ideas) {
    try {
      await pool.query(
        `INSERT INTO analyst_ideas (source, title, url, content, chart_url, video_url, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (url) DO UPDATE SET content = EXCLUDED.content, chart_url = COALESCE(EXCLUDED.chart_url, analyst_ideas.chart_url), video_url = COALESCE(EXCLUDED.video_url, analyst_ideas.video_url), published_at = COALESCE(analyst_ideas.published_at, EXCLUDED.published_at), fetched_at = NOW()`,
        [src.source, idea.title, idea.url, idea.content, idea.chartUrl, idea.videoUrl, idea.publishedAt ?? null]
      );
      saved++;
    } catch (err: any) {
      console.error(`[analyst:${src.source}] Save error:`, err.message);
    }
  }
  console.log(`[analyst:${src.source}] Saved/updated ${saved} ideas`);
  return saved;
}

export async function fetchGoldviewfxIdeas(): Promise<number> {
  let total = 0;
  const perSource: Record<string, number> = {};
  for (const src of ALL_FETCH_SOURCES) {
    const saved = await fetchIdeasForSource(src);
    perSource[src.source] = saved;
    total += saved;
  }
  // Source-diversity audit line: shows exactly which voices contributed this run,
  // separating the frozen consensus core from the broader learning-only pool.
  const fmt = (list: AnalystSource[]) =>
    list.map((s) => `${s.source}=${perSource[s.source] ?? 0}`).join(", ");
  console.log(
    `[analyst:diversity] run complete — total ${total} ideas across ${ALL_FETCH_SOURCES.length} sources | consensus[${fmt(ANALYST_SOURCES)}] | learning[${fmt(LEARNING_SOURCES)}]`
  );
  return total;
}

export async function fetchAnalystIdeas(): Promise<number> {
  return fetchGoldviewfxIdeas();
}

export interface SourceReliability {
  graded: number; // directional ideas we could grade against price
  correct: number; // of those, how many matched the subsequent move
  accuracyPct: number | null; // null until at least one idea is graded
  weight: number; // influence multiplier (~0.5 weak … ~1.5 strong), 1 = unknown
}

/**
 * Rough reliability signal per source: how often each source's directional lean
 * (bullish/bearish, neutral skipped) matched the gold move over the next
 * RELIABILITY_LOOKAHEAD_HOURS. Uses 1h closes already stored in price_data.
 *
 * The weight is a Laplace-smoothed accuracy mapped into ~0.5..1.5 so a source
 * with very few graded ideas stays near 1 (neutral) rather than swinging to an
 * extreme on one lucky/unlucky call. Returns an entry for every current source
 * (weight 1, accuracy null) when it has no gradeable history yet.
 */
// Reliability shifts slowly (graded against a 60-day window of ideas), but this
// runs on every dashboard load (via getAnalystSourceDiversity) and every
// distillation — each call loads ~7300 1h candles and rescores hundreds of
// ideas. Cache the last successful full computation for RELIABILITY_CACHE_TTL_MS
// so repeat callers in that window reuse it. We only ever store a SUCCESSFUL
// computation (one that actually had price history + graded ideas), never an
// empty/error fallback, so a transient failure can't get pinned in cache.
const RELIABILITY_CACHE_TTL_MS = 60 * 60 * 1000;
let reliabilityCache: { at: number; data: Record<string, SourceReliability> } | null = null;

export async function getSourceReliability(forceRefresh = false): Promise<Record<string, SourceReliability>> {
  if (!forceRefresh && reliabilityCache && Date.now() - reliabilityCache.at < RELIABILITY_CACHE_TTL_MS) {
    return reliabilityCache.data;
  }

  const result: Record<string, SourceReliability> = {};
  for (const s of ALL_FETCH_SOURCES) {
    result[s.source] = { graded: 0, correct: 0, accuracyPct: null, weight: 1 };
  }

  let candles: { timestamp: string; close: number }[] = [];
  try {
    candles = await storage.getCandles("1h");
  } catch (err: any) {
    console.error("[analyst:reliability] Failed to load 1h candles:", err.message);
  }
  if (candles.length === 0) return result; // can't grade without price history

  const times = candles.map((c) => new Date(c.timestamp).getTime());
  const closes = candles.map((c) => c.close);
  const lastTime = times[times.length - 1];
  const TOLERANCE_MS = 12 * 60 * 60 * 1000; // accept a close within 12h of target

  // Nearest 1h close to a target timestamp via binary search, or null if the
  // closest candle is farther than TOLERANCE_MS (e.g. across a weekend gap).
  const nearestClose = (ts: number): number | null => {
    let lo = 0, hi = times.length - 1;
    if (ts <= times[0]) return Math.abs(times[0] - ts) <= TOLERANCE_MS ? closes[0] : null;
    if (ts >= lastTime) return Math.abs(lastTime - ts) <= TOLERANCE_MS ? closes[hi] : null;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < ts) lo = mid + 1;
      else hi = mid;
    }
    const after = lo;
    const before = lo - 1;
    const dBefore = Math.abs(times[before] - ts);
    const dAfter = Math.abs(times[after] - ts);
    const best = dBefore <= dAfter ? before : after;
    return Math.min(dBefore, dAfter) <= TOLERANCE_MS ? closes[best] : null;
  };

  let ideas: any[] = [];
  try {
    const { rows } = await pool.query(
      `SELECT source, title, content, published_at, fetched_at,
              COALESCE(NULLIF(published_at, '')::timestamptz, fetched_at) AS called_at
       FROM analyst_ideas
       WHERE COALESCE(NULLIF(published_at, '')::timestamptz, fetched_at) >= NOW() - INTERVAL '${RELIABILITY_WINDOW_DAYS} days'
       ORDER BY called_at DESC LIMIT ${RELIABILITY_MAX_IDEAS}`
    );
    ideas = rows;
  } catch (err: any) {
    console.error("[analyst:reliability] Failed to load ideas:", err.message);
    return result;
  }

  const lookaheadMs = RELIABILITY_LOOKAHEAD_HOURS * 60 * 60 * 1000;
  for (const idea of ideas) {
    const r = result[idea.source];
    if (!r) continue; // retired source no longer tracked
    const dir = classifyDirection(`${idea.title} ${idea.content}`);
    if (dir === "neutral") continue;
    // Grade from the idea's real publish time when we captured it (more accurate
    // entry price) and only fall back to scrape time (fetched_at) when publish
    // time is absent or unparseable.
    let entryTs = new Date(idea.fetched_at).getTime();
    if (idea.published_at) {
      const pubTs = new Date(idea.published_at).getTime();
      if (!Number.isNaN(pubTs)) entryTs = pubTs;
    }
    const exitTs = entryTs + lookaheadMs;
    if (exitTs > lastTime + TOLERANCE_MS) continue; // not enough future price yet
    const entry = nearestClose(entryTs);
    const exit = nearestClose(exitTs);
    if (entry == null || exit == null || entry <= 0) continue;
    const movePct = ((exit - entry) / entry) * 100;
    if (Math.abs(movePct) < RELIABILITY_FLAT_PCT) continue; // flat = no clear move
    const correct = (dir === "bullish" && movePct > 0) || (dir === "bearish" && movePct < 0);
    r.graded++;
    if (correct) r.correct++;
  }

  for (const src of Object.keys(result)) {
    const r = result[src];
    if (r.graded > 0) {
      r.accuracyPct = Math.round((r.correct / r.graded) * 100);
      const smoothed = (r.correct + 1) / (r.graded + 2); // Laplace smoothing
      r.weight = Math.round((0.5 + smoothed) * 100) / 100; // ~0.5 … ~1.5
    }
  }
  // Only reached on a full, successful computation (price history loaded + ideas
  // queried without error). Cache it so dashboard loads & distillations within
  // the TTL skip the ~7300-candle reload and rescore.
  reliabilityCache = { at: Date.now(), data: result };
  return result;
}

interface SourceDiversityRow {
  source: string;
  label: string;
  tier: "consensus" | "learning";
  ideaCount: number;
  lastFetchedAt: string | null;
  gradedIdeas: number;
  accuracyPct: number | null;
  weight: number;
  daysSinceLastIdea: number | null; // null = never produced anything
  stale: boolean; // was producing, now gone quiet past the tier threshold
  neverProduced: boolean; // no idea ever ingested from this source
  // Per-source publish-time coverage of this source's own newest ideas, so ONE
  // source's broken layout stands out even while the blended coverage number
  // stays above the alarm threshold.
  pubTimeSample: number;
  pubTimeWithPublishedAt: number;
  pubTimeCoveragePct: number | null; // null = too few ideas to judge
  pubTimeLow: boolean; // enough ideas AND coverage below the shared threshold
}

type SourceTier = "consensus" | "learning";

interface SourceMeta {
  source: string;
  label: string;
  tier: SourceTier;
}

function sourceMeta(): SourceMeta[] {
  return [
    ...ANALYST_SOURCES.map((s) => ({ source: s.source, label: s.label, tier: "consensus" as const })),
    ...LEARNING_SOURCES.map((s) => ({ source: s.source, label: s.label, tier: "learning" as const })),
  ];
}

function staleThresholdDays(tier: SourceTier): number {
  return tier === "consensus" ? CONSENSUS_STALE_DAYS : LEARNING_STALE_DAYS;
}

/**
 * Decide whether a source has quietly stopped producing. Distinguishes two
 * failure modes the operator cares about:
 *   - neverProduced: not a single idea has ever been ingested (a brand-new or
 *     fundamentally broken source — e.g. the old fxprofessor that returned
 *     HTTP 200 but 0 scrape-able links).
 *   - stale: it WAS working but its newest idea is older than the tier window
 *     (markup changed, author stopped posting gold, etc.).
 */
function computeStaleness(
  tier: SourceTier,
  ideaCount: number,
  lastFetchedAt: string | null,
): { daysSinceLastIdea: number | null; stale: boolean; neverProduced: boolean } {
  if (ideaCount === 0 || !lastFetchedAt) {
    return { daysSinceLastIdea: null, stale: false, neverProduced: true };
  }
  const days = (Date.now() - new Date(lastFetchedAt).getTime()) / (1000 * 60 * 60 * 24);
  return {
    daysSinceLastIdea: Math.floor(days),
    stale: days > staleThresholdDays(tier),
    neverProduced: false,
  };
}

/**
 * Per-source idea count + newest-idea timestamp. Shared by the full diversity
 * audit and the lightweight watchdog staleness check so both read the same
 * truth without re-running reliability grading.
 */
async function loadSourceCounts(): Promise<Record<string, { count: number; last: string | null }>> {
  const counts: Record<string, { count: number; last: string | null }> = {};
  try {
    const { rows } = await pool.query(
      `SELECT source, COUNT(*)::int AS cnt, MAX(fetched_at) AS last
       FROM analyst_ideas GROUP BY source`
    );
    for (const r of rows as any[]) {
      counts[r.source] = { count: Number(r.cnt) || 0, last: r.last ? new Date(r.last).toISOString() : null };
    }
  } catch (err: any) {
    console.error("[analyst:diversity] Failed to load source counts:", err.message);
  }
  return counts;
}

export interface AnalystSourceHealth {
  source: string;
  label: string;
  tier: SourceTier;
  ideaCount: number;
  daysSinceLastIdea: number | null;
  stale: boolean;
  neverProduced: boolean;
  thresholdDays: number;
}

/**
 * Lightweight staleness sweep for the watchdog: no reliability grading, just
 * "is each source still producing fresh ideas?". Emits a single grouped warning
 * log (consensus problems called out separately and more loudly) so the issue
 * surfaces in logs even if nothing reads the returned array.
 */
export async function getAnalystSourceHealth(): Promise<AnalystSourceHealth[]> {
  const counts = await loadSourceCounts();
  const health: AnalystSourceHealth[] = sourceMeta().map((m) => {
    const c = counts[m.source];
    const ideaCount = c?.count ?? 0;
    const s = computeStaleness(m.tier, ideaCount, c?.last ?? null);
    return {
      source: m.source,
      label: m.label,
      tier: m.tier,
      ideaCount,
      daysSinceLastIdea: s.daysSinceLastIdea,
      stale: s.stale,
      neverProduced: s.neverProduced,
      thresholdDays: staleThresholdDays(m.tier),
    };
  });

  const describe = (h: AnalystSourceHealth) =>
    h.neverProduced
      ? `${h.label} [${h.source}] never produced an idea`
      : `${h.label} [${h.source}] silent ${h.daysSinceLastIdea}d (> ${h.thresholdDays}d)`;

  const consensusProblems = health.filter((h) => h.tier === "consensus" && (h.stale || h.neverProduced));
  const learningProblems = health.filter((h) => h.tier === "learning" && (h.stale || h.neverProduced));

  if (consensusProblems.length > 0) {
    // console.error → stderr, so the watchdog's interceptor catches it too.
    console.error(
      `[analyst:diversity] CONSENSUS SOURCE(S) GONE SILENT (drives trade direction): ${consensusProblems.map(describe).join("; ")}`
    );
  }
  if (learningProblems.length > 0) {
    console.warn(
      `[analyst:diversity] learning source(s) gone silent: ${learningProblems.map(describe).join("; ")}`
    );
  }

  return health;
}

export interface PublishTimeCoverage {
  /** Rows examined (the newest ingested ideas, capped at the sample size). */
  sample: number;
  /** Of those, how many carry a non-NULL/non-empty published_at. */
  withPublishedAt: number;
  /** Rounded percentage, or null when the sample is too small to judge. */
  coveragePct: number | null;
  /** True only when we have enough rows AND coverage is below threshold. */
  low: boolean;
  minSample: number;
  thresholdPct: number;
}

/**
 * Live-data complement to the offline publish-time-parser fixtures: measures the
 * share of the newest ingested analyst ideas that carry a real published_at. A
 * TradingView redesign the fixtures never anticipated would pass the offline
 * test yet drive this share toward zero (grading silently reverts to
 * scrape-time), so a sharp drop here is our only signal of a live layout break.
 * Never throws — on any error it reports a not-low result so the watchdog can't
 * false-alarm on a transient DB hiccup.
 */
export async function getPublishTimeCoverage(): Promise<PublishTimeCoverage> {
  const base: PublishTimeCoverage = {
    sample: 0,
    withPublishedAt: 0,
    coveragePct: null,
    low: false,
    minSample: PUBLISH_TIME_COVERAGE_MIN_SAMPLE,
    thresholdPct: PUBLISH_TIME_COVERAGE_MIN_PCT,
  };
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE published_at IS NOT NULL AND published_at <> '')::int AS with_pub
       FROM (
         SELECT published_at FROM analyst_ideas
         ORDER BY fetched_at DESC
         LIMIT $1
       ) recent`,
      [PUBLISH_TIME_COVERAGE_SAMPLE]
    );
    const total = Number(rows[0]?.total) || 0;
    const withPub = Number(rows[0]?.with_pub) || 0;
    const coveragePct = total > 0 ? Math.round((withPub / total) * 100) : null;
    const low =
      total >= PUBLISH_TIME_COVERAGE_MIN_SAMPLE &&
      withPub / total < PUBLISH_TIME_COVERAGE_MIN_PCT / 100;
    return { ...base, sample: total, withPublishedAt: withPub, coveragePct, low };
  } catch (err: any) {
    console.error("[analyst:diversity] Failed to compute publish-time coverage:", err.message);
    return base;
  }
}

/**
 * Per-source publish-time coverage: of each source's OWN newest ideas (up to
 * the shared sample size), how many carry a real published_at. The blended
 * getPublishTimeCoverage() number can sit above the alarm threshold for weeks
 * while one source's layout is broken; this breakdown makes that single dead
 * source stand out immediately in the diversity table. Never throws — on any
 * error it returns an empty map so the diversity audit still renders.
 */
export async function loadPerSourcePublishTimeCoverage(): Promise<
  Record<string, { sample: number; withPub: number }>
> {
  const out: Record<string, { sample: number; withPub: number }> = {};
  try {
    const { rows } = await pool.query(
      `SELECT source,
              COUNT(*)::int AS sample,
              COUNT(*) FILTER (WHERE published_at IS NOT NULL AND published_at <> '')::int AS with_pub
       FROM (
         SELECT source, published_at,
                ROW_NUMBER() OVER (PARTITION BY source ORDER BY fetched_at DESC) AS rn
         FROM analyst_ideas
       ) recent
       WHERE rn <= $1
       GROUP BY source`,
      [PUBLISH_TIME_COVERAGE_SAMPLE]
    );
    for (const r of rows as any[]) {
      out[r.source] = { sample: Number(r.sample) || 0, withPub: Number(r.with_pub) || 0 };
    }
  } catch (err: any) {
    console.error("[analyst:diversity] Failed to compute per-source publish-time coverage:", err.message);
  }
  return out;
}

/**
 * Auditability: per-source breakdown of what's in analyst_ideas, tagged by tier
 * (the 4 frozen consensus voices vs. the broader learning-only pool). Lets the
 * UI / an operator confirm the bot is actually learning from a diverse set of
 * professionals, not just one feed.
 */
export async function getAnalystSourceDiversity(): Promise<{
  sources: SourceDiversityRow[];
  totalIdeas: number;
  activeSources: number;
  consensusCount: number;
  learningCount: number;
  staleCount: number;
  neverProducedCount: number;
  publishTimeCoverage: PublishTimeCoverage;
}> {
  const meta = sourceMeta();
  const [counts, reliability, publishTimeCoverage, perSourcePubTime] = await Promise.all([
    loadSourceCounts(),
    getSourceReliability(),
    getPublishTimeCoverage(),
    loadPerSourcePublishTimeCoverage(),
  ]);

  const sources: SourceDiversityRow[] = meta.map((m) => {
    const rel = reliability[m.source];
    const ideaCount = counts[m.source]?.count ?? 0;
    const lastFetchedAt = counts[m.source]?.last ?? null;
    const staleness = computeStaleness(m.tier, ideaCount, lastFetchedAt);
    const pt = perSourcePubTime[m.source] ?? { sample: 0, withPub: 0 };
    const pubTimeCoveragePct = pt.sample > 0 ? Math.round((pt.withPub / pt.sample) * 100) : null;
    const pubTimeLow =
      pt.sample >= PUBLISH_TIME_COVERAGE_PER_SOURCE_MIN_SAMPLE &&
      pt.withPub / pt.sample < PUBLISH_TIME_COVERAGE_MIN_PCT / 100;
    return {
      source: m.source,
      label: m.label,
      tier: m.tier,
      ideaCount,
      lastFetchedAt,
      gradedIdeas: rel?.graded ?? 0,
      accuracyPct: rel?.accuracyPct ?? null,
      weight: rel?.weight ?? 1,
      daysSinceLastIdea: staleness.daysSinceLastIdea,
      stale: staleness.stale,
      neverProduced: staleness.neverProduced,
      pubTimeSample: pt.sample,
      pubTimeWithPublishedAt: pt.withPub,
      pubTimeCoveragePct,
      pubTimeLow,
    };
  });

  const totalIdeas = sources.reduce((a, s) => a + s.ideaCount, 0);
  const activeSources = sources.filter((s) => s.ideaCount > 0).length;
  return {
    sources,
    totalIdeas,
    activeSources,
    consensusCount: ANALYST_SOURCES.length,
    learningCount: LEARNING_SOURCES.length,
    staleCount: sources.filter((s) => s.stale).length,
    neverProducedCount: sources.filter((s) => s.neverProduced).length,
    publishTimeCoverage,
  };
}

export async function getLatestAnalystIdeas(countPerSource: number = 3): Promise<string> {
  try {
    const blocks: string[] = [];
    for (const src of ANALYST_SOURCES) {
      const result = await pool.query(
        `SELECT title, url, content, fetched_at FROM analyst_ideas WHERE source = $1 ORDER BY fetched_at DESC LIMIT $2`,
        [src.source, countPerSource]
      );
      if (result.rows.length === 0) continue;
      const sections = result.rows.map((row: any, i: number) => {
        const age = Math.round((Date.now() - new Date(row.fetched_at).getTime()) / (1000 * 60 * 60));
        const ageStr = age < 24 ? `${age}h ago` : `${Math.round(age / 24)}d ago`;
        return `--- ${src.label} IDEA ${i + 1} (fetched ${ageStr}) ---\nTitle: ${row.title}\nURL: ${row.url}\n\n${row.content}`;
      });
      blocks.push(`### ${src.label.toUpperCase()} ###\n${sections.join("\n\n")}`);
    }
    if (blocks.length === 0) return "";

    return `\n\n=== ANALYST FEEDS — PRIMARY DIRECTIONAL BIAS (4-SOURCE CONSENSUS) ===\n*** CONSENSUS RULE: Classify each of the 4 feeds (GoldViewFX, ProjectSyndicate, VasilyTrader, UnitedSignals) as bullish / bearish / neutral from its most recent idea below. Trade only when at least 3 of 4 agree on direction. If the split is 2-2 or worse, do NOT trade. WEIGHTING (most → least important): (1) 4-source analyst consensus [PRIMARY]  >  (2) Live price action & Asian session levels  >  (3) DXY / US10Y macro deltas  >  (4) GVZ percentile [soft regime confirmation only]. COT data has been removed from context entirely (mis-calibrated to the post-2024 regime). ***\n\n${blocks.join("\n\n")}`;
  } catch (err) {
    console.error("[analyst] Failed to load ideas from DB:", err);
    return "";
  }
}

export type ExpertSnapshot = {
  source: string; // human-readable label
  bias: "bullish" | "bearish" | "neutral";
  weight: number; // reliability weight ~0.5..1.5 (1 = neutral/unproven)
  accuracyPct: number | null;
  gradedIdeas: number;
  ideaTitle: string | null;
  ideaAgeHours: number | null;
};

/**
 * Per-consensus-source snapshot for the daily report: each tracked expert's
 * latest directional lean (classified from their most recent idea) paired with
 * their track-record reliability weight. Grounded in real DB data — NOT LLM
 * prose — so the report shows who is saying what and how trustworthy they've
 * been. Reliability is cached (1h TTL) so this stays cheap on every report.
 */
export async function getExpertSnapshot(): Promise<ExpertSnapshot[]> {
  const reliability = await getSourceReliability();
  const out: ExpertSnapshot[] = [];
  for (const src of ANALYST_SOURCES) {
    let ideaTitle: string | null = null;
    let ideaAgeHours: number | null = null;
    let bias: "bullish" | "bearish" | "neutral" = "neutral";
    try {
      const { rows } = await pool.query(
        `SELECT title, content, fetched_at FROM analyst_ideas WHERE source = $1 ORDER BY fetched_at DESC LIMIT 1`,
        [src.source]
      );
      if (rows.length > 0) {
        const row = rows[0];
        ideaTitle = row.title ?? null;
        bias = classifyDirection(`${row.title ?? ""} ${row.content ?? ""}`);
        const ts = new Date(row.fetched_at).getTime();
        if (!Number.isNaN(ts)) ideaAgeHours = Math.round((Date.now() - ts) / 3600000);
      }
    } catch (err: any) {
      console.error(`[analyst:expert-snapshot] ${src.source} query failed:`, err.message);
    }
    const rel = reliability[src.source];
    out.push({
      source: src.label,
      bias,
      weight: rel?.weight ?? 1,
      accuracyPct: rel?.accuracyPct ?? null,
      gradedIdeas: rel?.graded ?? 0,
      ideaTitle,
      ideaAgeHours,
    });
  }
  return out;
}

let fetchInterval: ReturnType<typeof setInterval> | null = null;

export function startGoldviewfxScheduler() {
  setTimeout(async () => {
    await fetchGoldviewfxIdeas();
  }, 15000);

  fetchInterval = setInterval(async () => {
    await fetchGoldviewfxIdeas();
  }, FETCH_INTERVAL_MS);

  console.log(`[goldviewfx] Scheduler started — fetching every ${FETCH_INTERVAL_MS / (60 * 60 * 1000)}h`);
}

export function stopGoldviewfxScheduler() {
  if (fetchInterval) {
    clearInterval(fetchInterval);
    fetchInterval = null;
  }
}
