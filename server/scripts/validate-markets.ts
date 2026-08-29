// Task #65 validation — done properly after the exploratory scan:
//  1. REAL broker spreads sampled live (no estimates)
//  2. FROZEN normalization: rescale factor computed from data BEFORE the eval window
//  3. Out-of-sample split: evaluate the last ~3 months only (no calibration on it;
//     the in-sample first half is reported for stability comparison)
// Candidates: GBPUSD, US30, plus XAUUSD as the control.
// Runs via: CTRADER_API_ACCOUNT_ID=<token-covered account> npx tsx server/scripts/validate-markets.ts
import { CTraderAPI, ProtoOATrendbarPeriod, type CTraderConfig } from "../ctrader-api";
import { ensureFreshAccessToken, getActiveAccessToken } from "../ctrader-token-manager";
import { runSRBacktest } from "../sr-backtest";
import { pool } from "../storage";
import type { Candle } from "../../shared/schema";

const CANDIDATES = [
  { key: "GBPUSD", patterns: [/^GBPUSD$/i] },
  { key: "US30", patterns: [/^US30\b/i, /^US30\./i, /^DJ30/i] },
  { key: "XAUUSD", patterns: [/^XAUUSD$/i] },
];

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

function aggregate(candles: Candle[], minutes: number): Candle[] {
  const out: Candle[] = []; let key = ""; let cur: Candle | null = null;
  for (const c of candles) {
    const t = new Date(c.timestamp);
    const k = `${c.timestamp.slice(0, 13)}:${Math.floor(t.getUTCMinutes() / minutes) * minutes}`;
    if (k !== key) { if (cur) out.push(cur); key = k; cur = { ...c }; }
    else if (cur) { cur.high = Math.max(cur.high, c.high); cur.low = Math.min(cur.low, c.low); cur.close = c.close; cur.volume = (cur.volume ?? 0) + (c.volume ?? 0); }
  }
  if (cur) out.push(cur);
  return out;
}

const medianRange = (daily: Candle[]) => {
  const r = daily.map(c => c.high - c.low).sort((a, b) => a - b);
  return r.length ? r[Math.floor(r.length / 2)] : 0;
};

async function loadCandles(symbol: string, timeframe: string): Promise<Candle[]> {
  const { rows } = await pool.query(
    `SELECT timestamp, open, high, low, close, volume FROM market_candles
     WHERE symbol=$1 AND timeframe=$2 ORDER BY timestamp ASC`, [symbol, timeframe]);
  return rows.map((r: any) => ({
    timestamp: new Date(r.timestamp).toISOString(),
    open: +r.open, high: +r.high, low: +r.low, close: +r.close, volume: +(r.volume ?? 0),
  }));
}

async function runWindow(label: string, daily: Candle[], m15All: Candle[], fromISO: string, toISO: string, scale: number, spread: number) {
  const m15 = m15All.filter(c => c.timestamp >= fromISO && c.timestamp < toISO);
  const rescale = (rows: Candle[]) => rows.map(c => ({ ...c, open: c.open * scale, high: c.high * scale, low: c.low * scale, close: c.close * scale }));
  const dailyS = rescale(daily.filter(c => c.timestamp < toISO));
  const m15S = rescale(m15);
  const h1 = aggregate(m15S, 60);
  const cfg: any = {
    strategyMode: "sr_bounce",
    startDate: fromISO.slice(0, 10), endDate: toISO.slice(0, 10),
    startingBalance: 100000, riskPerTradePct: 0.5, leverage: 100,
    maxDrawdownPct: 10, maxDailyLossPct: 5, maxDailyLossUSD: 2000,
    maxTradesPerDay: 10, maxConsecutiveLosses: 99, atrPeriod: 14,
    spreadPoints: spread * scale, slippagePoints: (spread * scale) / 3,
    executionTimeframe: "15min",
    srAdaptiveTarget: true, srOvernightBlackoutEnabled: true,
  };
  const r = await runSRBacktest(cfg, { m1: [], m15: m15S, h1, daily: dailyS, events: [] } as any);
  const st: any = r.stats;
  return { label, trades: st.totalTrades, winRate: st.winRate, pnl: st.totalPnl ?? st.netPnl, pf: st.profitFactor };
}

async function main() {
  const clientId = process.env.CTRADER_CLIENT_ID!.trim();
  const clientSecret = process.env.CTRADER_CLIENT_SECRET!.trim();
  const accountId = parseInt(process.env.CTRADER_API_ACCOUNT_ID || process.env.CTRADER_ACCOUNT_ID || "0");
  let accessToken = await ensureFreshAccessToken(clientId, clientSecret);
  if (!accessToken) accessToken = await getActiveAccessToken();
  if (!accessToken || !accountId) throw new Error("cTrader credentials/token missing");
  const api = new CTraderAPI({ clientId, clientSecret, accessToken, accountId, isLive: process.env.CTRADER_IS_LIVE === "true" } as CTraderConfig);
  api.on("error", (e: any) => console.log("[api error]", e?.message || e));
  let connected = false;
  for (let i = 1; i <= 3 && !connected; i++) {
    try { await api.connect(); connected = true; }
    catch (e: any) { console.log(`connect attempt ${i} failed: ${e?.message}`); await new Promise(r => setTimeout(r, 20000)); }
  }
  if (!connected) throw new Error("could not connect after 3 attempts");

  const symbols = await api.listAllSymbols();
  const resolved = CANDIDATES.map(c => ({ ...c, match: symbols.find(s => c.patterns.some(p => p.test(s.symbolName))) }));
  for (const r of resolved) if (!r.match) throw new Error(`No broker symbol for ${r.key}`);

  console.log("Sampling REAL live spreads for 20s:", resolved.map(r => r.match!.symbolName).join(", "));
  const spreads = await api.sampleSpreads(resolved.map(r => r.match!.symbolId), 60000);

  const now = Date.now();
  const results: any[] = [];
  for (const r of resolved) {
    const sp = spreads[r.match!.symbolId];
    console.log(`\n── ${r.key}: live spread=${sp.medianSpread} (${sp.samples} ticks, bid=${sp.lastBid})`);
    if (sp.samples < 3) { console.log("   not enough ticks — market may be closed; aborting this symbol"); results.push({ key: r.key, error: "no live ticks" }); continue; }

    let daily = await loadCandles(r.key, "1day");
    let m15 = await loadCandles(r.key, "15min");
    if (m15.length < 5000) { // top up from broker if the scan table is thin
      daily = await api.getHistoricalTrendbars(r.match!.symbolId, ProtoOATrendbarPeriod.D1, now - 400 * 86400000, now);
      m15 = await api.getHistoricalTrendbars(r.match!.symbolId, ProtoOATrendbarPeriod.M15, now - 185 * 86400000, now);
    }

    // Out-of-sample window: last 92 days. FROZEN normalization: scale factor from
    // the 90 daily bars ENDING at the window start (no future data).
    const oosFrom = new Date(now - 92 * 86400000).toISOString();
    const isFrom = new Date(now - 184 * 86400000).toISOString();
    const nowISO = new Date(now).toISOString();
    const preOos = daily.filter(c => c.timestamp < oosFrom).slice(-90);
    const preIs = daily.filter(c => c.timestamp < isFrom).slice(-90);
    if (preIs.length < 60) { results.push({ key: r.key, error: "insufficient pre-window history" }); continue; }
    const scaleOos = 45 / medianRange(preOos);
    const scaleIs = 45 / medianRange(preIs);

    // conservative floor: quiet-hours samples can understate the real cost
    const FLOOR: Record<string, number> = { GBPUSD: 0.00008, US30: 1.0, XAUUSD: 0.25 };
    const spread = Math.max(sp.medianSpread, FLOOR[r.key] ?? 0);
    const oos = await runWindow("OOS", daily, m15, oosFrom, nowISO, scaleOos, spread);
    const ins = await runWindow("IS", daily, m15, isFrom, oosFrom, scaleIs, spread);
    results.push({ key: r.key, symbol: r.match!.symbolName, spread, ins, oos });
    console.log(`   in-sample : trades=${ins.trades} WR=${fmt(ins.winRate,1)}% P&L=$${fmt(ins.pnl)} PF=${fmt(ins.pf,2)}`);
    console.log(`   OUT-sample: trades=${oos.trades} WR=${fmt(oos.winRate,1)}% P&L=$${fmt(oos.pnl)} PF=${fmt(oos.pf,2)}`);
  }

  console.log(`\n\n=== VALIDATION (real live spreads, frozen normalization, out-of-sample = last 3 months) ===`);
  for (const r of results) {
    if (r.error) { console.log(`${r.key}: ${r.error}`); continue; }
    console.log(`${r.key.padEnd(8)} spread=${r.spread}  IS: ${r.ins.trades}tr ${fmt(r.ins.winRate,1)}% $${fmt(r.ins.pnl)} PF ${fmt(r.ins.pf,2)}   OOS: ${r.oos.trades}tr ${fmt(r.oos.winRate,1)}% $${fmt(r.oos.pnl)} PF ${fmt(r.oos.pf,2)}`);
  }
  api.disconnect();
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
