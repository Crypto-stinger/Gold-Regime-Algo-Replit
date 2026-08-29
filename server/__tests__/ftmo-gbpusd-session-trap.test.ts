import type { Candle } from "../../shared/schema";
import { getSessionTrapSessionAt, runSessionTrapBacktest } from "../ftmo-gbpusd-session-trap";
import { DEFAULT_TRADE_SYMBOL, getSymbolProfile } from "../symbol-config";

process.env.NODE_ENV = "test";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = "") {
  if (condition) { passed++; console.log(`✓ ${name}`); }
  else { failed++; console.error(`✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

const candle = (timestamp: string, open: number, high: number, low: number, close: number): Candle =>
  ({ timestamp, open, high, low, close, volume: 1 });

// 32 prior 15-minute bars before 08:00 UTC London open, then a sweep below
// the prior low, a next-bar limit fill, and a fixed 3R target.
const prior: Candle[] = Array.from({ length: 32 }, (_, i) => {
  const t = new Date(Date.parse("2026-07-05T23:00:00Z") + i * 15 * 60_000).toISOString();
  return candle(t, 1.2700, 1.2710, 1.2690, 1.2700);
});
const warmup: Candle[] = Array.from({ length: 4 }, (_, i) => {
  const t = new Date(Date.parse("2026-07-06T07:00:00Z") + i * 15 * 60_000).toISOString();
  return candle(t, 1.2700, 1.2708, 1.2692, 1.2700);
});
const m15 = [
  ...prior,
  ...warmup,
  candle("2026-07-06T08:00:00.000Z", 1.2700, 1.2705, 1.2687, 1.2695),
  candle("2026-07-06T08:15:00.000Z", 1.2695, 1.2702, 1.2690, 1.2698),
  candle("2026-07-06T08:30:00.000Z", 1.2698, 1.2730, 1.2697, 1.2728),
  candle("2026-07-06T08:45:00.000Z", 1.2728, 1.2760, 1.2725, 1.2755),
];
const daily = [
  candle("2026-07-03T21:00:00.000Z", 1.2600, 1.2750, 1.2500, 1.2700),
  candle("2026-07-06T21:00:00.000Z", 1.2700, 1.2770, 1.2650, 1.2750),
];

const result = runSessionTrapBacktest(m15, daily, [], {
  startDate: "2026-07-06",
  endDate: "2026-07-06",
  spreadPips: 0,
  slippagePerSidePips: 0,
  commissionRoundTripPips: 0,
  stopBufferPips: 1,
  trapBufferPips: 0.1,
});
check("creates one London trap candidate", result.diagnostics.candidateSignals === 1);
check("fills the next-bar prior-low limit", result.diagnostics.fills === 1);
check("uses a target exit without management", result.metrics.exits.target === 1);
check("uses the local extreme for the stop", result.trades[0]?.stopPrice === 1.2686, String(result.trades[0]?.stopPrice));
check("charges no costs when configured zero", result.trades[0]?.costPips === 0);

const newsResult = runSessionTrapBacktest(m15, daily, [{
  timestamp: "2026-07-06T08:15:00.000Z", event: "CPI inflation", impact: "high",
}], { startDate: "2026-07-06", endDate: "2026-07-06" });
check("major news blocks the signal", newsResult.diagnostics.newsBlocked === 1);
check("news-blocked signal cannot fill", newsResult.metrics.trades === 0);
check("GBPUSD remains deliberately unvalidated for live execution",
  DEFAULT_TRADE_SYMBOL === "XAUUSD" && getSymbolProfile("GBPUSD")?.validated === false);

const sessionAt = (iso: string) => getSessionTrapSessionAt(new Date(iso));
check("London uses 09:00 UTC before UK DST begins",
  sessionAt("2026-03-16T09:00:00.000Z")?.session === "London" &&
  new Date(sessionAt("2026-03-16T09:00:00.000Z")!.openMs).toISOString() === "2026-03-16T08:00:00.000Z");
check("London moves its 09:00 local window to 08:00 UTC after UK DST begins",
  sessionAt("2026-03-30T08:00:00.000Z")?.session === "London" &&
  new Date(sessionAt("2026-03-30T08:00:00.000Z")!.openMs).toISOString() === "2026-03-30T07:00:00.000Z");
check("New York uses 13:00 UTC while US DST is active before UK DST changes",
  sessionAt("2026-03-16T13:00:00.000Z")?.session === "NewYork" &&
  new Date(sessionAt("2026-03-16T13:00:00.000Z")!.openMs).toISOString() === "2026-03-16T12:00:00.000Z");
check("New York moves back to 14:00 UTC after US DST ends",
  sessionAt("2026-11-02T14:00:00.000Z")?.session === "NewYork" &&
  new Date(sessionAt("2026-11-02T14:00:00.000Z")!.openMs).toISOString() === "2026-11-02T13:00:00.000Z");
check("session window closes at local 11:00",
  sessionAt("2026-03-30T10:00:00.000Z") === null);

const missingPriorResult = runSessionTrapBacktest(m15.filter((_, i) => i !== 8), daily, [], {
  startDate: "2026-07-06", endDate: "2026-07-06",
});
check("rejects a prior session with a missing M15 candle",
  missingPriorResult.diagnostics.missingPriorSession >= 1 && missingPriorResult.metrics.sessions.London === 0);

const boundaryM15 = [
  ...prior,
  ...warmup,
  candle("2026-07-06T08:00:00.000Z", 1.2700, 1.2705, 1.2687, 1.2695),
  candle("2026-07-06T08:15:00.000Z", 1.2695, 1.2700, 1.2690, 1.2698),
  candle("2026-07-07T00:00:00.000Z", 1.2698, 1.2760, 1.2695, 1.2755),
];
const boundaryResult = runSessionTrapBacktest(boundaryM15, daily, [], {
  startDate: "2026-07-06", endDate: "2026-07-06",
  spreadPips: 0, slippagePerSidePips: 0, commissionRoundTripPips: 0,
});
check("does not use a later window candle to exit an open trade",
  boundaryResult.metrics.exits.data_end === 1 && boundaryResult.metrics.exits.target === 0);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);