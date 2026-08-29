// Morning briefing — the Chairman's pre-market edge scan.
//
// Weekdays at 06:00 UTC (one hour before London open), download fresh M15 +
// daily candles from the broker for every watchlist market, compute each
// market's proximity to strong S/R levels, regime and volatility, then ask the
// AI for a one-page ranked briefing. The result is persisted and shown on the
// Reports page next to the existing situation reports.
//
// STRICTLY READ-ONLY: this module never places, amends or closes trades. It
// informs the Chairman and the AI's daily review — nothing else.
import { openai } from "./replit_integrations/audio/client";
import { storage, pool } from "./storage";
import { ProtoOATrendbarPeriod, type CTraderAPI } from "./ctrader-api";
import { isFinitePositive, isValidOhlc } from "./price-safety";

const AI_MODEL = process.env.OPENAI_MODEL || "gpt-5";

export type BriefCandle = { timestamp: string; open: number; high: number; low: number; close: number; volume: number };

// Default watchlist (Admin panel can change it). Keys are our canonical market
// names; alias patterns cover FTMO-style broker naming differences.
export const DEFAULT_WATCHLIST = ["XAUUSD", "BTCUSD", "GBPUSD", "US30", "USTEC", "EURUSD"];

const SYMBOL_ALIASES: Record<string, RegExp[]> = {
  XAUUSD: [/^XAUUSD$/i, /^XAU\/?USD/i],
  GBPUSD: [/^GBPUSD$/i],
  EURUSD: [/^EURUSD$/i],
  USDJPY: [/^USDJPY$/i],
  AUDUSD: [/^AUDUSD$/i],
  USDCAD: [/^USDCAD$/i],
  USDCHF: [/^USDCHF$/i],
  US30: [/^US30\b/i, /^US30\./i, /^DJ30/i, /^DOW/i],
  USTEC: [/^USTEC/i, /^US100/i, /^NAS100/i, /NASDAQ/i],
  SPX500: [/^US500/i, /^SPX500/i, /^SP500/i],
  BTCUSD: [/^BTCUSD\b/i, /^BTC\/?USD/i],
  ETHUSD: [/^ETHUSD$/i, /^ETH\/?USD/i],
};

export function matchBrokerSymbol(
  key: string,
  symbols: { symbolId: number; symbolName: string }[],
): { symbolId: number; symbolName: string } | null {
  const aliases = SYMBOL_ALIASES[key.toUpperCase()] ?? [];
  const exact = symbols.find(s => s.symbolName.toUpperCase() === key.toUpperCase());
  if (exact) return exact;
  for (const p of aliases) {
    const m = symbols.find(s => p.test(s.symbolName));
    if (m) return m;
  }
  // last resort: prefix match (e.g. "US30.cash")
  const prefix = symbols.find(s => s.symbolName.toUpperCase().startsWith(key.toUpperCase()));
  return prefix ?? null;
}

// ── Pure market-metrics computation (unit-testable) ────────────────────────

export type SRLevel = { price: number; kind: "support" | "resistance"; touches: number };

export type MarketMetrics = {
  market: string;
  brokerSymbol: string;
  price: number;
  dailyBars: number;
  m15Bars: number;
  atr14: number;
  atrPctOfPrice: number;          // ATR as % of price — cross-market comparable
  volRatio: number;               // ATR14 vs 90-day median daily range (>1 = elevated vol)
  regime: "trending_up" | "trending_down" | "ranging";
  regimeNote: string;
  nearestSupport: SRLevel | null;
  nearestResistance: SRLevel | null;
  distToSupportAtr: number | null;
  distToResistanceAtr: number | null;
  nearStrongLevel: boolean;       // within 0.75 ATR of a level with ≥3 touches
  change24hPct: number;
};

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

export function computeATR(daily: BriefCandle[], period = 14): number {
  if (daily.length < 2) return 0;
  const trs: number[] = [];
  for (let i = 1; i < daily.length; i++) {
    const c = daily[i], prev = daily[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close)));
  }
  const tail = trs.slice(-period);
  return tail.length ? tail.reduce((a, b) => a + b, 0) / tail.length : 0;
}

/** Swing-pivot S/R levels from daily bars, clustered within 0.3×ATR; strength = touch count. */
export function findSRLevels(daily: BriefCandle[], atr: number, lookback = 180): SRLevel[] {
  const bars = daily.slice(-lookback);
  const pivots: { price: number; kind: "support" | "resistance" }[] = [];
  const W = 2;
  for (let i = W; i < bars.length - W; i++) {
    const highs = bars.slice(i - W, i + W + 1).map(b => b.high);
    const lows = bars.slice(i - W, i + W + 1).map(b => b.low);
    if (bars[i].high === Math.max(...highs)) pivots.push({ price: bars[i].high, kind: "resistance" });
    if (bars[i].low === Math.min(...lows)) pivots.push({ price: bars[i].low, kind: "support" });
  }
  const tol = Math.max(atr * 0.3, 1e-9);
  const clusters: { sum: number; n: number; kind: "support" | "resistance" }[] = [];
  for (const p of pivots.sort((a, b) => a.price - b.price)) {
    const c = clusters.find(c => Math.abs(c.sum / c.n - p.price) <= tol && c.kind === p.kind);
    if (c) { c.sum += p.price; c.n += 1; }
    else clusters.push({ sum: p.price, n: 1, kind: p.kind });
  }
  return clusters
    .map(c => ({ price: c.sum / c.n, kind: c.kind, touches: c.n }))
    .sort((a, b) => b.touches - a.touches);
}

export function computeMarketMetrics(market: string, brokerSymbol: string, daily: BriefCandle[], m15: BriefCandle[]): MarketMetrics {
  daily = daily.filter(isValidOhlc);
  m15 = m15.filter(isValidOhlc);
  const price = m15.length ? m15[m15.length - 1].close : daily[daily.length - 1]?.close ?? 0;
  const atr = computeATR(daily);
  const closes = daily.map(c => c.close);
  const s20 = sma(closes, 20), s50 = sma(closes, 50);

  let regime: MarketMetrics["regime"] = "ranging";
  let regimeNote = "no clear directional bias";
  if (s20 != null && s50 != null && atr > 0) {
    const sep = (s20 - s50) / atr;
    if (sep > 0.5 && price > s20) { regime = "trending_up"; regimeNote = "price above rising 20-day average, uptrend intact"; }
    else if (sep < -0.5 && price < s20) { regime = "trending_down"; regimeNote = "price below falling 20-day average, downtrend intact"; }
    else regimeNote = "20/50-day averages compressed — range conditions";
  }

  const ranges = daily.slice(-90).map(c => c.high - c.low).sort((a, b) => a - b);
  const medRange = ranges.length ? ranges[Math.floor(ranges.length / 2)] : 0;
  const volRatio = medRange > 0 ? atr / medRange : 1;

  const levels = findSRLevels(daily, atr);
  const supports = levels.filter(l => l.price < price && l.kind === "support").sort((a, b) => b.price - a.price);
  const resistances = levels.filter(l => l.price > price && l.kind === "resistance").sort((a, b) => a.price - b.price);
  const nearestSupport = supports[0] ?? null;
  const nearestResistance = resistances[0] ?? null;
  const dS = nearestSupport && atr > 0 ? (price - nearestSupport.price) / atr : null;
  const dR = nearestResistance && atr > 0 ? (nearestResistance.price - price) / atr : null;
  const nearStrongLevel =
    (dS != null && dS <= 0.75 && (nearestSupport?.touches ?? 0) >= 3) ||
    (dR != null && dR <= 0.75 && (nearestResistance?.touches ?? 0) >= 3);

  const dayAgoIdx = Math.max(0, m15.length - 96);
  const dayAgoClose = m15[dayAgoIdx]?.close ?? price;
  const change24hPct = dayAgoClose > 0 ? ((price - dayAgoClose) / dayAgoClose) * 100 : 0;

  return {
    market, brokerSymbol, price,
    dailyBars: daily.length, m15Bars: m15.length,
    atr14: atr,
    atrPctOfPrice: price > 0 ? (atr / price) * 100 : 0,
    volRatio,
    regime, regimeNote,
    nearestSupport, nearestResistance,
    distToSupportAtr: dS, distToResistanceAtr: dR,
    nearStrongLevel,
    change24hPct,
  };
}

// ── Data refresh into market_candles ───────────────────────────────────────

let candlesTableEnsured = false;
async function ensureMarketCandlesTable(): Promise<void> {
  if (candlesTableEnsured) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS market_candles (
    symbol TEXT NOT NULL, timeframe TEXT NOT NULL, timestamp TIMESTAMPTZ NOT NULL,
    open DOUBLE PRECISION, high DOUBLE PRECISION, low DOUBLE PRECISION, close DOUBLE PRECISION,
    volume DOUBLE PRECISION, UNIQUE(symbol, timeframe, timestamp))`);
  candlesTableEnsured = true;
}

async function persistCandles(market: string, timeframe: "1day" | "15min", rows: BriefCandle[]): Promise<void> {
  await ensureMarketCandlesTable();
  for (let i = 0; i < rows.length; i += 1000) {
    const slice = rows.slice(i, i + 1000);
    const ch: string[] = []; const va: any[] = [];
    slice.forEach((c, j) => {
      ch.push(`($${j * 8 + 1},$${j * 8 + 2},$${j * 8 + 3},$${j * 8 + 4},$${j * 8 + 5},$${j * 8 + 6},$${j * 8 + 7},$${j * 8 + 8})`);
      va.push(market, timeframe, c.timestamp, c.open, c.high, c.low, c.close, c.volume);
    });
    await pool.query(
      `INSERT INTO market_candles (symbol,timeframe,timestamp,open,high,low,close,volume) VALUES ${ch.join(",")} ON CONFLICT (symbol,timeframe,timestamp) DO NOTHING`,
      va,
    );
  }
}

// ── Briefing generation ────────────────────────────────────────────────────

/** Broker is usable only when the socket is open AND app + account auth completed.
 *  A merely "connected" socket (pre-auth, or mid-reauth after a reconnect) will
 *  reject every symbol/history request — treat it as not ready. */
export function isBrokerReady(api: { isConnected: boolean } | null | undefined): boolean {
  return !!api && api.isConnected === true;
}

async function getBrokerApi(): Promise<CTraderAPI> {
  // Dynamic import to avoid a routes.ts ↔ morning-briefing.ts import cycle.
  const { getActiveCTraderAPI } = await import("./routes");
  const api = getActiveCTraderAPI();
  if (!isBrokerReady(api)) {
    throw new Error("Broker connection is not ready (connected + authenticated + account authorized required) — cannot refresh market data");
  }
  return api!;
}

async function askAIForBriefing(metrics: MarketMetrics[], watchlist: string[], failures: string[]): Promise<Record<string, any>> {
  const prompt = `You are the head strategist writing the Chairman's MORNING BRIEFING before the London open.
This briefing is READ-ONLY market intelligence — it never places trades. Rank the watchlist markets by
where the best edge is TODAY for a support/resistance bounce style (buy strong support in an uptrend/range,
sell strong resistance in a downtrend/range; avoid chop and avoid chasing mid-range prices).

Per-market computed metrics (deterministic, from fresh broker candles):
${JSON.stringify(metrics.map(m => ({
    market: m.market,
    price: Number(m.price.toFixed(5)),
    regime: m.regime,
    regimeNote: m.regimeNote,
    atrPctOfPrice: Number(m.atrPctOfPrice.toFixed(3)),
    volRatio: Number(m.volRatio.toFixed(2)),
    change24hPct: Number(m.change24hPct.toFixed(2)),
    nearestSupport: m.nearestSupport ? { price: Number(m.nearestSupport.price.toFixed(5)), touches: m.nearestSupport.touches, distanceAtr: m.distToSupportAtr != null ? Number(m.distToSupportAtr.toFixed(2)) : null } : null,
    nearestResistance: m.nearestResistance ? { price: Number(m.nearestResistance.price.toFixed(5)), touches: m.nearestResistance.touches, distanceAtr: m.distToResistanceAtr != null ? Number(m.distToResistanceAtr.toFixed(2)) : null } : null,
    nearStrongLevel: m.nearStrongLevel,
  })), null, 1)}
${failures.length ? `\nMarkets that could not be scanned this morning (say so honestly): ${failures.join(", ")}` : ""}

Write in PLAIN ENGLISH a non-trader can follow. Respond with JSON only:
{
  "headline": "one sentence — where the best edge is this morning and why",
  "summary": "3-5 sentence overview of the whole picture across markets",
  "rankings": [
    {
      "market": "string (one of ${watchlist.join(", ")})",
      "rank": 1,
      "edgeScore": 0-100,
      "stance": "prime" | "watch" | "avoid",
      "reasoning": "2-3 plain-English sentences: the level, the regime, what would make it a trade"
    }
  ],
  "risks": "1-2 sentences on what could invalidate this picture today (events, vol, chop)"
}
Rank EVERY scanned market. Be honest — if nothing is near a strong level, say the edge is thin today.`;

  const resp = await openai.chat.completions.create({
    model: AI_MODEL,
    messages: [{ role: "user", content: prompt }],
    max_completion_tokens: 4000,
    response_format: { type: "json_object" },
  });
  const text = resp.choices?.[0]?.message?.content || "{}";
  return JSON.parse(text);
}

export async function generateMorningBriefing(slotDate?: string | null): Promise<{ id: number | null; briefing: Record<string, any> }> {
  const watchlist = await storage.getMorningWatchlist();
  const api = await getBrokerApi();
  const symbols = await api.listAllSymbols();

  const now = Date.now();
  const dailyFrom = now - 400 * 24 * 3600 * 1000;
  const m15From = now - 10 * 24 * 3600 * 1000;

  const metrics: MarketMetrics[] = [];
  const failures: string[] = [];
  for (const market of watchlist) {
    try {
      const match = matchBrokerSymbol(market, symbols);
      if (!match) { failures.push(`${market} (no broker symbol)`); continue; }
      const daily = await api.getHistoricalTrendbars(match.symbolId, ProtoOATrendbarPeriod.D1, dailyFrom, now);
      const m15 = await api.getHistoricalTrendbars(match.symbolId, ProtoOATrendbarPeriod.M15, m15From, now);
      const validDaily = daily.filter(isValidOhlc);
      const validM15 = m15.filter(isValidOhlc);
      if (validDaily.length < 60 || validM15.length < 50) {
        failures.push(`${market} (invalid/insufficient history: ${validDaily.length}d/${validM15.length}m15)`);
        continue;
      }
      await persistCandles(market, "1day", validDaily);
      await persistCandles(market, "15min", validM15);
      const marketMetrics = computeMarketMetrics(market, match.symbolName, validDaily, validM15);
      if (!isFinitePositive(marketMetrics.price)) {
        failures.push(`${market} (invalid calculated price)`);
        continue;
      }
      metrics.push(marketMetrics);
      console.log(`[MorningBriefing] Scanned ${market} (${match.symbolName}): price=${metrics[metrics.length - 1].price.toFixed(5)} regime=${metrics[metrics.length - 1].regime}`);
    } catch (err: any) {
      failures.push(`${market} (${err.message})`);
      console.error(`[MorningBriefing] Scan failed for ${market}: ${err.message}`);
    }
  }
  if (metrics.length === 0) {
    throw new Error(`Morning scan produced no market data (${failures.join("; ")})`);
  }

  const ai = await askAIForBriefing(metrics, watchlist, failures);
  const briefing = {
    ...ai,
    generatedAt: new Date().toISOString(),
    watchlist,
    scanFailures: failures,
    metrics,
  };

  const id = await storage.saveMorningBriefing({
    briefingDate: slotDate ?? null,
    headline: typeof ai.headline === "string" ? ai.headline : null,
    briefing,
    markets: metrics as unknown as Record<string, any>[],
  });
  if (id == null) {
    console.log(`[MorningBriefing] Briefing for ${slotDate} already existed — skipped duplicate.`);
  } else {
    console.log(`[MorningBriefing] Saved briefing #${id} — ${metrics.length} markets scanned, ${failures.length} failures.`);
  }
  return { id, briefing };
}

// ── Briefing grading ────────────────────────────────────────────────────────

// Re-export DST helpers from the shared module so existing imports keep working.
export { lastSundayOfMonth, isUkBst, londonCloseUtc, isAfterLondonClose } from "./london-session";
import { londonSessionWindow, londonCloseUtc, isAfterLondonClose } from "./london-session";

// Thresholds used to decide whether a ranked call was correct.
export const GRADE_PRIME_THRESHOLD = 0.8; // range ≥ 0.8× ATR → prime call correct
export const GRADE_AVOID_THRESHOLD = 0.6; // range < 0.6× ATR → avoid call correct

export type RankingActual = { range: number };

/**
 * Pure scoring function — no DB, fully unit-testable.
 *
 * For each ranked market:
 *   prime  → correct (score 1) if actual day-range ≥ GRADE_PRIME_THRESHOLD × ATR14
 *   avoid  → correct (score 1) if actual day-range < GRADE_AVOID_THRESHOLD × ATR14
 *   watch  → uncommitted neutral (score 0.5, weight 1)
 *
 * Returns accuracy 0-100 and a verdict string per market.
 */
export function scoreBriefingRankings(
  rankings: Array<{ market: string; stance?: string }>,
  actuals: Record<string, RankingActual>,
  atrByMarket: Record<string, number>,
): { accuracy: number; verdicts: string[] } {
  const verdicts: string[] = [];
  let totalScore = 0;
  let totalWeight = 0;

  for (const r of rankings) {
    const mkt = r.market;
    const stance = (r.stance || "watch").toLowerCase();
    const atr = atrByMarket[mkt] ?? 0;
    const actual = actuals[mkt];

    if (!actual) {
      verdicts.push(`${mkt}: no data`);
      continue;
    }

    const rangeAtr = atr > 0 ? actual.range / atr : null;

    if (stance === "prime") {
      const credit = rangeAtr != null ? (rangeAtr >= GRADE_PRIME_THRESHOLD ? 1 : 0) : 0.5;
      const verdict = rangeAtr != null
        ? credit === 1
          ? `${mkt} PRIME ✓ — range ${rangeAtr.toFixed(2)}× ATR (good move)`
          : `${mkt} PRIME ✗ — range only ${rangeAtr.toFixed(2)}× ATR (no real follow-through)`
        : `${mkt} PRIME — no ATR reference`;
      totalScore += credit;
      totalWeight += 1;
      verdicts.push(verdict);
    } else if (stance === "avoid") {
      const credit = rangeAtr != null ? (rangeAtr < GRADE_AVOID_THRESHOLD ? 1 : 0) : 0.5;
      const verdict = rangeAtr != null
        ? credit === 1
          ? `${mkt} AVOID ✓ — range ${rangeAtr.toFixed(2)}× ATR (correctly avoided chop)`
          : `${mkt} AVOID ✗ — range ${rangeAtr.toFixed(2)}× ATR (market actually moved; missed it)`
        : `${mkt} AVOID — no ATR reference`;
      totalScore += credit;
      totalWeight += 1;
      verdicts.push(verdict);
    } else {
      // watch: neutral, uncommitted call — half credit, full weight
      const verdict = rangeAtr != null
        ? `${mkt} WATCH — range ${rangeAtr.toFixed(2)}× ATR`
        : `${mkt} WATCH — no data`;
      totalScore += 0.5;
      totalWeight += 1;
      verdicts.push(verdict);
    }
  }

  const accuracy = totalWeight > 0 ? Math.round((totalScore / totalWeight) * 100) : 50;
  return { accuracy, verdicts };
}

/**
 * At grading time, refresh M15 candles from the broker for each market in the
 * briefing so that the London session bars (generated after the 06:00 scan) are
 * present in market_candles before we aggregate the day's high/low.
 *
 * Silently skips markets that fail; falls back to whatever is already stored.
 */
async function refreshCandlesForGrading(
  markets: string[],
  api: CTraderAPI,
  symbols: { symbolId: number; symbolName: string }[],
  from: number,
  to: number,
): Promise<void> {
  for (const market of markets) {
    try {
      const match = matchBrokerSymbol(market, symbols);
      if (!match) continue;
      const bars = await api.getHistoricalTrendbars(match.symbolId, ProtoOATrendbarPeriod.M15, from, to);
      if (bars.length > 0) await persistCandles(market, "15min", bars);
    } catch (err: any) {
      console.warn(`[MorningBriefing] Grade candle refresh failed for ${market}: ${err.message}`);
    }
  }
}

/**
 * After London close, grade today's morning briefing:
 *   1. Fetch fresh M15 candles from the broker (covers London session bars missed
 *      by the 06:00 scan) and persist them so market_candles is up to date.
 *   2. Aggregate each market's actual day high/low from market_candles.
 *   3. Score each ranked call (prime / watch / avoid) via scoreBriefingRankings.
 *   4. Write accuracy_score + grade_notes back to the briefing row.
 *   5. Feed a learning into AI memory.
 *
 * Idempotent: skips if no ungraded briefing exists for today.
 * Defers (stays ungraded) if no candle data can be obtained yet.
 */
export async function gradeMorningBriefing(): Promise<void> {
  const nowDate = new Date();

  // Guard 1: do not grade before London close for today (DST-aware).
  // London close is 16:30 London time:
  //   BST (last Sun Mar → last Sun Oct): 15:30 UTC
  //   GMT (last Sun Oct → last Sun Mar): 16:30 UTC
  if (!isAfterLondonClose(nowDate)) {
    const { hour, minute } = londonCloseUtc(nowDate);
    console.log(`[MorningBriefing] London session not yet closed (close = ${hour}:${String(minute).padStart(2,"0")} UTC today) — grade deferred.`);
    return;
  }

  // Only grade briefings generated today (since midnight UTC).
  const startOfDay = new Date(nowDate);
  startOfDay.setUTCHours(0, 0, 0, 0);

  const row = await storage.getLatestUngradedBriefing(startOfDay.toISOString());
  if (!row) {
    console.log("[MorningBriefing] No ungraded briefing to grade today.");
    return;
  }

  const briefing: Record<string, any> = row.briefing ?? {};
  const metricsArr: any[] = Array.isArray(row.markets)
    ? row.markets
    : (Array.isArray(briefing.metrics) ? briefing.metrics : []);
  const rankings: any[] = Array.isArray(briefing.rankings) ? briefing.rankings : [];

  if (rankings.length === 0) {
    console.log(`[MorningBriefing] Briefing #${row.id} has no rankings — skipping grade.`);
    return;
  }

  // Build a lookup: market → atr14 from the briefing-time metrics
  const atrByMarket: Record<string, number> = {};
  for (const m of metricsArr) {
    if (m.market && typeof m.atr14 === "number" && m.atr14 > 0) {
      atrByMarket[m.market] = m.atr14;
    }
  }

  const briefingDate: string = row.briefing_date; // YYYY-MM-DD
  const nowMs = nowDate.getTime();
  // Refresh window: from the briefing's created_at (≈06:00) to now (≈15:30/16:30),
  // covering all London session M15 bars that weren't stored at scan time.
  const refreshFrom = new Date(row.created_at).getTime();

  // Step 1: try to refresh candles from the broker so London session bars exist.
  try {
    const api = await getBrokerApi();
    const symbols = await api.listAllSymbols();
    const markets = rankings.map((r: any) => r.market).filter(Boolean);
    await refreshCandlesForGrading(markets, api, symbols, refreshFrom, nowMs);
    console.log(`[MorningBriefing] Refreshed session candles for ${markets.join(", ")} before grading.`);
  } catch (err: any) {
    // Broker may be offline; proceed with whatever is already in market_candles.
    console.warn(`[MorningBriefing] Broker unavailable for grade-time candle refresh (${err.message}); using stored candles.`);
  }

  // Step 2: aggregate high/low from M15 candles covering the London session only
  // (London open → London close for the briefing date, DST-aware).
  // Using the daily candle would include the 06:00 pre-market scan snapshot;
  // aggregating M15 rows from the session window gives the actionable intraday move.
  const briefingDay = new Date(briefingDate + "T12:00:00.000Z"); // noon UTC — safely inside the day
  const { openMs, closeMs } = londonSessionWindow(briefingDay);
  const sessionOpen  = new Date(openMs).toISOString();
  const sessionClose = new Date(closeMs).toISOString();

  const actuals: Record<string, RankingActual> = {};
  for (const r of rankings) {
    const mkt: string = r.market;
    if (!mkt) continue;
    try {
      const { rows } = await pool.query(
        `SELECT MAX(high) AS high, MIN(low) AS low FROM market_candles
         WHERE symbol = $1 AND timeframe = '15min'
           AND timestamp >= $2 AND timestamp <= $3`,
        [mkt, sessionOpen, sessionClose]
      );
      if (rows.length > 0 && rows[0].high != null) {
        const h = Number(rows[0].high), l = Number(rows[0].low);
        if (isFinite(h) && isFinite(l) && h > l) {
          actuals[mkt] = { range: h - l };
        }
      }
    } catch (err: any) {
      console.warn(`[MorningBriefing] Could not fetch actuals for ${mkt}: ${err.message}`);
    }
  }

  // Guard 2: do not finalise the grade if any prime/avoid ranked market is missing
  // candle data — those are the committed calls and missing them skews the score.
  // Defer until the next reconcile tick (candles may still be arriving).
  const committedMissingData = rankings
    .filter((r: any) => {
      const s = (r.stance || "watch").toLowerCase();
      return (s === "prime" || s === "avoid") && !actuals[r.market];
    })
    .map((r: any) => r.market);

  if (committedMissingData.length > 0) {
    console.log(`[MorningBriefing] Candle data missing for committed markets (${committedMissingData.join(", ")}) — grade deferred (will retry next tick).`);
    return;
  }

  if (Object.keys(actuals).length === 0) {
    console.log(`[MorningBriefing] No candle data for briefing #${row.id} on ${briefingDate} — grade deferred (will retry next tick).`);
    return;
  }

  // Step 3: score.
  const { accuracy, verdicts } = scoreBriefingRankings(rankings, actuals, atrByMarket);

  const gradeNotes =
    `Morning scan scored ${accuracy}/100 on ${briefingDate}. ` +
    verdicts.join("; ") + ". " +
    (accuracy >= 70
      ? "Strong edge identification — the top-ranked markets had real opportunity."
      : accuracy >= 40
        ? "Mixed edge identification — some calls hit, some missed."
        : "Weak edge identification — the ranked calls did not pay off today; review the S/R proximity and regime filters.");

  await storage.updateMorningBriefingGrade(row.id, { accuracyScore: accuracy, gradeNotes });

  // Step 4: feed a learning so future scans improve.
  const primeMarkets = rankings.filter((r: any) => (r.stance || "").toLowerCase() === "prime").map((r: any) => r.market);
  const avoidMarkets = rankings.filter((r: any) => (r.stance || "").toLowerCase() === "avoid").map((r: any) => r.market);
  const learning =
    `[MORNING BRIEFING GRADE] ${briefingDate} scan scored ${accuracy}/100. ` +
    `Prime calls: ${primeMarkets.join(", ") || "none"}. ` +
    `Avoid calls: ${avoidMarkets.join(", ") || "none"}. ` +
    verdicts.join("; ") + `. ` +
    `[WHY IT MATTERS] Tracks whether near-S/R + regime signals actually precede real intraday moves during the London session. ` +
    `[WHAT TO DO] ${accuracy >= 70 ? "The edge identification is reliable — trust prime calls." : accuracy >= 40 ? "Edge is inconsistent; increase the nearStrongLevel requirement or require higher touch count." : "Edge identification is failing; reconsider proximity thresholds or add volume confirmation."}`;

  await storage.saveLearning("morning_briefing_grade", learning, Math.max(0.3, Math.min(0.9, accuracy / 100)), {
    briefingId: row.id,
    briefingDate,
    accuracy,
    verdicts,
  });

  console.log(`[MorningBriefing] Graded briefing #${row.id} for ${briefingDate} — accuracy ${accuracy}/100`);
}

// ── Scheduler (mirrors situation-report.ts: idempotent, restart-safe) ──────

const SLOT = { hour: 6, minute: 0 }; // 06:00 UTC — one hour before London open
// Keep retrying until midday UTC: broker startup/reauth after a prod restart can
// take well past the nominal slot, and a late-morning briefing still beats none.
// The one-per-date DB unique index guarantees only one scheduled briefing lands.
const CATCH_UP_WINDOW_MS = 6 * 60 * 60 * 1000;

let schedulerInterval: ReturnType<typeof setInterval> | null = null;
let generating = false;

function utcDateStr(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/** Pure scheduling decision (unit-testable): should this tick attempt a briefing? */
export function shouldAttemptBriefing(now: Date, opts: { alreadyGenerated: boolean; brokerReady: boolean; inFlight: boolean }): { attempt: boolean; reason: string } {
  const day = now.getUTCDay();
  if (day === 0 || day === 6) return { attempt: false, reason: "weekend" };
  const slotMs = (SLOT.hour * 60 + SLOT.minute) * 60 * 1000;
  const nowMs = ((now.getUTCHours() * 60 + now.getUTCMinutes()) * 60 + now.getUTCSeconds()) * 1000;
  if (nowMs < slotMs) return { attempt: false, reason: "before slot" };
  if (nowMs - slotMs > CATCH_UP_WINDOW_MS) return { attempt: false, reason: "past catch-up window" };
  if (opts.inFlight) return { attempt: false, reason: "generation in flight" };
  if (opts.alreadyGenerated) return { attempt: false, reason: "already generated today" };
  if (!opts.brokerReady) return { attempt: false, reason: "broker not ready — waiting" };
  return { attempt: true, reason: "due" };
}

let lastNotReadyLogMinute = -1;

async function reconcileToday(): Promise<void> {
  const now = new Date();
  const today = utcDateStr(now);

  // Cheap DB check first only when in-window; use pure decision helper.
  const day = now.getUTCDay();
  if (day === 0 || day === 6) return;
  const slotMs = (SLOT.hour * 60 + SLOT.minute) * 60 * 1000;
  const nowMs = ((now.getUTCHours() * 60 + now.getUTCMinutes()) * 60 + now.getUTCSeconds()) * 1000;
  if (nowMs < slotMs || nowMs - slotMs > CATCH_UP_WINDOW_MS) return;

  const existing = await storage.listMorningBriefings({ date: today, limit: 1 });
  const { getActiveCTraderAPI } = await import("./routes");
  const decision = shouldAttemptBriefing(now, {
    alreadyGenerated: existing.length > 0,
    brokerReady: isBrokerReady(getActiveCTraderAPI()),
    inFlight: generating,
  });
  if (!decision.attempt) {
    // Log "waiting for broker" at most once per 10 minutes to avoid log spam.
    if (decision.reason.startsWith("broker not ready")) {
      const bucket = Math.floor(now.getUTCMinutes() / 10);
      if (bucket !== lastNotReadyLogMinute) {
        lastNotReadyLogMinute = bucket;
        console.log(`[MorningBriefing] Slot due but broker not ready (auth incomplete) — will retry until ${SLOT.hour + CATCH_UP_WINDOW_MS / 3600000}:00 UTC.`);
      }
    }
    return;
  }

  generating = true;
  try {
    await generateMorningBriefing(today);
  } catch (err: any) {
    console.error(`[MorningBriefing] Scheduled generation failed (will retry next tick): ${err.message}`);
  } finally {
    generating = false;
  }
}

export function startMorningBriefingScheduler(): void {
  if (schedulerInterval) clearInterval(schedulerInterval);
  reconcileToday().catch(err => console.error("[MorningBriefing] startup reconcile error:", err.message));
  schedulerInterval = setInterval(() => {
    reconcileToday().catch(err => console.error("[MorningBriefing] reconcile error:", err.message));
  }, 60 * 1000);
  console.log("[MorningBriefing] Scheduler started — pre-market scan weekdays 06:00 UTC (retries until 12:00 UTC if the broker isn't ready).");
}

export function stopMorningBriefingScheduler(): void {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}
