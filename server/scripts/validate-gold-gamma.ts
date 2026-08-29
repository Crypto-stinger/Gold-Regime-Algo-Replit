/**
 * Research-only Gold gamma proxy validation.
 *
 * Run:
 *   SKIP_DB_INIT=true npx tsx server/scripts/validate-gold-gamma.ts
 *
 * The study deliberately refuses to estimate or scrape historical gamma. Add
 * only vendor-exported, time-stamped observations to
 * research/gold-gamma/observations.csv. No import here can change locked
 * parameters, submit an order, or alter a demo experiment.
 */
import fs from "node:fs";
import path from "node:path";
import { storage } from "../storage";
import { runSRBacktest, type SRResearchEntryContext } from "../sr-backtest";
import { evaluateNewsGuard } from "../news-guard";
import { fetchEconomicEvents } from "../data-fetcher";
import {
  activeGammaLevels,
  alignGammaLevels,
  classifyPreEntryRegime,
  distinctGammaSnapshotCount,
  gammaFilterDecision,
  levelsNearPrice,
  parseGammaObservationsCsv,
  summarizeStudyTrades,
  type AlignedGammaLevel,
} from "../gamma-study";

const SAMPLE_PATH = process.env.GAMMA_SAMPLE_PATH
  ? path.resolve(process.env.GAMMA_SAMPLE_PATH)
  : path.resolve("research/gold-gamma/observations.csv");

// V16 values consumed by the S/R engine. Costs retain the established XAUUSD
// baseline: $0.30 spread + $0.10 slippage per ounce, not zero-cost wishful
// thinking. Gamma never changes a price, size, stop, or target.
const V16_CONFIG: any = {
  strategyMode: "sr_bounce",
  startingBalance: 100000,
  riskPerTradePct: 0.5,
  reducedRiskPerTradePct: 0.5,
  leverage: 100,
  maxDrawdownPct: 10,
  maxDailyLossPct: 5,
  maxDailyLossUSD: 2000,
  maxTradesPerDay: 10,
  maxConsecutiveLosses: 10,
  postLossCooldownBars: 4,
  atrPeriod: 14,
  executionTimeframe: "15min",
  spreadPoints: 0.30,
  slippagePoints: 0.10,
  costPerUnitRT: 0,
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
  srTp1Points: 10,
  srTp1ClosePct: 33,
  srBeAfterTp1Points: 0,
  srRunnerIgnoreTarget: false,
  srRunnerTrailAtrMult: 0,
  newsGuardEnabled: true,
  newsBeforeMin: 30,
  newsAfterMin: 30,
  newsGuardMonFriExtraMin: 30,
};

// Predeclared before a data subscription is considered. Every condition is
// required, and a human operator still has to approve any next experiment.
const THRESHOLD = {
  minimumSnapshots: 60,
  minimumOosSnapshots: 30,
  minimumOosGammaTrades: 20,
  minimumOosAvoided: 10,
  minimumPfLift: 0.15,
  minimumPnlLiftPct: 10,
  maxAvoidedFalsePositivePct: 45,
};

const fmt = (value: number, decimals = 2) =>
  Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

function clearsPnlLift(baselinePnl: number, candidatePnl: number): boolean {
  // A "10% lift" is only meaningful for a profitable baseline. Requiring both
  // arms positive prevents -$1,000 becoming -$900 from being misreported as a
  // successful gamma edge.
  return baselinePnl > 0 && candidatePnl > 0 && candidatePnl >= baselinePnl * (1 + THRESHOLD.minimumPnlLiftPct / 100);
}

function midpointDate(dates: string[]): { inSampleEnd: string; oosStart: string } {
  const index = Math.floor(dates.length / 2);
  return { inSampleEnd: dates[Math.max(0, index - 1)], oosStart: dates[index] };
}

function newsBlocker(events: any[]) {
  return (context: SRResearchEntryContext): string | null => {
    const guard = evaluateNewsGuard(events, V16_CONFIG, new Date(context.timestamp));
    return guard.blocked ? `news_${guard.event?.event ?? "blackout"}` : null;
  };
}

function gammaBlocker(events: any[], levels: AlignedGammaLevel[]) {
  return (context: SRResearchEntryContext): string | null => {
    const news = newsBlocker(events)(context);
    if (news) return news;
    const active = activeGammaLevels(levels, context.timestamp);
    const decision = gammaFilterDecision(context.signal.side, context.candle.open, active);
    return decision.blocked ? decision.reason! : null;
  };
}

function printSummary(label: string, trades: any[]) {
  const stats = summarizeStudyTrades(trades);
  console.log(
    `${label.padEnd(31)} n=${String(stats.sampleSize).padStart(3)}  ` +
    `P&L=$${fmt(stats.pnl, 0).padStart(8)}  PF=${fmt(stats.profitFactor).padStart(5)}  ` +
    `maxDD=$${fmt(stats.maxDrawdown, 0).padStart(7)}  win=${fmt(stats.winRate, 1)}%`,
  );
  return stats;
}

async function runWindow(label: string, startDate: string, endDate: string, data: any, events: any[], levels: AlignedGammaLevel[]) {
  const baseline = await runSRBacktest(
    { ...V16_CONFIG, startDate, endDate },
    data,
    { entryBlocker: newsBlocker(events) },
  );
  const gammaBlocked: { timestamp: string; reason: string }[] = [];
  const filtered = levels.length > 0
    ? await runSRBacktest(
      { ...V16_CONFIG, startDate, endDate },
      data,
      {
        entryBlocker: gammaBlocker(events, levels),
        onEntryBlocked: (context, reason) => {
          if (reason.startsWith("gamma_")) gammaBlocked.push({ timestamp: context.timestamp, reason });
        },
      },
    )
    : null;
  console.log(`\n${label}: ${startDate} → ${endDate}`);
  const baselineStats = printSummary("V16 baseline + news guard", baseline.trades);
  const filteredStats = filtered ? printSummary("V16 + gamma context filter", filtered.trades) : null;

  const nearGamma = baseline.trades.filter(trade =>
    levelsNearPrice(activeGammaLevels(levels, trade.entryTime), trade.entryPrice).length > 0,
  );
  const reactionStats = printSummary("Reaction-zone baseline trades", nearGamma);
  const reactionFalsePositivePct = nearGamma.length > 0
    ? +(nearGamma.filter(trade => trade.pnl <= 0).length / nearGamma.length * 100).toFixed(1)
    : null;
  const trend = nearGamma.filter(trade => classifyPreEntryRegime(data.m15, trade.entryTime) === "trend");
  const range = nearGamma.filter(trade => classifyPreEntryRegime(data.m15, trade.entryTime) === "range");
  printSummary("  └ trend regime reaction", trend);
  printSummary("  └ range regime reaction", range);

  // These are the baseline outcomes for entries the predeclared gamma rule
  // would have avoided. The filtered re-run above is the authoritative
  // path-dependent portfolio result; this row makes false positives visible.
  const avoided = baseline.trades.filter(trade => {
    const active = activeGammaLevels(levels, trade.entryTime);
    return gammaFilterDecision(trade.side, trade.entryPrice, active).blocked;
  });
  const avoidedStats = printSummary("Avoided baseline entries", avoided);
  const avoidedFalsePositivePct = avoided.length > 0
    ? +(avoided.filter(trade => trade.pnl > 0).length / avoided.length * 100).toFixed(1)
    : null;
  console.log(
    `  reaction false-positive rate (near-level losses): ${reactionFalsePositivePct ?? "N/A"}${reactionFalsePositivePct === null ? "" : "%"} | ` +
    `avoided-entry false-positive rate (avoided baseline winners): ${avoidedFalsePositivePct ?? "N/A"}${avoidedFalsePositivePct === null ? "" : "%"} | ` +
    `filter signals observed: ${gammaBlocked.length}`,
  );
  return { baselineStats, filteredStats, reactionStats, avoidedStats, avoidedFalsePositivePct, gammaBlocked };
}

async function main() {
  const [m15, h1, h4, daily] = await Promise.all([
    storage.getCandles("15min"),
    storage.getCandles("1h"),
    storage.getCandles("4h"),
    storage.getCandles("1day"),
  ]);
  if (m15.length < 500 || h1.length < 100 || h4.length < 30 || daily.length < 120) {
    throw new Error(`Insufficient XAUUSD history: M15=${m15.length}, H1=${h1.length}, H4=${h4.length}, daily=${daily.length}`);
  }
  const raw = fs.existsSync(SAMPLE_PATH) ? fs.readFileSync(SAMPLE_PATH, "utf8") : "";
  const parsed = parseGammaObservationsCsv(raw);
  const levels = alignGammaLevels(parsed.observations);
  const dates = [...new Set(m15.map(candle => candle.timestamp.slice(0, 10)))];
  const { inSampleEnd, oosStart } = midpointDate(dates);
  const startDate = dates[0];
  const endDate = dates[dates.length - 1];
  const totalSnapshots = distinctGammaSnapshotCount(levels);
  const oosSnapshots = distinctGammaSnapshotCount(levels.filter(level =>
    level.availableAt.slice(0, 10) >= oosStart && level.availableAt.slice(0, 10) <= endDate,
  ));
  const events = await fetchEconomicEvents();
  const data = { m1: [], m15, h1, h4, daily, events };

  console.log("=== GOLD GAMMA PROXY STUDY — RESEARCH ONLY ===");
  console.log(`XAUUSD M15: ${startDate} → ${endDate} (${m15.length} bars); V16 costs: spread=$0.30 + slippage=$0.10/oz.`);
  console.log(
    `Gamma file: ${SAMPLE_PATH}; valid levels=${levels.length}; distinct snapshots=${totalSnapshots} ` +
    `(OOS=${oosSnapshots}); rejected rows/snapshots=${parsed.errors.length}; historical news events=${events.length}.`,
  );
  for (const error of parsed.errors) console.warn(`  rejected: ${error}`);
  console.log(
    "Gamma mapping: individual dated GC contract + recorded expiry/strike → XAU = xau_reference + (GC level − GC reference); " +
    "snapshot activates at available_at only, expires after 36h.",
  );

  const inSample = await runWindow("IN-SAMPLE (descriptive only)", startDate, inSampleEnd, data, events, levels);
  const oos = await runWindow("OUT-OF-SAMPLE (decision window)", oosStart, endDate, data, events, levels);
  const qualifies =
    totalSnapshots >= THRESHOLD.minimumSnapshots &&
    oosSnapshots >= THRESHOLD.minimumOosSnapshots &&
    oos.filteredStats !== null &&
    oos.reactionStats.sampleSize >= THRESHOLD.minimumOosGammaTrades &&
    oos.avoidedStats.sampleSize >= THRESHOLD.minimumOosAvoided &&
    oos.filteredStats.profitFactor >= oos.baselineStats.profitFactor + THRESHOLD.minimumPfLift &&
    clearsPnlLift(oos.baselineStats.pnl, oos.filteredStats.pnl) &&
    oos.filteredStats.maxDrawdown <= oos.baselineStats.maxDrawdown &&
    oos.avoidedFalsePositivePct !== null &&
    oos.avoidedFalsePositivePct <= THRESHOLD.maxAvoidedFalsePositivePct;

  console.log("\n=== PREDECLARED DECISION GATE ===");
  console.log(
    `Need ≥${THRESHOLD.minimumSnapshots} distinct snapshots (≥${THRESHOLD.minimumOosSnapshots} OOS), ` +
    `≥${THRESHOLD.minimumOosGammaTrades} OOS reaction-zone trades, ` +
    `≥${THRESHOLD.minimumOosAvoided} avoided entries, PF lift ≥${THRESHOLD.minimumPfLift}, P&L lift ≥${THRESHOLD.minimumPnlLiftPct}%, ` +
    `no larger max DD, and avoided-entry false positives ≤${THRESHOLD.maxAvoidedFalsePositivePct}%.`,
  );
  console.log(
    qualifies
      ? "RESULT: THRESHOLD CLEARED — still RESEARCH ONLY. An operator must separately approve any next controlled experiment."
      : "RESULT: INSUFFICIENT / NOT CLEARED — no subscription recommendation and gamma must not influence V16 or demo execution.",
  );
  console.log(`In-sample gamma observations are descriptive only (${inSample.reactionStats.sampleSize} near-level trades); only OOS could qualify.`);
}

main().catch(error => {
  console.error("[validate-gold-gamma]", error?.stack ?? error);
  process.exit(1);
});