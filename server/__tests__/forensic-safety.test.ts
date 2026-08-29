/**
 * Regression tests for the failure modes found in the live-trading audit.
 * Run: npx tsx server/__tests__/forensic-safety.test.ts
 */
import { inEntryWindow, isBearishRejection, isBullishRejection, isXauMarketClosed, isXauMarketOpen } from "../filters";
import { detectRapidDisplacementSignal, detectStructureReversalSignal, type SRLevel } from "../sr-backtest";
import { classifyParamChange } from "../param-safety";
import { liveEquity, resolveEffectiveRiskPct } from "../trading-safety";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, details = ""): void {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${details ? ` — ${details}` : ""}`);
  }
}

const unsafePostLoss = resolveEffectiveRiskPct({
  riskPerTradePct: 0.75,
  reducedRiskPerTradePct: 5,
  reduceSizeAfterLoss: true,
}, 1);
check(
  "post-loss risk escalation is rejected",
  !unsafePostLoss.ok && unsafePostLoss.reason.includes("exceeds base risk"),
);

const safePostLoss = resolveEffectiveRiskPct({
  riskPerTradePct: 0.75,
  reducedRiskPerTradePct: 0.5,
  reduceSizeAfterLoss: true,
}, 2);
check("valid post-loss risk is reduced", safePostLoss.ok && safePostLoss.riskPct === 0.5);

const noLoss = resolveEffectiveRiskPct({
  riskPerTradePct: 0.75,
  reducedRiskPerTradePct: 5,
  reduceSizeAfterLoss: true,
}, 0);
check("invalid reduced-risk value does not alter pre-loss base risk", noLoss.ok && noLoss.riskPct === 0.75);

check(
  "broker balance is never double-counted with reporting P&L",
  liveEquity(95743.29, 100000, -125.03) === 95743.29,
);
check(
  "equity falls back to starting balance plus P&L only without broker balance",
  liveEquity(0, 100000, -125.03) === 99874.97,
);

check(
  "New York entry window starts at New York open",
  inEntryWindow("2026-08-24T13:00:00.000Z", "NewYork", 2)
    && !inEntryWindow("2026-08-24T07:00:00.000Z", "NewYork", 2),
);
check(
  "London entry window still covers 07:00-09:00 UTC",
  inEntryWindow("2026-08-24T07:00:00.000Z", "London", 2)
    && inEntryWindow("2026-08-24T08:59:00.000Z", "London", 2)
    && !inEntryWindow("2026-08-24T09:00:00.000Z", "London", 2),
);
check("XAUUSD is closed all Saturday", isXauMarketClosed("2026-08-29T12:00:00.000Z"));
check("XAUUSD is closed after Friday 22:00 UTC", isXauMarketClosed("2026-08-28T22:00:00.000Z"));
check("XAUUSD is closed before Sunday 22:00 UTC", isXauMarketClosed("2026-08-30T21:59:00.000Z"));
check("XAUUSD reopens from Sunday 22:00 UTC", isXauMarketOpen("2026-08-30T22:00:00.000Z"));
check("enabling S/R reversal entries is treated as loosening", classifyParamChange("srReversalEnabled", false, true) === "loosening");
check("enabling S/R displacement entries is treated as loosening", classifyParamChange("srDisplacementEnabled", false, true) === "loosening");
check("lowering displacement threshold is treated as loosening", classifyParamChange("srDisplacementThresholdAtr", 2, 1) === "loosening");

const doji = { timestamp: "2026-08-24T10:00:00.000Z", open: 100, high: 102, low: 95, close: 100 };
const bullish = { timestamp: "2026-08-24T10:00:00.000Z", open: 100, high: 101, low: 95, close: 101 };
const bearish = { timestamp: "2026-08-24T10:00:00.000Z", open: 101, high: 106, low: 100, close: 100 };
check("doji wick cannot authorize a bullish range entry", !isBullishRejection(doji, 0.35));
check("doji wick cannot authorize a bearish range entry", !isBearishRejection(doji, 0.35));
check("directional bullish rejection remains eligible", isBullishRejection(bullish, 0.35));
check("directional bearish rejection remains eligible", isBearishRejection(bearish, 0.35));

function m15(minute: number, open: number, high: number, low: number, close: number) {
  return { timestamp: new Date(Date.UTC(2026, 7, 24, 8, minute)).toISOString(), open, high, low, close };
}

const support: SRLevel = { price: 100, touches: 3 };
const bullishShift = detectStructureReversalSignal([
  m15(0, 105, 106, 103, 104),
  m15(15, 104, 105, 101, 102),
  m15(30, 102, 103, 98, 99),
  m15(45, 99, 101, 99.2, 100.5),
  m15(60, 100.5, 104, 100.4, 103.5),
], support, 3, 2);
check(
  "bullish structure reversal is detected after failed support break",
  bullishShift?.side === "buy" && bullishShift.kind === "reversal" && bullishShift.stopAnchor === 98,
  JSON.stringify(bullishShift),
);

const resistance: SRLevel = { price: 100, touches: 3 };
const bearishShift = detectStructureReversalSignal([
  m15(0, 95, 97, 94, 96),
  m15(15, 96, 99, 95, 98),
  m15(30, 98, 102, 97, 101),
  m15(45, 101, 100.8, 98.5, 99.4),
  m15(60, 99.4, 99.6, 95, 96),
], resistance, 3, 2);
check(
  "bearish structure reversal is detected after failed resistance break",
  bearishShift?.side === "sell" && bearishShift.kind === "reversal" && bearishShift.stopAnchor === 102,
  JSON.stringify(bearishShift),
);

const bearishDisplacement = detectRapidDisplacementSignal([
  m15(0, 112, 113, 111, 112),
  m15(15, 112, 112.5, 108, 109),
  m15(30, 109, 109.5, 103, 104),
  m15(45, 104, 104.5, 96, 97),
], support, 5, 2, 2);
check(
  "bearish rapid displacement is detected through support",
  bearishDisplacement?.side === "sell" && bearishDisplacement.kind === "displacement",
  JSON.stringify(bearishDisplacement),
);

const bullishDisplacement = detectRapidDisplacementSignal([
  m15(0, 88, 89, 87, 88),
  m15(15, 88, 92, 87.5, 91),
  m15(30, 91, 97, 90.5, 96),
  m15(45, 96, 104, 95.5, 103),
], resistance, 5, 2, 2);
check(
  "bullish rapid displacement is detected through resistance",
  bullishDisplacement?.side === "buy" && bullishDisplacement.kind === "displacement",
  JSON.stringify(bullishDisplacement),
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
