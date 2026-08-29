/**
 * Event-shock backtest for XAUUSD S/R trading.
 *
 * Purpose: test unscheduled headline-style moves (geopolitics, surprise
 * comments, peace-talk headlines) where a normal economic calendar may not
 * contain a scheduled event. The script mines rapid price-displacement windows
 * from M15 candles, then compares:
 *   1. no shock filter
 *   2. blanket no-trade after shocks
 *   3. staged post-news override: hard block first reaction, then allow only
 *      confirmed breakout/reversal/displacement setups at reduced risk
 *
 * Run:
 *   npx tsx server/scripts/run-gold-news-shock-backtest.ts
 */
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { storage } from "../storage";
import { getLockedParams } from "../locked-params";
import { evaluateNewsEntryPolicy } from "../news-guard";
import { runSRBacktest, type SRResearchEntryContext } from "../sr-backtest";
import { calcATR } from "../regime-engine";
import { isXauMarketClosed } from "../filters";
import type { Candle, Trade, UploadedData } from "../../shared/schema";
import type { EconomicEvent } from "../data-fetcher";

type ShockEvent = {
  timestamp: string;
  detectedAt: string;
  direction: "bullish" | "bearish";
  movePoints: number;
  moveAtr: number;
  lookbackBars: number;
};

type Scenario = {
  label: string;
  result: any;
  blocked: Record<string, number>;
};

const START_DATE = process.env.START_DATE ?? "2026-01-01";
const END_DATE = process.env.END_DATE ?? new Date().toISOString().slice(0, 10);
const LOOKBACK_BARS = Number(process.env.SHOCK_LOOKBACK_BARS ?? 6);
const MIN_MOVE_POINTS = Number(process.env.SHOCK_MIN_POINTS ?? 30);
const MIN_MOVE_ATR = Number(process.env.SHOCK_MIN_ATR ?? 2);
const MERGE_MINUTES = Number(process.env.SHOCK_MERGE_MINUTES ?? 180);

const fmt = (n: number, decimals = 0) =>
  Number(n || 0).toLocaleString("en-GB", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

function ms(ts: string): number {
  return new Date(ts).getTime();
}

function statsOf(result: any) {
  const s = result.stats ?? {};
  return {
    trades: Number(s.totalTrades ?? 0),
    winRate: Number(s.winRate ?? 0),
    netPnl: Number(s.netPnl ?? 0),
    profitFactor: Number(s.profitFactor ?? 0),
    maxDrawdownPct: Number(s.maxDrawdownPct ?? 0),
    maxConsecLosses: Number(s.maxConsecutiveLosses ?? 0),
  };
}

function printScenario(scenario: Scenario) {
  const s = statsOf(scenario.result);
  console.log(
    `${scenario.label.padEnd(30)} trades=${String(s.trades).padStart(3)}  ` +
    `win=${fmt(s.winRate, 1).padStart(5)}%  net=$${fmt(s.netPnl).padStart(8)}  ` +
    `PF=${fmt(s.profitFactor, 2).padStart(5)}  maxDD=${fmt(s.maxDrawdownPct, 2).padStart(5)}%  ` +
    `newsBlocked=${scenario.result.diagnostics?.blockedByNews ?? 0}`,
  );
}

function detectPriceShockEvents(m15: Candle[]): ShockEvent[] {
  const atr = calcATR(m15, 14);
  const candidates: ShockEvent[] = [];

  for (let i = LOOKBACK_BARS; i < m15.length; i++) {
    const start = m15[i - LOOKBACK_BARS];
    const end = m15[i];
    if (isXauMarketClosed(start.timestamp) || isXauMarketClosed(end.timestamp)) continue;

    const move = end.close - start.close;
    const absMove = Math.abs(move);
    const atrVal = atr[i] || 0;
    if (atrVal <= 0) continue;
    const moveAtr = absMove / atrVal;
    if (absMove < MIN_MOVE_POINTS || moveAtr < MIN_MOVE_ATR) continue;

    candidates.push({
      timestamp: start.timestamp,
      detectedAt: end.timestamp,
      direction: move > 0 ? "bullish" : "bearish",
      movePoints: +absMove.toFixed(2),
      moveAtr: +moveAtr.toFixed(2),
      lookbackBars: LOOKBACK_BARS,
    });
  }

  const merged: ShockEvent[] = [];
  for (const candidate of candidates) {
    const last = merged[merged.length - 1];
    if (last && ms(candidate.timestamp) - ms(last.timestamp) <= MERGE_MINUTES * 60_000) {
      if (candidate.moveAtr > last.moveAtr) merged[merged.length - 1] = candidate;
    } else {
      merged.push(candidate);
    }
  }
  return merged;
}

function shockEventsToEconomicEvents(shocks: ShockEvent[]): EconomicEvent[] {
  return shocks.map((shock, index) => ({
    timestamp: shock.timestamp,
    country: "USD",
    impact: "high",
    event: `Price shock proxy ${index + 1}: ${shock.direction} ${shock.movePoints} pts / ${shock.moveAtr} ATR`,
  }));
}

function withinShockWindow(context: SRResearchEntryContext, shocks: ShockEvent[], beforeMin: number, afterMin: number): ShockEvent | null {
  const t = ms(context.timestamp);
  for (const shock of shocks) {
    const eventTs = ms(shock.timestamp);
    if (t >= eventTs - beforeMin * 60_000 && t <= eventTs + afterMin * 60_000) return shock;
  }
  return null;
}

function runScenario(
  label: string,
  config: Record<string, any>,
  data: UploadedData,
  shocks: ShockEvent[],
  entryBlocker: (context: SRResearchEntryContext) => string | null,
): Promise<Scenario> {
  const blocked: Record<string, number> = {};
  return runSRBacktest(config as any, data, {
    entryBlocker,
    onEntryBlocked: (_context, reason) => {
      blocked[reason] = (blocked[reason] ?? 0) + 1;
    },
  }).then(result => ({ label, result, blocked }));
}

function shockTradeCount(trades: Trade[], shocks: ShockEvent[], afterMin: number): number {
  return trades.filter(trade => {
    const t = ms(trade.entryTime);
    return shocks.some(shock => {
      const eventTs = ms(shock.timestamp);
      return t >= eventTs && t <= eventTs + afterMin * 60_000;
    });
  }).length;
}

async function main() {
  const [live, m1All, m15All, h1All, h4All, dailyAll] = await Promise.all([
    getLockedParams(),
    storage.getCandles("1min"),
    storage.getCandles("15min"),
    storage.getCandles("1h"),
    storage.getCandles("4h"),
    storage.getCandles("1day"),
  ]);

  const startMs = ms(`${START_DATE}T00:00:00.000Z`);
  const endMs = ms(`${END_DATE}T23:59:59.999Z`);
  const inWindow = (c: Candle) => ms(c.timestamp) >= startMs && ms(c.timestamp) <= endMs;
  const m15 = m15All.filter(inWindow);
  const m1 = m1All.filter(inWindow);
  const h1 = h1All.filter(c => ms(c.timestamp) >= startMs - 120 * 24 * 60 * 60_000 && ms(c.timestamp) <= endMs);
  const h4 = h4All.filter(c => ms(c.timestamp) >= startMs - 120 * 24 * 60 * 60_000 && ms(c.timestamp) <= endMs);
  const daily = dailyAll.filter(c => ms(c.timestamp) <= endMs);
  if (m15.length < 100 || daily.length < 150) {
    throw new Error(`Insufficient XAUUSD history for study: M15=${m15.length}, Daily=${daily.length}.`);
  }

  const shocks = detectPriceShockEvents(m15);
  const events = shockEventsToEconomicEvents(shocks);
  const baseConfig: Record<string, any> = {
    ...live,
    strategyMode: "sr_bounce",
    startDate: START_DATE,
    endDate: END_DATE,
    startingBalance: live.startingBalance ?? 100000,
    executionTimeframe: "15min",
    maxDailyLossUSD: live.srMaxDailyLossUSD ?? live.maxDailyLossUSD ?? 2000,
    spreadPoints: live.spreadPoints ?? 0.3,
    slippagePoints: live.slippagePoints ?? 0.1,
    costPerUnitRT: live.costPerUnitRT ?? 0,
    auctionConfirmEnabled: true,
  };
  const data: UploadedData = { m1, m15, h1, h4, daily, events: [] };

  console.log("=== XAUUSD News/Headline Shock Backtest ===");
  console.log(`Window: ${START_DATE} -> ${END_DATE}`);
  console.log(`Candles: M15=${m15.length}, H1=${h1.length}, Daily=${daily.length}`);
  console.log(`Shock detection: ${LOOKBACK_BARS} M15 bars, >=${MIN_MOVE_POINTS} pts, >=${MIN_MOVE_ATR} ATR, merge ${MERGE_MINUTES} min`);
  console.log(`Detected shocks: ${shocks.length}`);
  for (const shock of shocks.slice(0, 12)) {
    console.log(`  ${shock.timestamp} -> ${shock.detectedAt}: ${shock.direction} ${shock.movePoints} pts (${shock.moveAtr} ATR)`);
  }

  const noFilter = await runScenario(
    "No shock filter",
    baseConfig,
    data,
    shocks,
    () => null,
  );

  const blanket = await runScenario(
    "Blanket shock block",
    baseConfig,
    data,
    shocks,
    context => withinShockWindow(context, shocks, 30, 60) ? "news_price_shock_blanket" : null,
  );

  const staged = await runScenario(
    "Staged confirmed override",
    baseConfig,
    { ...data, events },
    shocks,
    context => {
      const policy = evaluateNewsEntryPolicy(events, baseConfig, {
        signalKind: context.signal.kind,
        auctionEnabled: context.auction?.enabled,
        auctionAction: context.auction?.action,
        auctionScore: context.auction?.score,
        auctionRiskMultiplier: context.auctionRiskMultiplier,
      }, new Date(context.timestamp));
      if (policy.blocked) return `news_${policy.phase}`;
      return null;
    },
  );

  console.log("\nScenario results:");
  [noFilter, blanket, staged].forEach(printScenario);

  const postNewsWindow = Number(baseConfig.newsConditionalAfterMin ?? 60);
  const report = {
    generatedAt: new Date().toISOString(),
    window: { startDate: START_DATE, endDate: END_DATE },
    dataCoverage: {
      m15First: m15[0]?.timestamp ?? null,
      m15Last: m15[m15.length - 1]?.timestamp ?? null,
      m15Count: m15.length,
      h1Count: h1.length,
      h4Count: h4.length,
      dailyCount: daily.length,
    },
    shockDetection: {
      lookbackBars: LOOKBACK_BARS,
      minMovePoints: MIN_MOVE_POINTS,
      minMoveAtr: MIN_MOVE_ATR,
      mergeMinutes: MERGE_MINUTES,
    },
    shocks,
    scenarios: [noFilter, blanket, staged].map(scenario => ({
      label: scenario.label,
      stats: statsOf(scenario.result),
      diagnostics: scenario.result.diagnostics,
      blockedReasons: scenario.blocked,
      tradesInShockWindow: shockTradeCount(scenario.result.trades ?? [], shocks, postNewsWindow),
    })),
  };

  await mkdir(path.join("research", "news-shocks"), { recursive: true });
  const stamp = new Date().toISOString().slice(0, 10);
  const outPath = path.join(
    "research",
    "news-shocks",
    `xauusd-news-shock-backtest-${stamp}-min${MIN_MOVE_POINTS}pts-${MIN_MOVE_ATR}atr.json`,
  );
  await writeFile(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(`\nWrote ${outPath}`);
}

main().catch(err => {
  console.error("[news-shock-backtest]", err?.stack ?? err);
  process.exit(1);
});
