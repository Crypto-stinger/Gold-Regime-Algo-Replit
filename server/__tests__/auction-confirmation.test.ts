/**
 * Auction confirmation scoring guard.
 *
 * Run: SKIP_DB_INIT=true tsx server/__tests__/auction-confirmation.test.ts
 */
import type { Candle } from "../../shared/schema";
import { scoreAuctionConfirmation } from "../auction-confirmation";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function bar(i: number, open: number, high: number, low: number, close: number, volume = 100): Candle {
  return {
    timestamp: new Date(Date.UTC(2026, 0, 1, 8, i * 15)).toISOString(),
    open,
    high,
    low,
    close,
    volume,
  };
}

const recent = Array.from({ length: 20 }, (_, i) => bar(i, 100, 101, 99, 100, 100));
const baseConfig = {
  auctionConfirmEnabled: true,
  auctionConfirmBlockScore: 32,
  auctionConfirmFullRiskScore: 55,
  auctionConfirmReducedRiskFactor: 0.5,
  auctionConfirmHighVolumeRatio: 1.15,
  auctionConfirmLowVolumeRatio: 0.7,
  auctionConfirmExpansionRangeRatio: 1.1,
};

console.log("\nAuction confirmation scorer\n");

const disabled = scoreAuctionConfirmation({
  config: { ...baseConfig, auctionConfirmEnabled: false },
  signal: { side: "buy", kind: "bounce", level: { price: 100, touches: 3 } },
  signalCandle: bar(21, 101, 101.5, 99, 100.8, 140),
  recentCandles: recent,
  entryPrice: 101,
  targetPoints: 10,
  zonePoints: 3,
  breakoutBufferPoints: 2,
});
check("disabled scorer always leaves trade at full risk", !disabled.enabled && disabled.action === "full");

const strongAbsorption = scoreAuctionConfirmation({
  config: baseConfig,
  signal: { side: "buy", kind: "bounce", level: { price: 100, touches: 3 } },
  signalCandle: bar(21, 101, 102, 98.8, 101.4, 160),
  recentCandles: recent,
  entryPrice: 101.6,
  targetPoints: 10,
  zonePoints: 3,
  breakoutBufferPoints: 2,
});
check("strong absorption bounce gets full risk",
  strongAbsorption.action === "full" && strongAbsorption.score >= 55,
  `score=${strongAbsorption.score} action=${strongAbsorption.action}`);

const marginalBreakout = scoreAuctionConfirmation({
  config: baseConfig,
  signal: { side: "buy", kind: "breakout", level: { price: 100, touches: 3 } },
  signalCandle: bar(21, 99.8, 101, 99.4, 100.3, 90),
  recentCandles: recent,
  entryPrice: 100.4,
  targetPoints: 10,
  zonePoints: 3,
  breakoutBufferPoints: 2,
});
check("marginal breakout is reduced risk, not blocked",
  marginalBreakout.action === "reduce" && marginalBreakout.riskMultiplier === 0.5,
  `score=${marginalBreakout.score} action=${marginalBreakout.action}`);

const failedBreakout = scoreAuctionConfirmation({
  config: baseConfig,
  signal: { side: "buy", kind: "breakout", level: { price: 100, touches: 3 } },
  signalCandle: bar(21, 100.4, 100.5, 98.8, 99.6, 50),
  recentCandles: recent,
  entryPrice: 99.7,
  targetPoints: 10,
  zonePoints: 3,
  breakoutBufferPoints: 2,
});
check("failed acceptance blocks the trade",
  failedBreakout.action === "block" && failedBreakout.score < 32,
  `score=${failedBreakout.score} action=${failedBreakout.action}`);

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
