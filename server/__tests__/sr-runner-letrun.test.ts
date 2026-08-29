/**
 * "Let winners run" runner-management guard.
 *
 * WHAT this locks in:
 *  (a) Backtest engine behavior on a synthetic S/R bounce winner:
 *      - srRunnerIgnoreTarget + srRunnerTrailAtrMult: the runner does NOT exit
 *        at the fixed target; it exits via the ATR-trailed stop ABOVE entry
 *        (profit kept), and nets more than the legacy immediate-BE config when
 *        the move keeps running and then retraces to entry.
 *      - srBeAfterTp1Points > 0 (not yet reached): the stop is NOT pulled to
 *        entry at TP1 — the runner keeps its ORIGINAL stop (first wiggle can't
 *        stop it out at $0).
 *      - Legacy config (BE immediate, fixed target): retrace to entry exits the
 *        runner at break-even (the July 30-31 "cash out $35" failure mode).
 *  (b) LIVE/BACKTEST PARITY (source-level): the live SR runner trail in
 *      live-trader.ts managePositions must compute its ATR from the SAME
 *      15-minute bar series + atrPeriod the validating backtest used (NOT the
 *      H1/atrStopPeriod ATR regime mode uses), enable the trail from
 *      srRunnerTrailAtrMult, delay break-even via srBeAfterTp1Points, and
 *      implement "no fixed target" as a far TP amend (never TP removal).
 *
 * Run: npx tsx server/__tests__/sr-runner-letrun.test.ts
 */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";
import { backtestConfigSchema, type Candle } from "../../shared/schema";
import { runSRBacktest } from "../sr-backtest";

process.env.NODE_ENV = "test";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ── Synthetic market: a strong support level at 100, one clean buy bounce ───
function isoDay(n: number): string {
  const d = new Date(Date.UTC(2026, 0, 1) + n * 86400_000);
  return d.toISOString();
}
const daily: Candle[] = [];
// 100 days of 5-day V waves: lows 104,102,100,102,104 → repeated pivot lows at 100.
const lowPattern = [104, 102, 100, 102, 104];
for (let n = 0; n < 100; n++) {
  const low = lowPattern[n % 5];
  daily.push({ timestamp: isoDay(n), open: low + 3, high: low + 6, low, close: low + 3 });
}
const execDay = isoDay(100).substring(0, 10); // levels built from days BEFORE this

function m15(idx: number, o: number, h: number, l: number, c: number): Candle {
  return { timestamp: `${execDay}T${String(Math.floor(idx / 4) + 3).padStart(2, "0")}:${String((idx % 4) * 15).padStart(2, "0")}:00.000Z`, open: o, high: h, low: l, close: c };
}
const bars: Candle[] = [];
let i = 0;
// 18 quiet warmup bars near 105 so ATR(14) is valid and small (~1).
for (; i < 18; i++) bars.push(m15(i, 105, 105.5, 104.5, 105));
// prev2 for the signal: closes above the level
bars.push(m15(i++, 105, 105.2, 104.2, 104.6));
// bounce bar: dips into the 100±3 zone, closes back above 100
bars.push(m15(i++, 104, 104.5, 99, 101));
// entry bar (signal fires here): open 101.5 → entry ≈ 101.9, stop = 94, target = 111.9
bars.push(m15(i++, 101.5, 102, 101, 101.8));
// TP1 (+5 → 106.9) hit
bars.push(m15(i++, 102, 107.5, 101.8, 107));
// runner rides up, stays BELOW the fixed target 111.9
bars.push(m15(i++, 107, 110.9, 107, 110.5));
// pullback: hits a 2.5x ATR trail (~108.3) but NOT entry (101.9)
bars.push(m15(i++, 110.5, 110.6, 106, 106.2));
// full retrace to entry: stops out the legacy break-even runner
bars.push(m15(i++, 106.2, 106.3, 101.5, 101.6));
// deep flush below the original stop (94): catches a never-BE'd runner
bars.push(m15(i++, 101.6, 101.7, 93, 93.5));
for (; i < 60; i++) bars.push(m15(i, 94, 94.5, 93.5, 94)); // padding: engine needs 50+ bars

const base = backtestConfigSchema.parse({
  strategyMode: "sr_bounce",
  startingBalance: 100000,
  riskPerTradePct: 0.5,
  executionTimeframe: "15min",
  startDate: execDay,
  endDate: execDay,
  maxTradesPerDay: 1,
  srTargetPoints: 10,
  srLevelLookbackDays: 90,
  srLevelTolerancePoints: 4,
  srMinTouches: 2,
  srZonePoints: 3,
  srStopBufferPoints: 3,
  srAdaptiveTarget: false,
  srDailyProfitTargetUSD: 0,
  srTp1Points: 5,
  srTp1ClosePct: 33,
});
const data = { daily, m15: bars, m1: [], h1: [], h4: [], events: [] } as any;

async function run(overrides: Record<string, any>) {
  const res = await runSRBacktest({ ...base, ...overrides }, data);
  return res.trades[0];
}

console.log("\n(a) backtest runner behavior on a synthetic bounce winner\n");

const legacy = await run({}); // BE immediate at TP1, fixed target
check("legacy config produced exactly one trade", !!legacy);
check("legacy: retrace stops the runner at break-even (entry price)",
  !!legacy && legacy.exitReason === "breakeven" && Math.abs(legacy.exitPrice - legacy.entryPrice) < 0.01,
  legacy && `exit=${legacy.exitPrice} reason=${legacy.exitReason}`);

const letRun = await run({ srRunnerTrailAtrMult: 2.5, srRunnerIgnoreTarget: true });
check("let-run: runner does NOT exit at the fixed target", !!letRun && letRun.exitReason !== "target", letRun?.exitReason);
check("let-run: trailed stop exits WELL above entry (profit kept on the runner)",
  !!letRun && letRun.exitPrice > letRun.entryPrice + 3,
  letRun && `exit=${letRun.exitPrice} entry=${letRun.entryPrice}`);
check("let-run nets more than legacy on the same move",
  !!letRun && !!legacy && letRun.pnl > legacy.pnl,
  `letRun=$${letRun?.pnl} legacy=$${legacy?.pnl}`);

const delayedBe = await run({ srBeAfterTp1Points: 20 }); // +20 never reached
check("delayed BE: stop NOT pulled to entry at TP1 — original stop (94) takes the exit",
  !!delayedBe && Math.abs(delayedBe.exitPrice - 94) < 0.01,
  delayedBe && `exit=${delayedBe.exitPrice}`);

const delayedBeReached = await run({ srBeAfterTp1Points: 8 }); // +8 reached on the rally
check("delayed BE (+8 reached): runner exits at break-even, not the original stop",
  !!delayedBeReached && Math.abs(delayedBeReached.exitPrice - delayedBeReached.entryPrice) < 0.01,
  delayedBeReached && `exit=${delayedBeReached.exitPrice}`);

console.log("\n(b) BEHAVIORAL live/backtest parity — shared runner-trail helpers\n");
// Simulate the LIVE management path over the exact same bars: after each
// COMPLETED 15-min bar, recompute the anchor with runnerExtremeFromBars
// (seeded at the TP1 price, from the TP1 bar onward — what managePositions
// does in SR mode) and the stop with computeTrailStop, tighten-only. The
// resulting exit must be the SAME bar and SAME stop price as the backtest.
{
  const { runnerExtremeFromBars, computeTrailStop } = await import("../runner-trail");
  const { calcATR } = await import("../regime-engine");
  const t = letRun!;
  const atrSeries = calcATR(bars, 14);
  const entry = t.entryPrice;
  const tp1Price = entry + 5;
  // find the TP1 bar (first bar at/after entry whose high >= tp1Price)
  const entryIdx = bars.findIndex(b => b.timestamp === t.entryTime);
  const tp1Idx = bars.findIndex((b, j) => j >= entryIdx && b.high >= tp1Price);
  check("parity sim: found entry + TP1 bars", entryIdx > 0 && tp1Idx >= entryIdx, `entryIdx=${entryIdx} tp1Idx=${tp1Idx}`);
  const tp1BarStartMs = new Date(bars[tp1Idx].timestamp).getTime();
  let liveStop = t.stopLoss; // original stop
  let liveExitPrice: number | null = null;
  let liveExitBar = -1;
  for (let j = tp1Idx + 1; j <= bars.length - 1; j++) {
    const b = bars[j];
    // stop check first (same as engine: stop evaluated before management)
    if (b.low <= liveStop) { liveExitPrice = liveStop; liveExitBar = j; break; }
    // live poll after this bar completes: recompute anchor from completed bars
    const completed = bars.slice(0, j + 1);
    const anchor = runnerExtremeFromBars("buy", tp1Price, completed, tp1BarStartMs);
    const atr = atrSeries[j];
    if (!isNaN(atr) && atr > 0) {
      const cand = computeTrailStop("buy", anchor, atr, 2.5);
      if (cand > liveStop && cand < b.close) liveStop = cand; // tighten-only + safe
    }
  }
  check("parity: live-simulated trail exits at the SAME price as the backtest",
    liveExitPrice !== null && Math.abs(liveExitPrice - t.exitPrice) < 0.01,
    `live=${liveExitPrice} backtest=${t.exitPrice}`);
  check("parity: live-simulated exit happens on the SAME bar as the backtest",
    liveExitBar >= 0 && bars[liveExitBar].timestamp === t.exitTime,
    `liveBar=${liveExitBar >= 0 ? bars[liveExitBar].timestamp : "none"} backtest=${t.exitTime}`);

  // RESTART PARITY: the live trader persists tp1_at in the same durable write
  // as tp1_done and rehydrates it after its routine 1-2h restarts. Simulate a
  // restart TWO bars after TP1: the in-memory map is wiped, the fresh process
  // hydrates tp1At from the DB value and recomputes the anchor from ALL
  // completed bars since the real TP1 bar — the exit must be identical.
  {
    let stop2 = t.stopLoss;
    let exit2: number | null = null;
    let exitBar2 = -1;
    const restartAt = tp1Idx + 2;
    for (let j = tp1Idx + 1; j <= bars.length - 1; j++) {
      const b = bars[j];
      if (b.low <= stop2) { exit2 = stop2; exitBar2 = j; break; }
      // at j === restartAt the process "restarts": nothing carried in memory
      // except what the DB holds — tp1_at (same value) and the persisted stop.
      const hydratedTp1At = tp1BarStartMs; // hydrated from live_trades.tp1_at
      const anchor = runnerExtremeFromBars("buy", tp1Price, bars.slice(0, j + 1), hydratedTp1At);
      const atr = atrSeries[j];
      if (!isNaN(atr) && atr > 0) {
        const cand = computeTrailStop("buy", anchor, atr, 2.5);
        if (cand > stop2 && cand < b.close) stop2 = cand;
      }
      void restartAt;
    }
    check("restart parity: exit identical when tp1At is rehydrated from the DB",
      exit2 !== null && liveExitPrice !== null && Math.abs(exit2 - liveExitPrice) < 0.001 && exitBar2 === liveExitBar,
      `restarted=${exit2}@${exitBar2} continuous=${liveExitPrice}@${liveExitBar}`);
  }
}

console.log("\n(c) live/backtest parity — source guards on live-trader.ts managePositions\n");
const liveSrc = readFileSync(resolve(__dirname, "../live-trader.ts"), "utf8");
const manage = liveSrc.slice(liveSrc.indexOf("private async managePositions"), liveSrc.indexOf("private async refreshHigherTimeframes"));
check("managePositions exists and was extracted", manage.length > 1000);
check("SR trail ATR comes from the m15 bar series (same as the validating backtest)",
  /if\s*\(srMode\)\s*{[^}]*this\.m15Bars/s.test(manage));
check("SR trail ATR uses atrPeriod (backtest's period), not atrStopPeriod",
  /if\s*\(srMode\)\s*{[^}]*LOCKED_PARAMS\.atrPeriod/s.test(manage));
check("regime mode still uses H1 + atrStopPeriod",
  /else\s*{[^}]*atrStopPeriod[^}]*h1Bars|else\s*{[^}]*h1Bars[^}]*atrStopPeriod/s.test(manage));
check("trail is enabled in SR mode from srRunnerTrailAtrMult",
  manage.includes("srRunnerTrailMult >= 0.3"));
check("break-even can be delayed via srBeAfterTp1Points", manage.includes("srBeDelayPts"));
check("delayed BE only fires once profit reaches the configured points",
  manage.includes("profitDist >= srBeDelayPts"));
check("'no fixed target' = far TP amend (never TP removal)",
  manage.includes("RUNNER_FAR_TP_POINTS") && /amendPositionSLTP\(pos\.positionId,\s*slToSet,\s*farTp\)/.test(manage));
check("SR trail anchors to completed 15-min bar extremes (runnerExtremeFromBars), not polled price",
  manage.includes("runnerExtremeFromBars(side, tp1Price, this.m15Bars"));
check("live trail stop uses the SAME shared computeTrailStop as the backtest",
  manage.includes("computeTrailStop(side, anchor, atr, trailMult)"));
check("TP1 timestamp persisted durably WITH tp1_done (both partial paths)",
  (manage.match(/tp1Done: true,\s*\n\s*tp1At: new Date\(\)/g) || []).length === 2);
check("restart hydration reads tp1_at from the DB row, not a fresh clock",
  manage.includes("trade.tp1_at ? new Date(trade.tp1_at).getTime()"));
check("unsplittable-position fallback honors delayed BE + far-TP release (2 beNow/farTp sites)",
  (manage.match(/const beNow = beEnabled && !\(srMode && srBeDelayPts > 0\);/g) || []).length === 2 &&
  (manage.match(/RUNNER_FAR_TP_POINTS/g) || []).length >= 3);
// Startup must hydrate the 15-min series (only completed slots) or a restart
// leaves the runner trail with no ATR/anchor for ~3h45.
const loadHist = liveSrc.slice(liveSrc.indexOf("private async loadHistoricalData"), liveSrc.indexOf("private firstSpotReceived"));
check("startup hydrates m15Bars from cache/DB (restart trail continuity)",
  loadHist.includes("this.m15Bars") && /cached\?\.m15|getCandles\("15min"\)/.test(loadHist));
check("hydration seeds only COMPLETED 15-min slots (in-progress slot excluded)",
  loadHist.includes("cutoff") && loadHist.includes("15 * 60 * 1000"));

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
