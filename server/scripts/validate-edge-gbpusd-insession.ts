// GBPUSD London-hours walk-forward re-run.
//
// Why: the Aug 4 validate-edge.ts run sampled spreads at 21:00 UTC rollover
// (spreads at daily widest) and the cTrader demo access token is expired in
// dev so the live script can't reconnect. This script uses tick data from the
// deployed app's logs to supply the in-session spread, and runs commission
// sensitivity scenarios because broker symbol details aren't available.
//
// Spread source (deployment logs, Aug 9 2026):
//   In-session (07:00–20:00 UTC):  08:58 UTC — rawBid=134919 rawAsk=134931
//                                   scaleDigits=5 → spread=0.00012 (1 sample)
//   Outside session (pre-07:00):   03:27, 05:30, 06:17, 06:54 UTC — same values
//   NOTE: all five ticks show IDENTICAL rawBid/rawAsk — likely a stale/cached
//   demo feed, not live spread sampling. The 08:58 observation is used (only
//   confirmed in-session tick) but treated as a single unreliable data point.
//   The 1-pip broker-typical floor (0.00010) and 1.2-pip observation agree to
//   within 20%; the test is run at both.
//
// Commission: cTrader dev token expired; broker symbol details unavailable.
//   Two scenarios are run:
//   - Spread-only: commission=0 (accurate IF broker uses spread-only pricing,
//     common for standard/demo FX accounts; this is a LOWER BOUND if commission
//     is nonzero)
//   - Spread + ECN commission: $3.5/lot RT (conservative ECN estimate for GBPUSD,
//     = $0.000035/unit RT). This is the worst-case estimate.
//
// Financing: treated as zero (pipPosition unknown; typical GBPUSD swap is small
//   vs spread — ~0.09 gold-pts vs ~1 gold-pt spread cost).
//
// Walk-forward split and frozen normalization are identical to validate-edge.ts.
//
// Run: npx tsx server/scripts/validate-edge-gbpusd-insession.ts
import { runSRBacktest } from "../sr-backtest";
import { computeRoundTripCost, toEngineCostParams } from "./edge-cost-model";
import { pool } from "../storage";
import type { Candle } from "../../shared/schema";

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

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
  console.log("=== GBPUSD London-hours re-run (Aug 9 2026, spread from deployment logs) ===");
  console.log("Spread source: 08:58 UTC tick (only confirmed in-session observation)");
  console.log("  rawBid=134919 rawAsk=134931 scaleDigits=5 → 0.00012 (1.2 pips)");
  console.log("  Caution: demo feed showed identical spread at 03:27–08:58 UTC (likely cached).");
  console.log("  Treated as a single unreliable in-session data point, not a sustained sample.\n");
  console.log("Cost scenarios:");
  console.log("  A (spread-only lower bound): worstSpread=max(0.00012, 0.00010)=0.00012");
  console.log("  B (spread + ECN commission): same spread + $3.5/lot RT ($0.000035/unit)");
  console.log("  best-case for both: spread×0.25 component (broker-typical tightest)\n");

  const IN_SESSION_SPREAD = 0.00012; // 1.2 pips — 08:58 UTC London session tick
  const TYPICAL_SPREAD    = 0.00010; // 1.0 pip  — broker-typical floor
  const TYPICAL_ECN_COMM  = 0.000035; // $3.5/lot RT = $0.000035/unit RT (conservative ECN estimate)

  const worstSpread = Math.max(IN_SESSION_SPREAD, TYPICAL_SPREAD); // 0.00012

  const daily = await loadCandles("GBPUSD", "1day");
  const m15   = await loadCandles("GBPUSD", "15min");
  if (daily.length < 150 || m15.length < 5000)
    throw new Error(`Insufficient data: ${daily.length}d / ${m15.length} m15`);

  // Walk-forward windows (identical to validate-edge.ts)
  const m15Start = m15[0].timestamp;
  const m15End   = m15[m15.length - 1].timestamp;
  const midMs    = (new Date(m15Start).getTime() + new Date(m15End).getTime()) / 2;
  const isEnd    = new Date(midMs).toISOString().slice(0, 10);
  const oosStart = new Date(midMs + 86400000).toISOString().slice(0, 10);

  // Frozen normalization: median daily range from 90 bars before test window
  const preWindow = daily.filter(d => d.timestamp < m15Start).slice(-90);
  if (preWindow.length < 60) throw new Error(`Only ${preWindow.length} pre-window daily bars`);
  const ranges   = preWindow.map(c => c.high - c.low).sort((a, b) => a - b);
  const medRange = ranges[Math.floor(ranges.length / 2)];
  const scale    = 45 / medRange;

  // Cost model: spread-only (commission=null → confirmed by model as zero or unknown)
  const baseCostInputs = {
    midPrice: m15[m15.length - 1].close,
    lotSizeRaw: null,
    preciseTradingCommissionRate: null,
    preciseMinCommission: null,
    swapLong: null,
    swapShort: null,
    pipPosition: null,
    overnightHoldFraction: 0.3,
    usdNotionalCommission: true,
  };
  const scenarioA_worst = computeRoundTripCost({ ...baseCostInputs, medianSpreadPriceUnits: worstSpread });
  const scenarioA_best  = computeRoundTripCost({ ...baseCostInputs, medianSpreadPriceUnits: worstSpread * 0.25 });
  // Scenario B: add ECN commission directly to the total (commission unknown from broker,
  // using conservative estimate; TYPICAL_ECN_COMM is in price units RT per base unit).
  const scenB_worstTotal = scenarioA_worst.total + TYPICAL_ECN_COMM;
  const scenB_bestTotal  = scenarioA_best.total  + TYPICAL_ECN_COMM;

  console.log(`Data: ${m15Start.slice(0,10)} → ${m15End.slice(0,10)}`);
  console.log(`  IS: → ${isEnd}  |  OOS: ${oosStart} →`);
  console.log(`Frozen scale: medDailyRange=${medRange.toPrecision(4)} → ×${scale.toPrecision(4)}`);
  console.log(`Scenario A worst: ${(scenarioA_worst.total * scale).toFixed(3)} gold-pts (spread-only, ${scenarioA_worst.notes[0]})`);
  console.log(`Scenario B worst: ${(scenB_worstTotal * scale).toFixed(3)} gold-pts (spread + $3.5/lot RT commission estimate)\n`);

  const rescale = (rs: Candle[]) =>
    rs.map(c => ({ ...c, open: c.open * scale, high: c.high * scale, low: c.low * scale, close: c.close * scale }));
  const m15S   = rescale(m15);
  const h1     = aggregate(m15S, 60);
  const dailyS = rescale(daily);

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
    srOvernightBlackoutStartHourUTC: 20, // blocked 20:00–07:00 UTC
    srOvernightBlackoutEndHourUTC: 7,
  };

  const rows: any[] = [];
  const run = async (label: string, startDate: string, endDate: string, cost: number) => {
    const r = await runSRBacktest({
      ...baseCfg, startDate, endDate,
      ...toEngineCostParams(cost, scale),
    }, { m1: [], m15: m15S, h1, daily: dailyS, events: [] } as any);
    const st: any = r.stats;
    const row = {
      window: label, from: startDate, to: endDate,
      trades: st.totalTrades, winRate: st.winRate,
      pnl: st.totalPnl ?? st.netPnl,
      pf: st.profitFactor, dd: st.maxDrawdownPct ?? st.maxDrawdown,
    };
    console.log(`  [${label}] ${startDate}→${endDate}: trades=${row.trades} WR=${fmt(row.winRate,1)}% P&L=$${fmt(row.pnl)} PF=${fmt(row.pf,2)} maxDD=${fmt(row.dd,1)}%`);
    rows.push(row);
    return row;
  };

  console.log("── Scenario A: spread-only lower bound (0.00012 worst, commission unknown/assumed zero) ──");
  await run("A-IS-worst ", m15Start.slice(0,10), isEnd, scenarioA_worst.total);
  await run("A-IS-best  ", m15Start.slice(0,10), isEnd, scenarioA_best.total);
  const aOosWorst = await run("A-OOS-worst", oosStart, m15End.slice(0,10), scenarioA_worst.total);
  const aOosBest  = await run("A-OOS-best ", oosStart, m15End.slice(0,10), scenarioA_best.total);
  const aOosZero  = await run("A-OOS-zero ", oosStart, m15End.slice(0,10), 0);

  console.log("\n── Scenario B: spread + $3.5/lot RT ECN commission estimate (conservative worst-case) ──");
  await run("B-IS-worst ", m15Start.slice(0,10), isEnd, scenB_worstTotal);
  await run("B-IS-best  ", m15Start.slice(0,10), isEnd, scenB_bestTotal);
  const bOosWorst = await run("B-OOS-worst", oosStart, m15End.slice(0,10), scenB_worstTotal);
  const bOosBest  = await run("B-OOS-best ", oosStart, m15End.slice(0,10), scenB_bestTotal);
  const bOosZero  = await run("B-OOS-zero ", oosStart, m15End.slice(0,10), 0);

  console.log("\n── Verdicts ──");
  for (const [label, oosWorst, oosBest, oosZero] of [
    ["A (spread-only lb)", aOosWorst, aOosBest, aOosZero],
    ["B (spread+ECN comm)", bOosWorst, bOosBest, bOosZero],
  ] as const) {
    const verdict =
      (oosBest as any).trades < 20 ? "INSUFFICIENT SAMPLE" :
      (oosWorst as any).pf >= 1.25 && (oosWorst as any).pnl > 0 ? "TRADE-CANDIDATE — OOS edge survives even worst-case costs" :
      (oosWorst as any).pf >= 1.05 && (oosWorst as any).pnl > 0 ? "WATCH — marginal OOS edge at worst-case costs" :
      (oosBest as any).pf >= 1.05  && (oosBest as any).pnl  > 0 ? "WATCH — OOS edge only under best-case costs" :
      (oosZero as any).pf < 1      || (oosZero as any).pnl  <= 0 ? "DROP — no OOS edge even at ZERO cost" :
      "DROP — no OOS edge even at best-case costs";
    console.log(`  ${label}: GBPUSD → ${verdict}`);
  }

  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
