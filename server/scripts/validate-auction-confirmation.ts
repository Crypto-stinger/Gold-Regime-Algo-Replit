/**
 * Research-only validation for V16 Auction Confirmation.
 *
 * Run:
 *   SKIP_DB_INIT=true pnpm exec tsx server/scripts/validate-auction-confirmation.ts
 *
 * This compares frozen V16 S/R against the same engine with the soft
 * auction-confirmation scorer enabled. Passing this script does not authorize
 * live trading; it only supplies evidence for an operator decision.
 */
import { storage } from "../storage";
import { runSRBacktest } from "../sr-backtest";
import type { BacktestConfig, BacktestStats, Candle } from "../../shared/schema";

const V16_CONFIG: BacktestConfig = {
  strategyMode: "sr_bounce",
  startingBalance: 100000,
  lotSize: 0.01,
  atrPeriod: 14,
  atrStopMultiplier: 2,
  rewardRatio: 4,
  rsiPeriod: 14,
  rsiOverbought: 70,
  rsiOversold: 30,
  rsiRewardRatio: 0,
  maxDailyLossUSD: 2000,
  compressionThreshold: 0.022,
  expansionThreshold: 1.15,
  rangeWidthBars: 8,
  midpointBandPct: 0.1,
  retestBuffer: 12,
  minRangeATR: 1.5,
  maxTrendATRRatio: 5,
  wickRatio: 0.6,
  executionTimeframe: "15min",
  sessionMode: "London+NewYork",
  entryWindowBars: 0,
  maxTradesPerDay: 10,
  newsBeforeMin: 30,
  newsAfterMin: 30,
  newsGuardEnabled: true,
  newsGuardMonFriExtraMin: 30,
  gapFilterEnabled: true,
  gapThresholdAtr: 0.5,
  gapCooldownBars: 2,
  sessionORBEnabled: true,
  trailingStopEnabled: false,
  trailingStopTriggerR: 1,
  partialTpEnabled: false,
  partialTpTriggerR: 2,
  partialTpFraction: 0.5,
  breakEvenAfterPartial: true,
  liveTrailEnabled: false,
  liveTrailAtrMult: 1.5,
  riskPerTradePct: 0.5,
  leverage: 100,
  maxDrawdownPct: 10,
  maxDailyLossPct: 5,
  maxConsecutiveLosses: 10,
  postLossCooldownBars: 4,
  reduceSizeAfterLoss: true,
  reducedRiskPerTradePct: 0.5,
  atrRiskScaleEnabled: true,
  atrRiskScaleThreshold: 1.25,
  atrRiskScaleFactor: 0.65,
  secondTradeRiskFactor: 0.75,
  regimeAdaptiveSizing: false,
  regimeAdaptiveSizingCap: 1.25,
  regimeAdaptiveAtrLookback: 60,
  atrStopPeriod: 14,
  ema200FilterEnabled: false,
  spreadPoints: 0.3,
  slippagePoints: 0.1,
  commissionPerLot: 0,
  costPerUnitRT: 0,
  gvzEnabled: false,
  gvzRangeThreshold: 25,
  gvzTrendThreshold: 75,
  cotEnabled: false,
  cotBullishThreshold: 75,
  cotBearishThreshold: 25,
  avoidHoursEnabled: false,
  avoidHoursUTC: [21, 22, 23, 0],
  peakHoursEnabled: false,
  peakHoursUTC: [],
  volumeProfileEnabled: false,
  volumeProfilePeriod: 50,
  volumeProfileBins: 24,
  volumeProfileValueAreaPct: 70,
  vpPocProximityPct: 0.15,
  auctionConfirmEnabled: false,
  auctionConfirmBlockScore: 32,
  auctionConfirmFullRiskScore: 55,
  auctionConfirmReducedRiskFactor: 0.5,
  auctionConfirmVolumeLookback: 20,
  auctionConfirmHighVolumeRatio: 1.15,
  auctionConfirmLowVolumeRatio: 0.7,
  auctionConfirmExpansionRangeRatio: 1.1,
  sgeEnabled: false,
  sgeBullishThreshold: 10,
  sgeBearishThreshold: -5,
  hmmEnabled: false,
  hmmConfidenceThreshold: 0.85,
  mrsGarchEnabled: false,
  mrsGarchVolScaling: false,
  mrsGarchHighVolThreshold: 75,
  mrsGarchLowVolThreshold: 25,
  srTargetPoints: 10,
  srLevelLookbackDays: 90,
  srLevelTolerancePoints: 4,
  srMinTouches: 2,
  srZonePoints: 3,
  srStopBufferPoints: 3,
  srBreakoutBufferPoints: 2,
  srDailyProfitTargetUSD: 500,
  srLevelCooldownBars: 16,
  srAdaptiveTarget: true,
  srBreakEvenTriggerPoints: 0,
  srTp1Points: 10,
  srTp1ClosePct: 33,
  srBeAfterTp1Points: 0,
  srRunnerTrailAtrMult: 0,
  srRunnerIgnoreTarget: false,
  srLossLockoutBars: 0,
  srOvernightBlackoutEnabled: false,
  srOvernightBlackoutStartHourUTC: 21,
  srOvernightBlackoutEndHourUTC: 2,
};

const GATE = {
  maxTradeCountDropPct: 40,
  minCandidateTrades: 20,
  minPfLift: 0.1,
  minPnlLiftPct: 5,
};

function fmt(value: number, decimals = 2): string {
  return Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function printStats(label: string, stats: BacktestStats) {
  console.log(
    `${label.padEnd(28)} trades=${String(stats.totalTrades).padStart(3)} ` +
    `P&L=$${fmt(stats.netPnl, 0).padStart(8)} PF=${fmt(stats.profitFactor).padStart(5)} ` +
    `DD=${fmt(stats.maxDrawdownPct, 2).padStart(5)}% WR=${fmt(stats.winRate, 1)}%`,
  );
}

function midpointDate(candles: Candle[]): { startDate: string; inSampleEnd: string; oosStart: string; endDate: string } {
  const dates = [...new Set(candles.map(candle => candle.timestamp.slice(0, 10)))];
  if (dates.length < 20) throw new Error(`Insufficient M15 date coverage: ${dates.length} days`);
  const split = Math.floor(dates.length / 2);
  return {
    startDate: dates[0],
    inSampleEnd: dates[Math.max(0, split - 1)],
    oosStart: dates[split],
    endDate: dates[dates.length - 1],
  };
}

async function runWindow(label: string, startDate: string, endDate: string, data: any) {
  const baseline = await runSRBacktest({ ...V16_CONFIG, startDate, endDate }, data);
  const candidate = await runSRBacktest({
    ...V16_CONFIG,
    startDate,
    endDate,
    auctionConfirmEnabled: true,
  }, data);

  console.log(`\n${label}: ${startDate} -> ${endDate}`);
  printStats("V16 baseline", baseline.stats);
  printStats("V16 + auction confirm", candidate.stats);
  console.log(
    `Auction diagnostics: blocked=${candidate.diagnostics.blockedByAuctionConfirmation ?? 0}, ` +
    `reduced=${candidate.diagnostics.auctionReducedRiskCount ?? 0}, ` +
    `full=${candidate.diagnostics.auctionFullRiskCount ?? 0}, ` +
    `avgScore=${candidate.diagnostics.auctionAverageScore ?? "N/A"}`,
  );
  return { baseline, candidate };
}

async function main() {
  const [m15, h1, h4, daily] = await Promise.all([
    storage.getCandles("15min"),
    storage.getCandles("1h"),
    storage.getCandles("4h"),
    storage.getCandles("1day"),
  ]);
  if (m15.length < 500 || daily.length < 120) {
    throw new Error(`Insufficient XAUUSD history: M15=${m15.length}, H1=${h1.length}, H4=${h4.length}, daily=${daily.length}`);
  }
  const dates = midpointDate(m15);
  const data = { m1: [], m15, h1, h4, daily, events: [] };

  console.log("=== V16 AUCTION CONFIRMATION STUDY — RESEARCH ONLY ===");
  console.log("Candidate behavior: full risk above score 55, half risk from 32-54, block below 32.");
  const inSample = await runWindow("IN-SAMPLE (descriptive)", dates.startDate, dates.inSampleEnd, data);
  const oos = await runWindow("OUT-OF-SAMPLE (decision)", dates.oosStart, dates.endDate, data);

  const baselineStats = oos.baseline.stats;
  const candidateStats = oos.candidate.stats;
  const tradeDropPct = baselineStats.totalTrades > 0
    ? (1 - candidateStats.totalTrades / baselineStats.totalTrades) * 100
    : 100;
  const pnlLiftOk = baselineStats.netPnl > 0 &&
    candidateStats.netPnl >= baselineStats.netPnl * (1 + GATE.minPnlLiftPct / 100);
  const qualifies =
    candidateStats.totalTrades >= GATE.minCandidateTrades &&
    tradeDropPct <= GATE.maxTradeCountDropPct &&
    candidateStats.profitFactor >= baselineStats.profitFactor + GATE.minPfLift &&
    pnlLiftOk &&
    candidateStats.maxDrawdownPct <= baselineStats.maxDrawdownPct;

  console.log("\n=== PREDECLARED DECISION GATE ===");
  console.log(
    `Need candidate trades >=${GATE.minCandidateTrades}, trade-count drop <=${GATE.maxTradeCountDropPct}%, ` +
    `PF lift >=${GATE.minPfLift}, P&L lift >=${GATE.minPnlLiftPct}%, and no larger max drawdown.`,
  );
  console.log(
    `Observed OOS: tradeDrop=${fmt(tradeDropPct, 1)}%, ` +
    `pfLift=${fmt(candidateStats.profitFactor - baselineStats.profitFactor, 2)}, ` +
    `pnlLift=${baselineStats.netPnl > 0 ? fmt((candidateStats.netPnl / baselineStats.netPnl - 1) * 100, 1) + "%" : "N/A"}.`,
  );
  console.log(
    qualifies
      ? "RESULT: THRESHOLD CLEARED — still requires operator approval before live enablement."
      : "RESULT: NOT CLEARED / INSUFFICIENT — leave auctionConfirmEnabled=false for live trading.",
  );
  console.log(`In-sample is descriptive only: baseline ${inSample.baseline.stats.totalTrades} trades vs candidate ${inSample.candidate.stats.totalTrades}.`);
}

main().catch(error => {
  console.error("[validate-auction-confirmation]", error?.stack ?? error);
  process.exit(1);
});
