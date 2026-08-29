// Unit tests for the pure helpers of the dashboard watchlist price service.
process.env.SKIP_DB_INIT = "1";

import { pickPrevDailyClose, computeSimpleTrend, calibrateScaleDigits, ensureWatchlistSubscriptions } from "../watchlist-prices";
import { CTraderAPI } from "../ctrader-api";
import type { BriefCandle } from "../morning-briefing";

let failures = 0;
function check(name: string, cond: boolean) {
  if (cond) console.log(`  ✓ ${name}`);
  else { failures++; console.error(`  ✗ ${name}`); }
}

function bar(dateIso: string, close: number): BriefCandle {
  return { timestamp: dateIso, open: close, high: close, low: close, close, volume: 1 };
}

// ── pickPrevDailyClose ──────────────────────────────────────────────────────
{
  const now = new Date("2026-08-07T10:00:00Z");
  const daily = [bar("2026-08-05T00:00:00.000Z", 100), bar("2026-08-06T00:00:00.000Z", 110), bar("2026-08-07T00:00:00.000Z", 115)];
  const r = pickPrevDailyClose(daily, now);
  check("prevClose skips today's forming bar", r.prevClose === 110);
  check("lastClose is the latest bar", r.lastClose === 115);

  const r2 = pickPrevDailyClose([bar("2026-08-07T00:00:00.000Z", 115)], now);
  check("no completed bar → prevClose null", r2.prevClose === null && r2.lastClose === 115);

  const r3 = pickPrevDailyClose([], now);
  check("empty candles → nulls", r3.prevClose === null && r3.lastClose === null);
}

// ── computeSimpleTrend ──────────────────────────────────────────────────────
{
  const up: BriefCandle[] = Array.from({ length: 60 }, (_, i) => bar(`2026-06-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`, 100 + i));
  check("rising closes → up", computeSimpleTrend(up) === "up");
  const down: BriefCandle[] = Array.from({ length: 60 }, (_, i) => bar("x", 200 - i));
  check("falling closes → down", computeSimpleTrend(down) === "down");
  const flat: BriefCandle[] = Array.from({ length: 60 }, () => bar("x", 100));
  check("flat closes → flat", computeSimpleTrend(flat) === "flat");
  check("too little history → null", computeSimpleTrend(flat.slice(0, 10)) === null);
  check("20-49 bars → flat (conservative)", computeSimpleTrend(up.slice(0, 30)) === "flat");
}

// ── calibrateScaleDigits ────────────────────────────────────────────────────
{
  // Gold: raw 336512345 at scale 5 → 3365.12
  check("gold scale 5", calibrateScaleDigits(336512345, 3360) === 5);
  // GBPUSD: raw 127345 at scale 5 → 1.27345
  check("gbpusd scale 5", calibrateScaleDigits(127345, 1.27) === 5);
  // US30 index: raw 4412345 at scale 2 → 44123.45
  check("us30 scale 2", calibrateScaleDigits(4412345, 44100) === 2);
  check("no plausible scale → null", calibrateScaleDigits(1, 44100) === null);
  check("zero raw → null", calibrateScaleDigits(0, 100) === null);
  check("zero ref → null", calibrateScaleDigits(100, 0) === null);
}

// ── Subscription isolation ─────────────────────────────────────────────────
{
  const targets = [
    { market: "XAUUSD", symbolId: 1, subscribed: false },
    { market: "GBPUSD", symbolId: 2, subscribed: false },
    { market: "US30", symbolId: 3, subscribed: false },
  ];
  const calls: number[] = [];
  await ensureWatchlistSubscriptions({
    subscribeSpots: async (symbolId: number) => {
      calls.push(symbolId);
      if (symbolId === 2) throw new Error("subscription unavailable");
    },
  } as any, targets);
  check("uses the broker's per-symbol subscription guard", JSON.stringify(calls) === JSON.stringify([1, 2, 3]));
  check("already-subscribed primary can be marked ready without blocking others", targets[0].subscribed && targets[2].subscribed);
  check("one failed secondary subscription remains retryable", !targets[1].subscribed);
}

// ── Primary live-trader quote isolation ─────────────────────────────────────
{
  const api = new CTraderAPI({
    clientId: "test-client",
    clientSecret: "test-secret",
    accessToken: "test-token",
    accountId: 1,
    isLive: false,
  });
  (api as any).xauSymbolId = 42;
  let rawEvents = 0;
  let primaryEvents = 0;
  api.on("spotRaw", () => { rawEvents++; });
  api.on("spot", () => { primaryEvents++; });
  (api as any).handleSpotEvent({ symbolId: 99, bid: 116700, ask: 116710 });
  check("secondary tick remains available to the read-only raw watchlist tap", rawEvents === 1);
  check("secondary tick never reaches the primary live-trader spot stream", primaryEvents === 0);
}

if (failures > 0) { console.error(`\n${failures} watchlist-prices test(s) FAILED`); process.exit(1); }
console.log("\nAll watchlist-prices tests passed.");
