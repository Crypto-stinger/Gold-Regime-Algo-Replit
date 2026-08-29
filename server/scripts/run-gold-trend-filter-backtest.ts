// Read-only Gold research comparison.
//
// Compares the current V16 S/R engine to a conservative trend-continuation
// candidate. The candidate uses only data the app already has:
//   1) Daily 50/200 moving-average alignment for direction,
//   2) ATR-based stop sizing / volatility control,
//   3) Breakout acceptance after a prior H4 range.
//
// It deliberately does NOT claim futures footprint, centralized volume, or
// options gamma exposure. It never updates locked parameters or live trading.
//
// Run:
//   npx tsx server/scripts/run-gold-trend-filter-backtest.ts
import { storage } from "../storage";
import { runBacktest } from "../backtest";
import { runSRBacktest } from "../sr-backtest";

type Window = { label: string; startDate: string; endDate: string };

const fmt = (n: number, decimals = 0) =>
  Number(n || 0).toLocaleString("en-GB", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

function report(label: string, result: any) {
  const s = result.stats ?? {};
  const net = Number(s.netPnl ?? s.totalPnl ?? 0);
  const ddPct = Number(s.maxDrawdownPct ?? 0);
  console.log(
    `${label.padEnd(30)} ` +
    `trades=${String(s.totalTrades ?? 0).padStart(3)}  ` +
    `win=${fmt(s.winRate, 1).padStart(5)}%  ` +
    `net=$${fmt(net).padStart(8)}  ` +
    `PF=${fmt(s.profitFactor, 2).padStart(4)}  ` +
    `maxDD=${fmt(ddPct, 2).padStart(5)}%`
  );
}

function currentSrConfig(window: Window): any {
  return {
    strategyMode: "sr_bounce",
    startDate: window.startDate,
    endDate: window.endDate,
    startingBalance: 100000,
    riskPerTradePct: 0.25,
    leverage: 100,
    maxDrawdownPct: 10,
    maxDailyLossPct: 5,
    maxDailyLossUSD: 750,
    maxTradesPerDay: 10,
    maxConsecutiveLosses: 2,
    postLossCooldownBars: 8,
    reduceSizeAfterLoss: true,
    reducedRiskPerTradePct: 0.15,
    atrPeriod: 5,
    atrStopPeriod: 14,
    atrStopMultiplier: 2.3,
    spreadPoints: 0.3,
    slippagePoints: 0.1,
    commissionPerLot: 0,
    costPerUnitRT: 0,
    executionTimeframe: "15min",
    srTargetPoints: 5,
    srAdaptiveTarget: true,
    srMinTouches: 1,
    srZonePoints: 3,
    srStopBufferPoints: 3,
    srBreakoutBufferPoints: 2,
    srLevelLookbackDays: 120,
    srLevelTolerancePoints: 6,
    srLevelCooldownBars: 10,
    srTp1Points: 10,
    srTp1ClosePct: 33,
    srRunnerIgnoreTarget: true,
    srRunnerTrailAtrMult: 2.5,
    srOvernightBlackoutEnabled: false,
  };
}

function trendCandidateConfig(window: Window): any {
  return {
    strategyMode: "regime",
    startDate: window.startDate,
    endDate: window.endDate,
    startingBalance: 100000,
    riskPerTradePct: 0.25,
    leverage: 100,
    maxDrawdownPct: 10,
    maxDailyLossPct: 5,
    maxDailyLossUSD: 750,
    maxTradesPerDay: 3,
    maxConsecutiveLosses: 2,
    postLossCooldownBars: 8,
    reduceSizeAfterLoss: true,
    reducedRiskPerTradePct: 0.15,
    atrRiskScaleEnabled: true,
    atrRiskScaleThreshold: 1.25,
    atrRiskScaleFactor: 0.6,
    secondTradeRiskFactor: 1,
    atrPeriod: 14,
    atrStopPeriod: 14,
    atrStopMultiplier: 2.3,
    rewardRatio: 1.75,
    spreadPoints: 0.3,
    slippagePoints: 0.1,
    commissionPerLot: 0,
    executionTimeframe: "15min",
    sessionMode: "London+NewYork",
    sessionORBEnabled: true,
    gapFilterEnabled: true,
    gapThresholdAtr: 0.5,
    gapCooldownBars: 2,
    compressionThreshold: 0.06,
    expansionThreshold: 1.01,
    rangeWidthBars: 5,
    midpointBandPct: 0.01,
    retestBuffer: 0.5,
    minRangeATR: 1,
    maxTrendATRRatio: 8,
    ema200FilterEnabled: true,
    volumeProfileEnabled: false,
    gvzEnabled: false,
    cotEnabled: false,
    sgeEnabled: false,
    hmmEnabled: false,
    mrsGarchEnabled: false,
    newsGuardEnabled: true,
  };
}

async function runWindow(window: Window, data: any) {
  console.log(`\n=== ${window.label}: ${window.startDate} → ${window.endDate} ===`);
  const [sr, trend] = await Promise.all([
    runSRBacktest(currentSrConfig(window), data),
    runBacktest(trendCandidateConfig(window), data),
  ]);
  report("Current V16 S/R baseline", sr);
  report("Trend-continuation candidate", trend);
  return { sr, trend };
}

async function main() {
  const [m1, m15, allH1, allH4, allDaily] = await Promise.all([
    storage.getCandles("1min"),
    storage.getCandles("15min"),
    storage.getCandles("1h"),
    storage.getCandles("4h"),
    storage.getCandles("1day"),
  ]);

  if (m15.length < 100 || allH1.length < 100 || allH4.length < 30 || allDaily.length < 220) {
    throw new Error(
      `Insufficient Gold history for a fair comparison: M15=${m15.length}, H1=${allH1.length}, H4=${allH4.length}, daily=${allDaily.length}.`
    );
  }

  const dates = [...new Set(m15.map(c => c.timestamp.slice(0, 10)))];
  // The database contains a much longer H1 history than the M15 execution
  // window. Keep a bounded warm-up period so this research script completes
  // promptly while retaining enough history for daily EMA/ATR features and
  // the S/R level lookback.
  const warmupStartMs = new Date(dates[0] + "T00:00:00Z").getTime() - 500 * 24 * 60 * 60 * 1000;
  const h1 = allH1.filter(c => new Date(c.timestamp).getTime() >= warmupStartMs);
  const h4 = allH4.filter(c => new Date(c.timestamp).getTime() >= warmupStartMs);
  const daily = allDaily.filter(c => new Date(c.timestamp).getTime() >= warmupStartMs);
  const full: Window = {
    label: "Full available window (descriptive only)",
    startDate: dates[0],
    endDate: dates[dates.length - 1],
  };
  const splitIndex = Math.floor(dates.length * 0.7);
  const inSample: Window = {
    label: "Earlier window (research)",
    startDate: dates[0],
    endDate: dates[Math.max(0, splitIndex - 1)],
  };
  const outOfSample: Window = {
    label: "Later window (out-of-sample check)",
    startDate: dates[splitIndex],
    endDate: dates[dates.length - 1],
  };
  const data = { m1, m15, h1, h4, daily, events: [] };

  console.log(
    "Gold trend-continuation research only. Both variants use the same $100k start, 0.25% initial risk, " +
    "0.30-point spread and 0.10-point slippage. The candidate adds a 3-trade daily cap and 50/200-MA direction filter."
  );
  console.log(`Loaded M15=${m15.length}, H1=${h1.length} (from ${allH1.length}), H4=${h4.length} (from ${allH4.length}), Daily=${daily.length} (from ${allDaily.length}).`);
  await runWindow(inSample, data);
  await runWindow(outOfSample, data);
  await runWindow(full, data);
}

main().catch(err => {
  console.error("[gold-trend-filter-backtest]", err?.stack ?? err);
  process.exit(1);
});