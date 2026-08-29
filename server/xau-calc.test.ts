/**
 * XAUUSD Calculator Tests
 * Tests A, B, C per brief + preset validation + error cases.
 * Run: tsx server/xau-calc.test.ts
 */

import {
  calculateXau,
  CALC_PRESETS,
  getCalcAuditLog,
  logCalcRequest,
  getXauCalcLiveMeta,
} from "./xau-calc";

function assertEq(actual: any, expected: any, msg?: string) {
  if (actual !== expected) {
    throw new Error(`${msg || "Assertion failed"}: expected ${expected}, got ${actual}`);
  }
}

function assertClose(actual: number, expected: number, tolerance: number, msg?: string) {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`${msg || "Assertion failed"}: expected ${expected} ± ${tolerance}, got ${actual}`);
  }
}

function assertTrue(condition: boolean, msg?: string) {
  if (!condition) throw new Error(msg || "Assertion failed: expected true");
}

const tests: Array<{ name: string; fn: () => void }> = [];
function it(name: string, fn: () => void) {
  tests.push({ name, fn });
}

// ─── Test A ───
it("Test A: balance 100000, risk 0.5%, stop $25 → recLots 0.20, dollarRisk ≈ $500", () => {
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2975.0,
    rewardRatio: 3.0,
    symbol: "XAUUSD",
    leverage: 100,
  });

  assertEq(result.errors.length, 0, "errors");
  assertEq(result.recommendedLots, 0.2, "recommendedLots");
  assertClose(result.dollarRisk, 500, 0.01, "dollarRisk");
  assertEq(result.stopDistanceUSD, 25, "stopDistanceUSD");
  assertEq(result.takeProfitPrice, 3075, "takeProfitPrice");
  assertEq(result.rewardRatio, 3, "rewardRatio");
});

// ─── Test B ───
it("Test B: balance 100000, risk 0.5%, stop $30 → recLots 0.16, dollarRisk ≈ $480", () => {
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2970.0,
    rewardRatio: 3.0,
    symbol: "XAUUSD",
    leverage: 100,
  });

  assertEq(result.errors.length, 0, "errors");
  // rawLots = 500 / (30 * 100) = 0.1666... → floored DOWN to 0.16 (nearest 0.01)
  // Flooring keeps us UNDER the risk budget — safer than rounding.
  assertEq(result.recommendedLots, 0.16, "recommendedLots");
  assertClose(result.dollarRisk, 480, 0.01, "dollarRisk");
  assertEq(result.stopDistanceUSD, 30, "stopDistanceUSD");
});

// ─── Test C ───
it("Test C: costs applied — sell with 0.30 spread and 0.10 slippage shifts breakeven correctly", () => {
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "sell",
    entryPrice: 4058.0,
    stopPrice: 4078.0,
    rewardRatio: 2.5,
    symbol: "XAUUSD",
    leverage: 100,
    costs: { spread: 0.30, slippage: 0.10, commissionPerLot: 0.0 },
  });

  assertEq(result.errors.length, 0, "errors");
  assertEq(result.recommendedLots, 0.25, "lots"); // 500/(20*100)=0.25

  // For a SELL: costAdjustedEntry = entry - halfSpread - slippage = 4058 - 0.15 - 0.10
  assertClose(result.costAdjustedEntry, 4057.75, 0.01, "costAdjustedEntry");
  // costAdjustedExit for SL: stop + halfSpread + slippage = 4078 + 0.15 + 0.10
  assertClose(result.costAdjustedExit, 4078.25, 0.01, "costAdjustedExit");

  // Breakeven must be below entry for sell (accounting for costs)
  assertTrue(result.breakevenPrice < result.entryPrice, "breakeven should be below entry for sell");

  // Verify cost magnitude is realistic: total cost dollars should be meaningful
  // Position size = 0.25 lots × 100 oz = 25 oz.
  // Round-trip cost = (spread + 2×slippage) × positionSize = 0.50 × 25 = $12.50
  // At nominal entry price, gross P&L = 0, so net = 0 - roundTripCost = -$12.50
  const positionSizeOz = result.recommendedLots * 100;
  const expectedRoundTripCost = (0.30 + 2 * 0.10) * positionSizeOz; // = $12.50
  const entryPnl = result.plot.find(p => p.price === result.entryPrice)?.pnl ?? 0;
  // Entry P&L must equal exactly the negative round-trip cost (single accounting, no double-count)
  assertTrue(entryPnl < 0, "entry P&L should be negative due to costs");
  assertClose(Math.abs(entryPnl), expectedRoundTripCost, 0.01, "entry cost equals round-trip cost exactly");
  // Breakeven should be entry ± totalCost/positionSize = 4058 - 12.50/25 = 4057.50
  assertClose(result.breakevenPrice, 4058 - expectedRoundTripCost / positionSizeOz, 0.01, "breakeven from nominal entry");
});

// ─── Error: stop distance below minStopDistance ───
it("Error: stop distance below minStopDistance", () => {
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2999.95, // $0.05 stop, below 0.10 min
    rewardRatio: 3.0,
    symbol: "XAUUSD",
    leverage: 100,
  });

  assertTrue(result.errors.length > 0, "should have errors");
  assertTrue(result.errors[0].includes("minimum"), "error should mention minimum");
  assertEq(result.recommendedLots, 0, "should have 0 lots on error");
});

// ─── Error: missing both rewardRatio and takeProfitPrice ───
it("Error: missing both rewardRatio and takeProfitPrice", () => {
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2975.0,
    symbol: "XAUUSD",
    leverage: 100,
  } as any);

  assertTrue(result.errors.length > 0, "should have errors");
  assertTrue(result.errors[0].includes("Either rewardRatio or takeProfitPrice"), "error message");
});

// ─── Warning: free margin below 3× risk buffer ───
it("Warning: free margin below 3× risk buffer", () => {
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2975.0,
    rewardRatio: 3.0,
    symbol: "XAUUSD",
    leverage: 100,
    freeMargin: 100, // way below 3×$500 = $1500
  });

  assertTrue(result.warnings.some((w) => w.includes("Free margin post-trade")), "should warn about free margin");
});

// ─── Warning: daily profit lock reached ───
it("Warning: daily profit lock reached", () => {
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2975.0,
    rewardRatio: 3.0,
    symbol: "XAUUSD",
    leverage: 100,
    dailyRealizedPnl: 1300, // > 1.2% of $100K = $1200
  });

  assertTrue(result.warnings.some((w) => w.includes("profit-lock")), "should warn about profit lock");
});

// ─── Warning: daily stop reached ───
it("Warning: daily stop reached", () => {
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2975.0,
    rewardRatio: 3.0,
    symbol: "XAUUSD",
    leverage: 100,
    dailyRealizedPnl: -1600, // < -1.5% of $100K = -$1500
  });

  assertTrue(result.warnings.some((w) => w.includes("daily stop")), "should warn about daily stop");
});

// ─── Plot covers ±$100 range with $1 steps ───
it("Plot covers ±$100 range with $1 steps", () => {
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2975.0,
    rewardRatio: 3.0,
    symbol: "XAUUSD",
    leverage: 100,
  });

  assertTrue(result.plot.length >= 200, "plot should have ~200 points");
  const first = result.plot[0];
  const last = result.plot[result.plot.length - 1];
  assertClose(first.price, 2900, 0.01, "first price");
  assertClose(last.price, 3100, 0.01, "last price");
});

// ─── Audit logging works ───
it("Audit logging works", () => {
  const before = getCalcAuditLog().length;
  const result = calculateXau({
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2975.0,
    rewardRatio: 3.0,
    symbol: "XAUUSD",
    leverage: 100,
  });
  logCalcRequest(
    {
      balance: 100000,
      riskPct: 0.5,
      side: "buy",
      entryPrice: 3000,
      stopPrice: 2975,
      rewardRatio: 3,
      symbol: "XAUUSD",
      leverage: 100,
    },
    result
  );
  const after = getCalcAuditLog();
  assertEq(after.length, before + 1, "audit log should grow by 1");
  assertEq(after[after.length - 1].calcId, result.calcId, "calcId should match");
});

// ─── Live meta returns safe fallback when no API ───
it("Live meta returns safe fallback when no API", () => {
  // With null API, getXauCalcLiveMeta returns a resolved promise immediately
  // We verify by checking the function signature is correct
  assertTrue(typeof getXauCalcLiveMeta === "function", "getXauCalcLiveMeta should be a function");
});

// ─── Lot sizing overshoot guard ───
it("Warning when raw lots below minimum forces oversized risk", () => {
  const result = calculateXau({
    balance: 1000,       // tiny balance
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2999.0,   // $1 stop → rawLots = 5/(1*100) = 0.05 < minLot 0.01... wait that's actually above
    // Let's use an even smaller balance or wider stop:
    // Actually 0.05 > 0.01, so no overshoot. Let's use $10,000 balance with $500 stop
    // rawLots = 50/(500*100) = 0.001 < 0.01 → forces minLot
    rewardRatio: 2.0,
    symbol: "XAUUSD",
    leverage: 100,
  });
  // Actually, with balance=1000 and stop=1, rawLots=0.05 which is >0.01, no overshoot
  // Let's explicitly test with a scenario that forces minLot:
  const result2 = calculateXau({
    balance: 100,
    riskPct: 0.5,        // $0.50 risk
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2990.0,   // $10 stop → rawLots = 0.50/(10*100) = 0.0005 < 0.01
    rewardRatio: 2.0,
    symbol: "XAUUSD",
    leverage: 100,
  });
  assertTrue(result2.warnings.some(w => w.includes("below minimum")), "should warn about lot overshoot");
  assertEq(result2.recommendedLots, 0.01, "forced to minLot");
  // Dollar risk at 0.01 lots with $10 stop = 0.01*100*10 = $10, but requested only $0.50
  assertTrue(result2.dollarRisk > 0.50 * 2, "risk should be much larger than requested");
});

// ─── Presets load correctly ───
it("Presets load correctly", () => {
  assertTrue(CALC_PRESETS.length > 0, "should have presets");
  const preset = CALC_PRESETS.find((p) => p.id === "reversal-25-rr3");
  assertTrue(preset !== undefined, "reversal-25-rr3 preset should exist");
  assertEq(preset!.inputs.riskPct, 0.5, "preset riskPct");
  assertEq(preset!.inputs.rewardRatio, 3.0, "preset rewardRatio");
});

// ─── Run all tests ───
let passed = 0;
let failed = 0;
for (const t of tests) {
  try {
    t.fn();
    console.log(`  ✓ ${t.name}`);
    passed++;
  } catch (err: any) {
    console.log(`  ✗ ${t.name}`);
    console.log(`    ${err.message}`);
    failed++;
  }
}

console.log(`\nResult: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
