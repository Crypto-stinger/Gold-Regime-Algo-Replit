// Task: prove the GBPUSD / US30 edge before any money follows it.
// Fixes the three flaws the architect flagged in the exploratory scan:
//   1. REAL broker costs — live bid/ask spread samples + symbol details
//      (contract size, commission, swap, min volume) from cTrader, not the
//      SPREAD_EST guess map.
//   2. FROZEN normalization — the price-rescale factor comes from daily data
//      strictly BEFORE the test window (no calibration on the sample itself).
//   3. WALK-FORWARD split — in-sample = first ~3 months, out-of-sample =
//      last ~3 months; only OOS counts. XAUUSD runs as the control.
// Plus native session handling: US30 restricted to US cash hours, GBPUSD to
// London+NY, expressed via the engine's wrap-around blackout window.
//
// Run: npx tsx server/scripts/validate-edge.ts
// Uses dev market_candles data (downloaded by scan-markets.ts). Read-only.
import { CTraderAPI, type CTraderConfig } from "../ctrader-api";
import { ensureFreshAccessToken, getActiveAccessToken } from "../ctrader-token-manager";
import { runSRBacktest } from "../sr-backtest";
import { computeRoundTripCost, toEngineCostParams } from "./edge-cost-model";
import { pool } from "../storage";
import type { Candle } from "../../shared/schema";

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

type Target = {
  key: string;
  patterns: RegExp[];
  // Session gate expressed as the engine's wrap-around overnight blackout:
  // blackout [start, end) UTC ⇒ entries allowed only [end, start).
  blackoutStartUTC: number;
  blackoutEndUTC: number;
  sessionNote: string;
  // See edge-cost-model: USD_PER_MILLION_USD commission converts exactly to
  // price units ONLY for USD-notional symbols; model throws otherwise.
  usdNotionalCommission: boolean;
  // Broker-typical spread (price units). A short live sample is unstable
  // (rollover spikes wide, quiet demo feed can print near-zero); the
  // WORST-case leg is floored here so a fluke-tight sample can never
  // manufacture an edge.
  typicalSpread: number;
};

const TARGETS: Target[] = [
  // London 07:00 → NY close 20:00 UTC (summer). Blocked: 20:00→07:00.
  { key: "GBPUSD", patterns: [/^GBPUSD$/i], blackoutStartUTC: 20, blackoutEndUTC: 7, sessionNote: "London+NY 07-20 UTC", usdNotionalCommission: true, typicalSpread: 0.00010 },
  // US cash session 13:30–20:00 UTC (EDT). Engine hours are whole — allow 13-20.
  // Index CFD: USD-per-million commission conversion is NOT defined for it —
  // the cost model throws if the broker reports a nonzero commission (it
  // currently reports zero: spread-only pricing).
  { key: "US30", patterns: [/^US30\b/i, /^US30\./i, /^DJ30/i, /^DOW/i], blackoutStartUTC: 20, blackoutEndUTC: 13, sessionNote: "US cash 13-20 UTC", usdNotionalCommission: false, typicalSpread: 2.0 },
  // Control: same config the exploratory scan used for gold (21-02 blackout).
  { key: "XAUUSD", patterns: [/^XAUUSD$/i], blackoutStartUTC: 21, blackoutEndUTC: 2, sessionNote: "scan default 21-02 blackout (control)", usdNotionalCommission: true, typicalSpread: 0.35 },
];

async function loadCandles(symbol: string, timeframe: string): Promise<Candle[]> {
  const r = await pool.query(
    `SELECT timestamp, open, high, low, close, volume FROM market_candles
     WHERE symbol=$1 AND timeframe=$2 ORDER BY timestamp ASC`, [symbol, timeframe]);
  return r.rows.map((row: any) => ({
    timestamp: new Date(row.timestamp).toISOString(),
    open: +row.open, high: +row.high, low: +row.low, close: +row.close, volume: +(row.volume ?? 0),
  }));
}

function aggregate(candles: Candle[], minutes: number): Candle[] {
  const out: Candle[] = [];
  let key = ""; let cur: Candle | null = null;
  for (const c of candles) {
    const t = new Date(c.timestamp);
    const slotMin = Math.floor(t.getUTCMinutes() / minutes) * minutes;
    const k = minutes >= 60
      ? `${c.timestamp.slice(0, 13)}:${Math.floor(t.getUTCHours() / (minutes / 60)) * (minutes / 60)}`
      : `${c.timestamp.slice(0, 13)}:${slotMin}`;
    if (k !== key) {
      if (cur) out.push(cur);
      key = k; cur = { ...c };
    } else if (cur) {
      cur.high = Math.max(cur.high, c.high); cur.low = Math.min(cur.low, c.low);
      cur.close = c.close; cur.volume = (cur.volume ?? 0) + (c.volume ?? 0);
    }
  }
  if (cur) out.push(cur);
  return out;
}

async function main() {
  // ── 1. Broker connection: symbol details + live spread samples ──────────
  const clientId = process.env.CTRADER_CLIENT_ID!.trim();
  const clientSecret = process.env.CTRADER_CLIENT_SECRET!.trim();
  const accountId = parseInt(process.env.CTRADER_API_ACCOUNT_ID || process.env.CTRADER_ACCOUNT_ID || "0");
  let accessToken = await ensureFreshAccessToken(clientId, clientSecret);
  if (!accessToken) accessToken = await getActiveAccessToken();
  if (!accessToken || !accountId) throw new Error("cTrader credentials/token missing");
  const api = new CTraderAPI({ clientId, clientSecret, accessToken, accountId, isLive: process.env.CTRADER_IS_LIVE === "true" } as CTraderConfig);
  await api.connect();
  const symbols = await api.listAllSymbols();
  console.log(`Connected. ${symbols.length} symbols on account.`);

  const matched = TARGETS.map(t => ({
    t, match: symbols.find(s => t.patterns.some(p => p.test(s.symbolName))),
  }));
  for (const m of matched) if (!m.match) throw new Error(`No broker symbol for ${m.t.key}`);
  const ids = matched.map(m => m.match!.symbolId);

  let details: any[] = [];
  try {
    details = await api.getSymbolDetails(ids);
  } catch (e: any) {
    console.warn(`Symbol details failed (${e.message}) — continuing with spread-only costs`);
  }
  const detailById = new Map(details.map(d => [d.symbolId, d]));

  const SAMPLE_MS = parseInt(process.env.SPREAD_SAMPLE_MS || "90000");
  console.log(`Sampling live spreads for ${SAMPLE_MS / 1000}s across ${ids.length} symbols...`);
  const spreads = await api.sampleSpreads(ids, SAMPLE_MS);
  api.disconnect?.();

  // ── 2/3. Frozen normalization + walk-forward backtests ──────────────────
  const rows: any[] = [];
  for (const { t, match } of matched) {
    const sym = match!;
    const det = detailById.get(sym.symbolId);
    const sp = spreads[sym.symbolId];

    const daily = await loadCandles(t.key, "1day");
    const m15 = await loadCandles(t.key, "15min");
    if (daily.length < 150 || m15.length < 5000) throw new Error(`${t.key}: insufficient stored data (${daily.length}d/${m15.length}m15)`);

    // Windows: m15 data spans ~2026-02-02 → 2026-08-04 (~6 months).
    const m15Start = m15[0].timestamp;
    const m15End = m15[m15.length - 1].timestamp;
    const midMs = (new Date(m15Start).getTime() + new Date(m15End).getTime()) / 2;
    const isEnd = new Date(midMs).toISOString().slice(0, 10);            // in-sample end
    const oosStart = new Date(midMs + 86400000).toISOString().slice(0, 10); // OOS start (next day)

    // FROZEN normalization: median daily range of the 90 daily bars strictly
    // BEFORE the m15 window start — never touches the test sample.
    const preWindow = daily.filter(d => d.timestamp < m15Start).slice(-90);
    if (preWindow.length < 60) throw new Error(`${t.key}: only ${preWindow.length} pre-window daily bars for normalization`);
    const ranges = preWindow.map(c => c.high - c.low).sort((a, b) => a - b);
    const medRange = ranges[Math.floor(ranges.length / 2)];
    const scale = 45 / medRange; // gold-like median daily range ≈ 45 pts

    // REAL costs in price units: live median spread + round-trip commission.
    // preciseTradingCommissionRate: USD per 1M USD notional, ×1e8? Broker
    // variants differ — we log raw values; commission is converted only when
    // both lotSize and rate are present and the result is sane (<3× spread).
    const liveSpread = sp?.medianSpread ?? 0;
    if (!sp || liveSpread <= 0) {
      throw new Error(`${t.key}: no usable live spread samples (${sp?.samples ?? 0}) — run while the market is open`);
    }
    const lowConfidence = sp.samples < 30;
    // Sampling outside the strategy's session hours (e.g. at the 21-22 UTC
    // rollover) overstates the spread the strategy would actually pay. We
    // therefore bracket: worst case = sampled median (off-session upper
    // bound), best case = 25% of it (typical in-session tightening), and a
    // market only earns a verdict it holds under BOTH.
    const nowH = new Date().getUTCHours();
    const inSession = t.blackoutStartUTC < t.blackoutEndUTC
      ? !(nowH >= t.blackoutStartUTC && nowH < t.blackoutEndUTC)
      : !(nowH >= t.blackoutStartUTC || nowH < t.blackoutEndUTC);
    const midPrice = m15[m15.length - 1].close;
    const costInputs = {
      midPrice,
      lotSizeRaw: det?.lotSize ?? null,
      preciseTradingCommissionRate: det?.preciseTradingCommissionRate ?? null,
      preciseMinCommission: det?.preciseMinCommission ?? null,
      swapLong: det?.swapLong ?? null,
      swapShort: det?.swapShort ?? null,
      pipPosition: det?.pipPosition ?? null,
      overnightHoldFraction: 0.3,
      usdNotionalCommission: t.usdNotionalCommission,
    };
    // Bracket: worst = sampled spread floored at the broker-typical spread
    // (a 90s sample can print fluke-tight on a quiet feed — never let that
    // manufacture an edge), best = 25% of worst (in-session tightening).
    // Commission + financing apply to both.
    const worstSpread = Math.max(liveSpread, t.typicalSpread);
    const floored = worstSpread > liveSpread;
    const worstCost = computeRoundTripCost({ ...costInputs, medianSpreadPriceUnits: worstSpread });
    const bestCost = computeRoundTripCost({ ...costInputs, medianSpreadPriceUnits: worstSpread * 0.25 });
    const costWorst = worstCost.total;
    const costBest = bestCost.total;
    const commissionNote = `${worstCost.commissionRT.toPrecision(3)} price units RT (${worstCost.notes[0]}); financing ${worstCost.financing.toPrecision(3)} (${worstCost.notes[1]})`;

    console.log(`\n── ${t.key} (${sym.symbolName}, id ${sym.symbolId}) — ${t.sessionNote}`);
    console.log(`   details: digits=${det?.digits} contractSize=${det?.lotSize != null ? det.lotSize / 100 : "?"} minVol=${det?.minVolume} swapL/S=${det?.swapLong}/${det?.swapShort} minComm=${det?.preciseMinCommission}`);
    console.log(`   live spread: median=${liveSpread} (${sp.samples} samples, sampled ${nowH}:xx UTC, ${inSession ? "IN session" : "OFF session — upper bound"}${lowConfidence ? ", LOW CONFIDENCE" : ""}${floored ? `, FLOORED to typical ${t.typicalSpread}` : ""}) | commission RT: ${commissionNote}`);
    console.log(`   frozen scale: preWindow medDailyRange=${medRange.toPrecision(4)} → ×${scale.toPrecision(4)} | cost worst=${(costWorst * scale).toFixed(2)} / best=${(costBest * scale).toFixed(2)} gold-pts`);

    const rescale = (rs: Candle[]) => rs.map(c => ({ ...c, open: c.open * scale, high: c.high * scale, low: c.low * scale, close: c.close * scale }));
    const dailyS = rescale(daily);
    const m15S = rescale(m15);
    const h1 = aggregate(m15S, 60);

    const baseCfg: any = {
      strategyMode: "sr_bounce",
      startingBalance: 100000, riskPerTradePct: 0.5, leverage: 100,
      maxDrawdownPct: 10, maxDailyLossPct: 5, maxDailyLossUSD: 2000,
      maxTradesPerDay: 10, maxConsecutiveLosses: 99, atrPeriod: 14,
      executionTimeframe: "15min",
      srTargetPoints: 5, srLevelTolerancePoints: 4, srZonePoints: 3,
      srStopBufferPoints: 3, srBreakoutBufferPoints: 2,
      srAdaptiveTarget: true,
      srOvernightBlackoutEnabled: true,
      srOvernightBlackoutStartHourUTC: t.blackoutStartUTC,
      srOvernightBlackoutEndHourUTC: t.blackoutEndUTC,
    };
    const run = async (label: string, startDate: string, endDate: string, cost: number) => {
      const r = await runSRBacktest({
        ...baseCfg, startDate, endDate,
        // Entire round-trip total charged ONCE (slippage is inside the total).
        ...toEngineCostParams(cost, scale),
      }, { m1: [], m15: m15S, h1, daily: dailyS, events: [] } as any);
      const st: any = r.stats;
      const row = {
        key: t.key, window: label, from: startDate, to: endDate,
        trades: st.totalTrades, winRate: st.winRate, pnl: st.totalPnl ?? st.netPnl,
        pf: st.profitFactor, dd: st.maxDrawdownPct ?? st.maxDrawdown,
      };
      console.log(`   [${label}] ${startDate}→${endDate}: trades=${row.trades} WR=${fmt(row.winRate, 1)}% P&L=$${fmt(row.pnl)} PF=${fmt(row.pf, 2)} maxDD=${fmt(row.dd, 1)}%`);
      rows.push(row);
      return row;
    };
    await run("IS-worst ", m15Start.slice(0, 10), isEnd, costWorst);
    await run("IS-best  ", m15Start.slice(0, 10), isEnd, costBest);
    await run("OOS-worst", oosStart, m15End.slice(0, 10), costWorst);
    await run("OOS-best ", oosStart, m15End.slice(0, 10), costBest);
    // Zero-cost floor: if a market can't win OOS even for free, its DROP
    // verdict is independent of any cost-model assumption.
    await run("OOS-zero ", oosStart, m15End.slice(0, 10), 0);
  }

  // ── Summary + mechanical verdicts (human judgment goes in replit.md) ─────
  console.log(`\n\n=== WALK-FORWARD VALIDATION — V16 S/R, real broker costs, frozen normalization, native sessions ===`);
  console.log("market".padEnd(9) + "window".padEnd(7) + "range".padEnd(24) + "trades  winRate     netP&L      PF   maxDD");
  for (const r of rows) {
    console.log(
      r.key.padEnd(9) + r.window.padEnd(7) + `${r.from}→${r.to}`.padEnd(24) +
      String(r.trades).padStart(6) + `${fmt(r.winRate, 1)}%`.padStart(9) +
      `$${fmt(r.pnl)}`.padStart(11) + fmt(r.pf, 2).padStart(8) + `${fmt(r.dd, 1)}%`.padStart(8));
  }
  console.log("");
  for (const t of TARGETS) {
    const worst = rows.find(r => r.key === t.key && r.window === "OOS-worst");
    const best = rows.find(r => r.key === t.key && r.window === "OOS-best ");
    const zero = rows.find(r => r.key === t.key && r.window === "OOS-zero ");
    if (!worst || !best || !zero) continue;
    // A market must hold its edge under BOTH cost scenarios to be a candidate.
    const verdict =
      best.trades < 20 ? "INSUFFICIENT SAMPLE — too few OOS trades to judge" :
      worst.pf >= 1.25 && worst.pnl > 0 ? "TRADE-CANDIDATE — OOS edge survives even worst-case costs" :
      worst.pf >= 1.05 && worst.pnl > 0 ? "WATCH — marginal OOS edge at worst-case costs" :
      best.pf >= 1.05 && best.pnl > 0 ? "WATCH — OOS edge only under best-case costs; resample spread in session before deciding" :
      zero.pf < 1 || zero.pnl <= 0 ? "DROP — no out-of-sample edge even at ZERO cost (cost-model independent)" :
      "DROP — no out-of-sample edge even at best-case costs";
    console.log(`${t.key.padEnd(9)} → ${verdict}`);
  }
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
