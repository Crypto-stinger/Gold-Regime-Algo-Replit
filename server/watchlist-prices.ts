// Watchlist live prices — dashboard-only market snapshot service.
//
// Shows live bid, day change % and a simple trend indicator for every market
// on the morning-briefing watchlist (Admin panel can change the list). It is
// STRICTLY READ-ONLY market data for the Chairman's dashboard: it never
// places, amends or closes trades and never touches the live trader's
// single-symbol spot machinery (lastSpot / primary symbol / order paths).
//
// Safe plumbing (per the sampleSpreads pattern in ctrader-api.ts):
//  - taps the raw multi-symbol "spotRaw" event for live bids
//  - adds watchlist symbols via an additive multi-symbol SUBSCRIBE_SPOTS —
//    re-subscribing the active trade symbol is harmless
//  - day-open reference + trend come from periodic D1 candle polling
//
// Degrades gracefully: when the broker is down the last snapshot is served
// with stale=true; nothing here ever throws out of the tick loop.
import { ProtoOATrendbarPeriod, type CTraderAPI } from "./ctrader-api";
import { storage } from "./storage";
import { matchBrokerSymbol, isBrokerReady, type BriefCandle } from "./morning-briefing";

export type WatchlistTrend = "up" | "down" | "flat";

export type WatchlistMarketSnapshot = {
  market: string;              // canonical name (XAUUSD, GBPUSD, US30, ...)
  brokerSymbol: string | null; // resolved broker symbol name (null = unresolved)
  price: number | null;        // live bid (falls back to last daily close)
  priceSource: "live" | "candle" | null;
  changePct: number | null;    // vs previous completed daily close
  trend: WatchlistTrend | null;
  lastTickAt: string | null;   // ISO time of last live tick
  digits: number;              // display precision
};

export type WatchlistPricesSnapshot = {
  brokerConnected: boolean;
  stale: boolean;              // true when no live tick on any market in 60s
  updatedAt: string | null;    // most recent tick or candle refresh
  markets: WatchlistMarketSnapshot[];
  note: string | null;
};

type Entry = {
  market: string;
  brokerSymbol: string | null;
  symbolId: number | null;
  rawBid: number;              // raw wire bid (unscaled)
  scaleDigits: number;         // spot wire scale (calibrated vs daily close)
  scaleCalibrated: boolean;
  bid: number | null;
  lastTickAt: number | null;
  prevClose: number | null;    // previous COMPLETED daily close (change ref)
  lastClose: number | null;    // latest daily close (fallback price)
  trend: WatchlistTrend | null;
  digits: number;
  subscribed: boolean;
};

const DAILY_REFRESH_MS = 30 * 60 * 1000;  // candle/trend refresh cadence
const TICK_MS = 60 * 1000;
const STALE_AFTER_MS = 90 * 1000;

const entries = new Map<string, Entry>();
let api: CTraderAPI | null = null;
let spotHandlerApi: CTraderAPI | null = null;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let lastDailyRefreshAt = 0;
let lastCandleUpdateAt = 0;
let refreshing = false;
let watchlistKey = "";

function displayDigits(market: string): number {
  const m = market.toUpperCase();
  if (m.includes("XAU") || m.includes("US30") || m.includes("USTEC") || m.includes("SPX") || m.includes("BTC") || m.includes("ETH")) return 2;
  if (m.includes("JPY")) return 3;
  return 5;
}

/** Pure helpers (unit-testable) ------------------------------------------- */

/** Previous completed daily close: last bar strictly before today (UTC). */
export function pickPrevDailyClose(daily: BriefCandle[], now = new Date()): { prevClose: number | null; lastClose: number | null } {
  if (!daily.length) return { prevClose: null, lastClose: null };
  const today = now.toISOString().slice(0, 10);
  const completed = daily.filter(c => c.timestamp.slice(0, 10) < today);
  const lastClose = daily[daily.length - 1].close;
  const prevClose = completed.length ? completed[completed.length - 1].close : null;
  return { prevClose, lastClose };
}

/** Simple trend from daily closes: 20-day vs 50-day SMA separation. */
export function computeSimpleTrend(daily: BriefCandle[]): WatchlistTrend | null {
  const closes = daily.map(c => c.close);
  if (closes.length < 50) return closes.length >= 20 ? "flat" : null;
  const sma = (n: number) => closes.slice(-n).reduce((a, b) => a + b, 0) / n;
  const s20 = sma(20), s50 = sma(50);
  if (s50 <= 0) return "flat";
  const sepPct = ((s20 - s50) / s50) * 100;
  if (sepPct > 0.15) return "up";
  if (sepPct < -0.15) return "down";
  return "flat";
}

/** Calibrate the spot wire scale so raw/10^d lands near a known daily close.
 *  The spot scale is NOT the price digits (gold: digits=2, scale=5). */
export function calibrateScaleDigits(rawBid: number, referencePrice: number): number | null {
  if (rawBid <= 0 || referencePrice <= 0) return null;
  for (let d = 0; d <= 10; d++) {
    const test = rawBid / Math.pow(10, d);
    if (test >= referencePrice * 0.5 && test <= referencePrice * 1.5) return d;
  }
  return null;
}

type WatchlistSubscriptionTarget = {
  market: string;
  symbolId: number;
  subscribed: boolean;
};

/**
 * Subscribe each watchlist symbol through CTraderAPI's idempotent subscription
 * guard. A broker can reject a mixed batch when it includes Gold, which the
 * live trader already subscribes to; one rejected symbol must not prevent the
 * remaining markets from receiving their candle fallback or live quote.
 */
export async function ensureWatchlistSubscriptions(
  current: Pick<CTraderAPI, "subscribeSpots">,
  targets: WatchlistSubscriptionTarget[],
): Promise<void> {
  for (const target of targets) {
    try {
      await current.subscribeSpots(target.symbolId);
      target.subscribed = true;
    } catch (err: any) {
      console.warn(`[WatchlistPrices] Spot subscription failed for ${target.market}#${target.symbolId}: ${err.message}`);
    }
  }
}

/** Live plumbing ----------------------------------------------------------- */

function onSpotRaw(payload: any): void {
  const sid = Number(payload?.symbolId || 0);
  const rawBid = Number(payload?.bid || 0);
  if (!sid || rawBid <= 0) return;
  for (const e of entries.values()) {
    if (e.symbolId !== sid) continue;
    e.rawBid = rawBid;
    if (!e.scaleCalibrated) {
      const ref = e.prevClose ?? e.lastClose;
      const d = ref != null ? calibrateScaleDigits(rawBid, ref) : null;
      if (d == null) return; // wait for candle reference before trusting scale
      e.scaleDigits = d;
      e.scaleCalibrated = true;
    }
    e.bid = rawBid / Math.pow(10, e.scaleDigits);
    e.lastTickAt = Date.now();
    return;
  }
}

function attachSpotTap(current: CTraderAPI): void {
  if (spotHandlerApi === current) return;
  if (spotHandlerApi) {
    try { spotHandlerApi.off("spotRaw", onSpotRaw); } catch {}
    try { spotHandlerApi.off("reconnected", onReconnected); } catch {}
  }
  current.on("spotRaw", onSpotRaw);
  current.on("reconnected", onReconnected);
  spotHandlerApi = current;
}

function onReconnected(): void {
  // Broker forgets subscriptions across a reconnect — re-subscribe next tick.
  for (const e of entries.values()) e.subscribed = false;
  lastDailyRefreshAt = 0;
}

async function refreshMarkets(current: CTraderAPI): Promise<void> {
  const watchlist = await storage.getMorningWatchlist();
  const key = watchlist.join(",");
  if (key !== watchlistKey) {
    // Admin changed the list — drop removed markets, add new ones.
    for (const m of Array.from(entries.keys())) {
      if (!watchlist.includes(m)) entries.delete(m);
    }
    watchlistKey = key;
  }
  for (const market of watchlist) {
    if (!entries.has(market)) {
      entries.set(market, {
        market, brokerSymbol: null, symbolId: null,
        rawBid: 0, scaleDigits: 5, scaleCalibrated: false,
        bid: null, lastTickAt: null,
        prevClose: null, lastClose: null, trend: null,
        digits: displayDigits(market), subscribed: false,
      });
    }
  }

  // Resolve broker symbols for any unresolved entries.
  const unresolved = Array.from(entries.values()).filter(e => e.symbolId == null);
  if (unresolved.length > 0) {
    const symbols = await current.listAllSymbols();
    for (const e of unresolved) {
      const match = matchBrokerSymbol(e.market, symbols);
      if (match) {
        e.symbolId = match.symbolId;
        e.brokerSymbol = match.symbolName;
      } else {
        console.warn(`[WatchlistPrices] No broker symbol for ${e.market} — shown without live data`);
      }
    }
  }

  // Use the CTraderAPI's shared idempotent guard. Gold is already subscribed
  // by the live trader, and a mixed raw batch containing it makes cTrader
  // reject the entire watchlist request with ALREADY_SUBSCRIBED.
  const toSubscribe = Array.from(entries.values()).filter(e => e.symbolId != null && !e.subscribed);
  if (toSubscribe.length > 0) {
    await ensureWatchlistSubscriptions(
      current,
      toSubscribe.map(e => ({
        market: e.market,
        symbolId: e.symbolId!,
        get subscribed() { return e.subscribed; },
        set subscribed(value: boolean) { e.subscribed = value; },
      })),
    );
  }

  // Daily candles → prev close (day change reference) + trend. Paced by the
  // API's internal 350ms inter-chunk delay; 5 markets ≈ a few seconds.
  const now = Date.now();
  const dailyFrom = now - 120 * 24 * 3600 * 1000;
  for (const e of entries.values()) {
    if (e.symbolId == null) continue;
    try {
      const daily = await current.getHistoricalTrendbars(e.symbolId, ProtoOATrendbarPeriod.D1, dailyFrom, now);
      if (daily.length > 0) {
        const { prevClose, lastClose } = pickPrevDailyClose(daily);
        e.prevClose = prevClose;
        e.lastClose = lastClose;
        e.trend = computeSimpleTrend(daily);
        // Re-check calibration against the fresh reference (guards against a
        // bad early guess when candles arrived after the first ticks).
        if (e.rawBid > 0) {
          const ref = e.prevClose ?? e.lastClose;
          const d = ref != null ? calibrateScaleDigits(e.rawBid, ref) : null;
          if (d != null && d !== e.scaleDigits) {
            console.log(`[WatchlistPrices] Recalibrated spot scale for ${e.market}: ${e.scaleDigits} → ${d}`);
            e.scaleDigits = d;
            e.bid = e.rawBid / Math.pow(10, d);
          }
          if (d != null) e.scaleCalibrated = true;
        }
        lastCandleUpdateAt = Date.now();
      }
    } catch (err: any) {
      console.warn(`[WatchlistPrices] Daily candle refresh failed for ${e.market}: ${err.message}`);
    }
  }
  lastDailyRefreshAt = Date.now();
}

async function tick(): Promise<void> {
  const current = api;
  if (!current || !isBrokerReady(current) || refreshing) return;
  const needsRefresh =
    Date.now() - lastDailyRefreshAt >= DAILY_REFRESH_MS ||
    Array.from(entries.values()).some(e => e.symbolId != null && !e.subscribed);
  if (!needsRefresh && entries.size > 0) return;
  refreshing = true;
  try {
    await refreshMarkets(current);
  } catch (err: any) {
    console.error(`[WatchlistPrices] Refresh failed (will retry): ${err.message}`);
  } finally {
    refreshing = false;
  }
}

/** Called after every successful broker connect (and re-attached on reconnect). */
export function startWatchlistPrices(current: CTraderAPI): void {
  api = current;
  attachSpotTap(current);
  lastDailyRefreshAt = 0; // force immediate refresh on next tick
  if (!tickTimer) {
    tickTimer = setInterval(() => { tick().catch(() => {}); }, TICK_MS);
  }
  tick().catch(err => console.error("[WatchlistPrices] initial tick error:", err.message));
  console.log("[WatchlistPrices] Started — live watchlist prices for the dashboard (read-only).");
}

export function stopWatchlistPrices(): void {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  if (spotHandlerApi) {
    try { spotHandlerApi.off("spotRaw", onSpotRaw); } catch {}
    try { spotHandlerApi.off("reconnected", onReconnected); } catch {}
    spotHandlerApi = null;
  }
  api = null;
}

export async function getWatchlistPricesSnapshot(): Promise<WatchlistPricesSnapshot> {
  const connected = !!api && isBrokerReady(api);
  const watchlist = await storage.getMorningWatchlist();
  const now = Date.now();

  const markets: WatchlistMarketSnapshot[] = watchlist.map(market => {
    const e = entries.get(market);
    if (!e) {
      return { market, brokerSymbol: null, price: null, priceSource: null, changePct: null, trend: null, lastTickAt: null, digits: displayDigits(market) };
    }
    const liveFresh = e.bid != null && e.lastTickAt != null && now - e.lastTickAt <= 15 * 60 * 1000;
    const price = liveFresh ? e.bid : (e.bid ?? e.lastClose);
    const priceSource: WatchlistMarketSnapshot["priceSource"] = e.bid != null ? "live" : (e.lastClose != null ? "candle" : null);
    const changePct = price != null && e.prevClose != null && e.prevClose > 0
      ? ((price - e.prevClose) / e.prevClose) * 100
      : null;
    return {
      market,
      brokerSymbol: e.brokerSymbol,
      price: price ?? null,
      priceSource,
      changePct,
      trend: e.trend,
      lastTickAt: e.lastTickAt ? new Date(e.lastTickAt).toISOString() : null,
      digits: e.digits,
    };
  });

  const newestTick = Math.max(0, ...markets.map(m => (m.lastTickAt ? Date.parse(m.lastTickAt) : 0)));
  const updatedAtMs = Math.max(newestTick, lastCandleUpdateAt);
  const stale = !connected || (newestTick > 0 ? now - newestTick > STALE_AFTER_MS : true);
  let note: string | null = null;
  if (!connected) note = "Broker connection is down — showing last known prices.";
  else if (stale && newestTick === 0) note = "Waiting for live prices from the broker…";
  else if (stale) note = "Live feed quiet — prices may be stale (market closed or feed paused).";

  return {
    brokerConnected: connected,
    stale,
    updatedAt: updatedAtMs > 0 ? new Date(updatedAtMs).toISOString() : null,
    markets,
    note,
  };
}
