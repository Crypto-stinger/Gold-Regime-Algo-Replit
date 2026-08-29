// Unit tests for the morning-briefing pure market-metrics functions.
// Run: npx tsx server/__tests__/morning-briefing.test.ts
process.env.SKIP_DB_INIT = "1";
process.env.NODE_ENV = "test";

import { computeATR, findSRLevels, computeMarketMetrics, matchBrokerSymbol, isBrokerReady, shouldAttemptBriefing, DEFAULT_WATCHLIST, type BriefCandle } from "../morning-briefing";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`✓ ${name}`);
  else { failed++; console.error(`✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

function bar(dayIdx: number, open: number, high: number, low: number, close: number): BriefCandle {
  return { timestamp: new Date(Date.UTC(2026, 0, 1 + dayIdx)).toISOString(), open, high, low, close, volume: 100 };
}

// ── computeATR ──────────────────────────────────────────────────────────────
{
  // constant 10-point daily ranges, no gaps → ATR = 10
  const daily = Array.from({ length: 30 }, (_, i) => bar(i, 100, 110, 100, 105));
  const atr = computeATR(daily);
  check("ATR of constant 10-range bars is 10", Math.abs(atr - 10) < 1e-9, `got ${atr}`);
  check("ATR of <2 bars is 0", computeATR([bar(0, 1, 2, 1, 2)]) === 0);
}

// ── findSRLevels ────────────────────────────────────────────────────────────
{
  // Build a series that repeatedly bounces between ~100 (support) and ~120 (resistance).
  const daily: BriefCandle[] = [];
  let d = 0;
  for (let cycle = 0; cycle < 6; cycle++) {
    for (let i = 0; i < 5; i++) daily.push(bar(d++, 110 - i * 2, 112 - i * 2, 108 - i * 2, 109 - i * 2)); // fall to ~100
    daily.push(bar(d++, 101, 102, 99.5, 101)); // pivot low ~100
    for (let i = 0; i < 5; i++) daily.push(bar(d++, 102 + i * 3, 105 + i * 3, 101 + i * 3, 104 + i * 3)); // rise to ~118
    daily.push(bar(d++, 118, 120.5, 117, 118)); // pivot high ~120
  }
  const atr = computeATR(daily);
  const levels = findSRLevels(daily, atr);
  const support = levels.find(l => l.kind === "support" && Math.abs(l.price - 99.5) < atr);
  const resistance = levels.find(l => l.kind === "resistance" && Math.abs(l.price - 120.5) < atr);
  check("finds clustered support near 100", !!support && support.touches >= 3, JSON.stringify(levels.slice(0, 4)));
  check("finds clustered resistance near 120", !!resistance && resistance.touches >= 3);
}

// ── computeMarketMetrics ────────────────────────────────────────────────────
{
  // steady uptrend: close climbs 1/day for 120 days
  const daily = Array.from({ length: 120 }, (_, i) => bar(i, 100 + i, 101.5 + i, 99.5 + i, 101 + i));
  const m15 = Array.from({ length: 200 }, (_, i) => ({
    timestamp: new Date(Date.UTC(2026, 4, 1, 0, i * 15)).toISOString(),
    open: 220, high: 221, low: 219, close: 220.5, volume: 1,
  }));
  const m = computeMarketMetrics("TEST", "TEST.x", daily, m15);
  check("price comes from last M15 close", m.price === 220.5, `got ${m.price}`);
  check("uptrend detected", m.regime === "trending_up", `got ${m.regime}`);
  check("atrPctOfPrice is positive and sane", m.atrPctOfPrice > 0 && m.atrPctOfPrice < 10);

  // ranging market: flat closes
  const flat = Array.from({ length: 120 }, (_, i) => bar(i, 100, 101, 99, 100 + (i % 2 ? 0.2 : -0.2)));
  const mf = computeMarketMetrics("FLAT", "FLAT", flat, []);
  check("flat market is ranging", mf.regime === "ranging", `got ${mf.regime}`);
  check("empty m15 falls back to daily close", mf.price === flat[flat.length - 1].close);
}

// ── matchBrokerSymbol ───────────────────────────────────────────────────────
{
  const symbols = [
    { symbolId: 1, symbolName: "XAUUSD" },
    { symbolId: 2, symbolName: "US30.cash" },
    { symbolId: 3, symbolName: "NAS100" },
    { symbolId: 4, symbolName: "GBPUSD" },
    { symbolId: 5, symbolName: "BTCUSD.cash" },
  ];
  check("exact match wins", matchBrokerSymbol("GBPUSD", symbols)?.symbolId === 4);
  check("alias match: USTEC → NAS100", matchBrokerSymbol("USTEC", symbols)?.symbolId === 3);
  check("alias match: BTCUSD → BTCUSD.cash", matchBrokerSymbol("BTCUSD", symbols)?.symbolId === 5);
  check("alias/prefix match: US30 → US30.cash", matchBrokerSymbol("US30", symbols)?.symbolId === 2);
  check("default watchlist includes BTCUSD as scan-only market", DEFAULT_WATCHLIST.includes("BTCUSD"));
  check("no match returns null", matchBrokerSymbol("USDJPY", symbols) === null);
}

// ── isBrokerReady ───────────────────────────────────────────────────────────
{
  check("null api not ready", isBrokerReady(null) === false);
  // socket connected but auth incomplete → CTraderAPI.isConnected is false
  check("socket-open-but-unauthed api not ready", isBrokerReady({ isConnected: false }) === false);
  check("fully authed api ready", isBrokerReady({ isConnected: true }) === true);
}

// ── shouldAttemptBriefing (scheduler decision) ──────────────────────────────
{
  const monday0630 = new Date(Date.UTC(2026, 7, 3, 6, 30)); // Mon Aug 3 2026 06:30 UTC
  const base = { alreadyGenerated: false, brokerReady: true, inFlight: false };

  check("weekday in-window, broker ready → attempt", shouldAttemptBriefing(monday0630, base).attempt === true);
  check("weekend → no attempt", shouldAttemptBriefing(new Date(Date.UTC(2026, 7, 2, 6, 30)), base).attempt === false); // Sunday
  check("before 06:00 slot → no attempt", shouldAttemptBriefing(new Date(Date.UTC(2026, 7, 3, 5, 59)), base).attempt === false);
  check("past 12:00 catch-up end → no attempt", shouldAttemptBriefing(new Date(Date.UTC(2026, 7, 3, 12, 1)), base).attempt === false);
  check("already generated → no attempt", shouldAttemptBriefing(monday0630, { ...base, alreadyGenerated: true }).attempt === false);
  check("generation in flight → no attempt", shouldAttemptBriefing(monday0630, { ...base, inFlight: true }).attempt === false);

  // Broker socket connected but account not authorized at the slot → wait, don't burn the day
  const waiting = shouldAttemptBriefing(monday0630, { ...base, brokerReady: false });
  check("broker not ready at slot → wait (no attempt)", waiting.attempt === false && waiting.reason.includes("broker not ready"), waiting.reason);
  // ...then broker (re)authorizes at 08:45 after a reconnect → attempt fires same day
  const after = shouldAttemptBriefing(new Date(Date.UTC(2026, 7, 3, 8, 45)), base);
  check("broker ready after slot (reconnect at 08:45) → attempt", after.attempt === true, after.reason);
  // ...even late morning (11:59) still inside the window
  check("broker ready at 11:59 → still attempts", shouldAttemptBriefing(new Date(Date.UTC(2026, 7, 3, 11, 59)), base).attempt === true);
}

if (failed > 0) { console.error(`\n${failed} test(s) FAILED`); process.exit(1); }
console.log("\nAll morning-briefing tests passed.");
