// Read-only A/B test for the live Gold V16 S/R daily-entry cap.
//
// This deliberately changes ONE setting only: maxTradesPerDay (10 → 3).
// It loads the persisted live configuration, keeps all other live parameters
// intact, and compares earlier data, later out-of-sample data, and the full
// available window. It never writes locked parameters.
//
// Run:
//   npx tsx server/scripts/run-gold-daily-cap-backtest.ts
import { storage } from "../storage";
import { runSRBacktest } from "../sr-backtest";

type Window = { label: string; startDate: string; endDate: string };

const fmt = (n: number, decimals = 0) =>
  Number(n || 0).toLocaleString("en-GB", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

function statsOf(result: any) {
  const s = result.stats ?? {};
  return {
    trades: Number(s.totalTrades ?? 0),
    winRate: Number(s.winRate ?? 0),
    netPnl: Number(s.netPnl ?? s.totalPnl ?? 0),
    profitFactor: Number(s.profitFactor ?? 0),
    maxDrawdownPct: Number(s.maxDrawdownPct ?? 0),
  };
}

function report(label: string, result: any) {
  const s = statsOf(result);
  console.log(
    `${label.padEnd(22)} ` +
    `trades=${String(s.trades).padStart(3)}  ` +
    `win=${fmt(s.winRate, 1).padStart(5)}%  ` +
    `net=$${fmt(s.netPnl).padStart(8)}  ` +
    `PF=${fmt(s.profitFactor, 2).padStart(4)}  ` +
    `maxDD=${fmt(s.maxDrawdownPct, 2).padStart(5)}%`
  );
  return s;
}

function configFor(live: Record<string, any>, window: Window, dailyCap: number): any {
  return {
    ...live,
    strategyMode: "sr_bounce",
    startDate: window.startDate,
    endDate: window.endDate,
    startingBalance: live.startingBalance ?? 100000,
    executionTimeframe: "15min",
    maxTradesPerDay: dailyCap,
    // The live S/R config uses this more specific name; the backtest accepts
    // the generic one. Preserve the live value rather than silently defaulting.
    maxDailyLossUSD: live.srMaxDailyLossUSD ?? live.maxDailyLossUSD ?? 2000,
    spreadPoints: live.spreadPoints ?? 0.3,
    slippagePoints: live.slippagePoints ?? 0.1,
    costPerUnitRT: live.costPerUnitRT ?? 0,
  };
}

async function runWindow(window: Window, live: Record<string, any>, data: any) {
  console.log(`\n=== ${window.label}: ${window.startDate} → ${window.endDate} ===`);
  const [cap10, cap3] = await Promise.all([
    runSRBacktest(configFor(live, window, 10), data),
    runSRBacktest(configFor(live, window, 3), data),
  ]);
  const baseline = report("Live cap: 10", cap10);
  const candidate = report("Candidate cap: 3", cap3);
  return { baseline, candidate };
}

function outOfSampleDecision(baseline: ReturnType<typeof statsOf>, candidate: ReturnType<typeof statsOf>) {
  // An execution change is allowed only when it improves return quality AND
  // does not worsen drawdown in untouched later data. A lower trade count by
  // itself is not evidence of an edge.
  const improvesNet = candidate.netPnl > baseline.netPnl;
  const improvesProfitFactor = candidate.profitFactor > baseline.profitFactor;
  const noWorseDrawdown = candidate.maxDrawdownPct <= baseline.maxDrawdownPct;
  return {
    pass: improvesNet && improvesProfitFactor && noWorseDrawdown,
    improvesNet,
    improvesProfitFactor,
    noWorseDrawdown,
  };
}

async function main() {
  const [live, m1, m15, allH1, allDaily] = await Promise.all([
    storage.getLockedParams(),
    storage.getCandles("1min"),
    storage.getCandles("15min"),
    storage.getCandles("1h"),
    storage.getCandles("1day"),
  ]);
  if (!live || live.strategyMode !== "sr_bounce") {
    throw new Error("The persisted live strategy is not V16 S/R. Refusing to compare against an assumed configuration.");
  }
  if (m15.length < 100 || allDaily.length < 150) {
    throw new Error(`Insufficient Gold history: M15=${m15.length}, daily=${allDaily.length}.`);
  }

  const dates = [...new Set(m15.map(c => c.timestamp.slice(0, 10)))];
  const warmupStartMs = new Date(dates[0] + "T00:00:00Z").getTime() - 500 * 24 * 60 * 60 * 1000;
  const h1 = allH1.filter(c => new Date(c.timestamp).getTime() >= warmupStartMs);
  const daily = allDaily.filter(c => new Date(c.timestamp).getTime() >= warmupStartMs);
  const splitIndex = Math.floor(dates.length * 0.7);
  const inSample: Window = {
    label: "Earlier window (research)",
    startDate: dates[0],
    endDate: dates[Math.max(0, splitIndex - 1)],
  };
  const outOfSample: Window = {
    label: "Later window (out-of-sample)",
    startDate: dates[splitIndex],
    endDate: dates[dates.length - 1],
  };
  const full: Window = {
    label: "Full available window (descriptive)",
    startDate: dates[0],
    endDate: dates[dates.length - 1],
  };
  const data = { m1, m15, h1, daily, events: [] };

  console.log(
    "V16 daily-cap A/B test. Same live configuration, same candles, same costs; only maxTradesPerDay changes from 10 to 3."
  );
  console.log(`Loaded M15=${m15.length}, H1=${h1.length}, Daily=${daily.length}.`);
  await runWindow(inSample, live, data);
  const oos = await runWindow(outOfSample, live, data);
  await runWindow(full, live, data);

  const decision = outOfSampleDecision(oos.baseline, oos.candidate);
  console.log(
    `\nOOS decision: ${decision.pass ? "PASS — cap 3 may be proposed as a conservative live change." : "FAIL — retain the live cap of 10."}`
  );
  console.log(
    `Required: net=${decision.improvesNet ? "better" : "not better"}, ` +
    `PF=${decision.improvesProfitFactor ? "better" : "not better"}, ` +
    `drawdown=${decision.noWorseDrawdown ? "not worse" : "worse"}.`
  );
}

main().catch(err => {
  console.error("[gold-daily-cap-backtest]", err?.stack ?? err);
  process.exit(1);
});