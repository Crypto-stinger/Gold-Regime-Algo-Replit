/**
 * Backtest ↔ live news-guard PARITY test (Task 79).
 *
 * The backtester (server/backtest.ts) calls the exact same evaluateNewsGuard()
 * as the live bot (server/live-trader.ts). This test locks that parity in: it
 * feeds identical events + params to (a) the live guard directly, sweeping a
 * synthetic bar clock, and (b) a real minimal runBacktest() over a synthetic
 * candle set, then asserts the blocked bars match.
 *
 * Covered contracts:
 *   - high-impact always blocks (any weekday)
 *   - medium-impact blocks only on Mon/Fri
 *   - Mon/Fri widened blackout window (newsGuardMonFriExtraMin)
 *   - missing-impact events treated as HIGH (backtest CSV wiring)
 *   - guard disabled → zero blocks
 *
 * DB-free: pure evaluateNewsGuard + tiny synthetic candles fed via
 * runBacktest(uploadedData). Run: npx tsx server/__tests__/news-guard-parity.test.ts
 */
process.env.SKIP_DB_INIT = "true";

import { evaluateNewsGuard, type NewsGuardParams } from "../news-guard";
import { runBacktest } from "../backtest";
import { backtestConfigSchema, type Candle } from "../../shared/schema";
import type { EconomicEvent } from "../data-fetcher";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

// ---------------------------------------------------------------------------
// Synthetic candle set: flat prices (no signals → no trades → every simulated
// bar reaches the news-guard check). Two weeks of hourly bars; the backtest
// startDate limits evaluation to Mon Aug 3 → Fri Aug 7, 2026 (120 bars).
// ---------------------------------------------------------------------------
const HOUR = 3_600_000;
const SIM_START = Date.UTC(2026, 6, 27); // Mon Jul 27 00:00 (warm-up for startIdx=100)
const EVAL_START = Date.UTC(2026, 7, 3); // Mon Aug 3 00:00
const EVAL_END = Date.UTC(2026, 7, 8);   // exclusive: Fri Aug 7 23:00 is last bar
const TOTAL_H1 = (EVAL_END - SIM_START) / HOUR; // 288 bars

function flatCandle(ms: number): Candle {
  return { timestamp: new Date(ms).toISOString(), open: 2000, high: 2000, low: 2000, close: 2000 };
}
const h1: Candle[] = Array.from({ length: TOTAL_H1 }, (_, i) => flatCandle(SIM_START + i * HOUR));
const h4: Candle[] = Array.from({ length: TOTAL_H1 / 4 }, (_, i) => flatCandle(SIM_START + i * 4 * HOUR));
const daily: Candle[] = Array.from({ length: TOTAL_H1 / 24 }, (_, i) => flatCandle(SIM_START + i * 24 * HOUR));

// Bars the backtest actually evaluates (startDate → end of data).
const evalBarTimes: number[] = [];
for (let t = EVAL_START; t < EVAL_END; t += HOUR) evalBarTimes.push(t);

// ---------------------------------------------------------------------------
// Identical events + params for both sides.
// ---------------------------------------------------------------------------
const events = [
  { timestamp: "2026-08-03T13:00:00.000Z", event: "Mon medium (blocks: caution day)", impact: "medium" },
  { timestamp: "2026-08-04T13:00:00.000Z", event: "Tue high (always blocks)", impact: "high" },
  { timestamp: "2026-08-04T18:00:00.000Z", event: "Tue low (never blocks)", impact: "low" },
  { timestamp: "2026-08-05T13:00:00.000Z", event: "Wed medium (ignored: not Mon/Fri)", impact: "medium" },
  { timestamp: "2026-08-06T13:00:00.000Z", event: "Thu missing impact (treated high)" }, // no impact field
  { timestamp: "2026-08-07T13:00:00.000Z", event: "Fri high (widened window)", impact: "high" },
];

const guardParams: NewsGuardParams = {
  newsGuardEnabled: true,
  newsBeforeMin: 30,
  newsAfterMin: 30,
  newsGuardMonFriExtraMin: 30,
};

// LIVE SIDE: what the live bot's isNearNewsEvent() does — evaluateNewsGuard on
// the raw cached events. The live calendar feed always tags impact; the parity
// contract says the backtest must treat a MISSING impact as "high", so the
// live-side reference uses the same effective events.
const liveEvents: EconomicEvent[] = events.map(e => ({
  timestamp: e.timestamp,
  event: e.event,
  country: "US",
  impact: (e as any).impact ?? "high",
}));

function liveBlockedBars(evs: EconomicEvent[], params: NewsGuardParams): Set<number> {
  const blocked = new Set<number>();
  for (const t of evalBarTimes) {
    if (evaluateNewsGuard(evs, params, new Date(t)).blocked) blocked.add(t);
  }
  return blocked;
}

// BACKTEST SIDE: a real minimal runBacktest() with every earlier filter opened
// wide so all evaluated bars reach the news-guard check; blockedByNews then
// equals the number of bars the backtest's guard wiring blocked.
async function backtestBlockedCount(evs: { timestamp: string; event?: string; impact?: string }[], overrides: Record<string, unknown> = {}): Promise<number> {
  const config = backtestConfigSchema.parse({
    sessionMode: "All",
    entryWindowBars: 0,
    gapFilterEnabled: false,
    sessionORBEnabled: false,
    peakHoursEnabled: false,
    avoidHoursEnabled: false,
    newsGuardEnabled: true,
    newsBeforeMin: guardParams.newsBeforeMin,
    newsAfterMin: guardParams.newsAfterMin,
    newsGuardMonFriExtraMin: guardParams.newsGuardMonFriExtraMin,
    startDate: "2026-08-03",
    ...overrides,
  });
  const result = await runBacktest(config, { h1, h4, daily, events: evs });
  if (result.trades.length !== 0) {
    throw new Error(`synthetic flat data unexpectedly produced ${result.trades.length} trades — parity counts invalid`);
  }
  return result.diagnostics?.blockedByNews ?? -1;
}

// ---------------------------------------------------------------------------
const main = async () => {
  console.log("1) Full scenario: identical events+params → blocked bars match");
  {
    const live = liveBlockedBars(liveEvents, guardParams);
    const bt = await backtestBlockedCount(events);
    check(`live guard blocks ${live.size} bars, backtest blocks the same`, bt === live.size, `live=${live.size} backtest=${bt}`);
    check("scenario actually exercises the guard (some bars blocked)", live.size > 0);

    // Sanity on the live-side reference itself, so a matching count can't hide
    // two mutually wrong implementations:
    const day = (t: number) => new Date(t).getUTCDay();
    const blockedDays = new Set([...live].map(day));
    check("Mon medium blocks (caution day)", blockedDays.has(1));
    check("Tue high blocks (always)", blockedDays.has(2));
    check("Wed medium does NOT block", !blockedDays.has(3));
    check("Thu missing-impact blocks (treated high)", blockedDays.has(4));
    check("Fri high blocks (widened)", blockedDays.has(5));
  }

  console.log("2) Mon/Fri widened window: Monday blocks MORE hourly bars than a plain Tuesday");
  {
    // Single high event at 13:00 — Monday (±60 min) catches 12:00/13:00/14:00
    // bars; Tuesday (±30 min) catches only 13:00. Distinct counts pin the
    // widening on both sides.
    const monEvent = [{ timestamp: "2026-08-03T13:00:00.000Z", event: "Mon high", impact: "high" }];
    const tueEvent = [{ timestamp: "2026-08-04T13:00:00.000Z", event: "Tue high", impact: "high" }];
    const liveMon = liveBlockedBars(monEvent.map(e => ({ ...e, country: "US" })), guardParams);
    const liveTue = liveBlockedBars(tueEvent.map(e => ({ ...e, country: "US" })), guardParams);
    check("live: Monday widened window blocks 3 hourly bars", liveMon.size === 3, `got ${liveMon.size}`);
    check("live: Tuesday base window blocks 1 hourly bar", liveTue.size === 1, `got ${liveTue.size}`);
    const btMon = await backtestBlockedCount(monEvent);
    const btTue = await backtestBlockedCount(tueEvent);
    check("backtest matches live on Monday widened count", btMon === liveMon.size, `live=${liveMon.size} backtest=${btMon}`);
    check("backtest matches live on Tuesday base count", btTue === liveTue.size, `live=${liveTue.size} backtest=${btTue}`);
  }

  console.log("3) Medium impact: Mon blocks, Wed ignored — same bars in both paths");
  {
    const monMed = [{ timestamp: "2026-08-03T13:00:00.000Z", event: "Mon medium", impact: "medium" }];
    const wedMed = [{ timestamp: "2026-08-05T13:00:00.000Z", event: "Wed medium", impact: "medium" }];
    const liveMon = liveBlockedBars(monMed.map(e => ({ ...e, country: "US" })), guardParams);
    const liveWed = liveBlockedBars(wedMed.map(e => ({ ...e, country: "US" })), guardParams);
    check("live: Monday medium blocks bars", liveMon.size > 0);
    check("live: Wednesday medium blocks nothing", liveWed.size === 0);
    check("backtest: Monday medium matches", (await backtestBlockedCount(monMed)) === liveMon.size);
    check("backtest: Wednesday medium matches (0)", (await backtestBlockedCount(wedMed)) === 0);
  }

  console.log("4) Missing-impact event: backtest treats as HIGH (matches live-guard 'high')");
  {
    const noImpact = [{ timestamp: "2026-08-05T13:00:00.000Z", event: "Mystery CSV event" }]; // Wednesday
    const asHigh = liveBlockedBars([{ timestamp: "2026-08-05T13:00:00.000Z", event: "Mystery CSV event", country: "US", impact: "high" }], guardParams);
    check("live guard with impact=high blocks the bar", asHigh.size === 1, `got ${asHigh.size}`);
    const bt = await backtestBlockedCount(noImpact);
    check("backtest blocks the same bar for a missing-impact event", bt === asHigh.size, `live=${asHigh.size} backtest=${bt}`);
    // Contrast: were the backtest to default missing impact to medium/low, a
    // plain Wednesday would block 0 bars — the assert above catches that drift.
  }

  console.log("5) Guard disabled: neither path blocks");
  {
    const liveOff = liveBlockedBars(liveEvents, { ...guardParams, newsGuardEnabled: false });
    check("live: disabled guard blocks nothing", liveOff.size === 0);
    const btOff = await backtestBlockedCount(events, { newsGuardEnabled: false });
    check("backtest: disabled guard blocks nothing", btOff === 0, `got ${btOff}`);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
};

main().catch(err => { console.error(err); process.exit(1); });
