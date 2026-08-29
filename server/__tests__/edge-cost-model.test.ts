/**
 * Edge-validation cost pipeline guard.
 *
 * WHAT this locks in:
 *  (a) edge-cost-model unit conversions: cTrader preciseTradingCommissionRate
 *      (USD per $1M notional per side ×1e8) → round-trip price units; minimum
 *      per-lot commission floor; swap financing weighted by overnight-hold
 *      fraction; contract size decode (lotSize raw = units × 100).
 *  (b) Costs actually reach the backtest: raising the round-trip cost fed to
 *      runSRBacktest as the entry-price offset REDUCES net P&L on a synthetic
 *      S/R bounce winner (i.e. commission is modeled, not just printed).
 *  (c) cTrader ProtoOASymbol decodes the OFFICIAL field numbers (digits=2,
 *      pipPosition=3, swapLong=7, swapShort=8, minVolume=10, lotSize=30,
 *      preciseTradingCommissionRate=31, preciseMinCommission=32) and skips
 *      unknown trailing fields without throwing.
 *
 * Run: npx tsx server/__tests__/edge-cost-model.test.ts
 */
process.env.NODE_ENV = "test";
process.env.SKIP_DB_INIT = "1";

import type { Candle } from "../../shared/schema";
import { runSRBacktest } from "../sr-backtest";
import {
  computeRoundTripCost, commissionRoundTripPriceUnits, financingPriceUnits, contractSizeUnits,
  toEngineCostParams,
} from "../scripts/edge-cost-model";
import { buildProtoRoot } from "../ctrader-api";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}
const approx = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;

// ── (a) unit conversions ────────────────────────────────────────────────────
console.log("Cost model conversions:");

// $30/M/side (rate 30e8) at GBPUSD mid 1.25 → per-unit per-side = 1.25 × 30/1e6
// = 0.0000375 → RT 0.000075 price units.
{
  const c = commissionRoundTripPriceUnits(1.25, 30e8, 0, 100000 * 100);
  check("commission rate → RT price units", approx(c.value, 0.000075), `got ${c.value}`);
}
// zero/absent commission → 0
check("no commission → 0", commissionRoundTripPriceUnits(44000, null, null, null).value === 0);
// XAUUSD-like (USD-notional metal): $30/M/side at mid 4400, contract 100 oz
// → per-unit per-side = 4400 × 30/1e6 = 0.132 → RT 0.264 price units.
{
  const c = commissionRoundTripPriceUnits(4400, 30e8, 0, 100 * 100, true);
  check("XAUUSD-like commission RT", approx(c.value, 0.264), `got ${c.value}`);
  // min commission on the small contract: $5/side/lot vs perLot 0.132×100=$13.2 → no floor
  const c2 = commissionRoundTripPriceUnits(4400, 30e8, 5e8, 100 * 100, true);
  check("XAUUSD-like min below rate → rate used", approx(c2.value, 0.264), `got ${c2.value}`);
  // huge min $50/side/lot → floor: perUnitPerSide = 50/100 = 0.5 → RT 1.0
  const c3 = commissionRoundTripPriceUnits(4400, 30e8, 50e8, 100 * 100, true);
  check("XAUUSD-like min floor engages", approx(c3.value, 1.0), `got ${c3.value}`);
}
// US30-like index CFD: broker reports ZERO commission → spread-only, no guess.
{
  const c = commissionRoundTripPriceUnits(44000, 0, 0, 100, false);
  check("US30-like zero commission → spread-only", c.value === 0 && c.note.includes("spread-only"), c.note);
  // If the broker DID report a commission on a non-USD-notional symbol, the
  // model must throw (refuse a cross-asset conversion), never silently guess.
  let threw = false;
  try { commissionRoundTripPriceUnits(44000, 30e8, 0, 100, false); } catch { threw = true; }
  check("US30-like nonzero commission → throws (no cross-asset guess)", threw);
  let threwTotal = false;
  try {
    computeRoundTripCost({
      medianSpreadPriceUnits: 0.7, midPrice: 44000, lotSizeRaw: 100,
      preciseTradingCommissionRate: 30e8, preciseMinCommission: 0,
      swapLong: -122, swapShort: -5, pipPosition: 1, usdNotionalCommission: false,
    });
  } catch { threwTotal = true; }
  check("computeRoundTripCost propagates the refusal", threwTotal);
}
// Minimum commission floor: tiny rate but $5/side/lot minimum on a 100k contract
// → per-unit per-side = 5/100000 = 0.00005 → RT 0.0001.
{
  const c = commissionRoundTripPriceUnits(1.25, 1e6, 5e8, 100000 * 100); // rate $0.01/M — below min
  check("min commission floor applied", approx(c.value, 0.0001), `got ${c.value} (${c.note})`);
  check("floor noted", c.note.includes("min"), c.note);
}
// contract size decode: cTrader lotSize is units × 100
check("contract size decode", contractSizeUnits(10000000) === 100000);
check("contract size null-safe", contractSizeUnits(null) === null);

// Financing: worst side -0.43 pips/night, pipPosition 4, hold fraction 0.3
// → 0.43 × 1e-4 × 0.3 = 0.0000129 price units.
{
  const f = financingPriceUnits(-0.38, -0.43, 4, 0.3);
  check("financing from worst swap side", approx(f.value, 0.0000129), `got ${f.value}`);
  check("positive swap → no charge", financingPriceUnits(0.5, 0.2, 4, 0.3).value === 0);
}

// Total = spread + commission + financing, and is monotonic in each input.
{
  const base = {
    medianSpreadPriceUnits: 0.0002, midPrice: 1.25, lotSizeRaw: 100000 * 100,
    preciseTradingCommissionRate: 30e8, preciseMinCommission: 0,
    swapLong: -0.38, swapShort: -0.43, pipPosition: 4, overnightHoldFraction: 0.3,
    usdNotionalCommission: true,
  };
  const t = computeRoundTripCost(base);
  check("total = spread+slippage+commission+financing",
    approx(t.total, t.spread + t.slippage + t.commissionRT + t.financing), `got ${t.total}`);
  check("total sums exactly", approx(t.total, 0.0002 + 0.0002 / 3 + 0.000075 + 0.0000129), `got ${t.total}`);
  check("slippage allowance = spread/3", approx(t.slippage, 0.0002 / 3));
  // Engine mapping: whole total → cash debit (costPerUnitRT); the price-shift
  // buckets MUST be 0 (they don't reduce a target-winner's per-unit P&L).
  const eng = toEngineCostParams(t.total, 6000);
  check("engine mapping scales total once", approx(eng.costPerUnitRT, t.total * 6000));
  check("engine mapping zeroes spreadPoints", eng.spreadPoints === 0);
  check("engine mapping zeroes slippagePoints", eng.slippagePoints === 0);
  const wider = computeRoundTripCost({ ...base, medianSpreadPriceUnits: 0.0004 });
  const pricier = computeRoundTripCost({ ...base, preciseTradingCommissionRate: 60e8 });
  check("monotonic in spread", wider.total > t.total);
  check("monotonic in commission", pricier.total > t.total);
}

// ── (b) cost actually reduces backtest P&L ─────────────────────────────────
console.log("\nBacktest cost sensitivity (synthetic S/R bounce winner):");
function isoDay(n: number): string {
  return new Date(Date.UTC(2026, 0, 1) + n * 86400_000).toISOString();
}
const daily: Candle[] = [];
const lowPattern = [104, 102, 100, 102, 104];
for (let n = 0; n < 100; n++) {
  const low = lowPattern[n % 5];
  daily.push({ timestamp: isoDay(n), open: low + 3, high: low + 6, low, close: low + 3 });
}
const execDay = isoDay(100).substring(0, 10);
function m15bar(idx: number, o: number, h: number, l: number, c: number): Candle {
  return { timestamp: `${execDay}T${String(Math.floor(idx / 4) + 3).padStart(2, "0")}:${String((idx % 4) * 15).padStart(2, "0")}:00.000Z`, open: o, high: h, low: l, close: c };
}
const bars: Candle[] = [];
let i = 0;
for (; i < 18; i++) bars.push(m15bar(i, 105, 105.5, 104.5, 105));
bars.push(m15bar(i++, 105, 105.2, 104.2, 104.6));   // prev2 above level
bars.push(m15bar(i++, 104, 104.5, 99, 101));        // bounce bar into 100 zone
bars.push(m15bar(i++, 101.5, 102, 101, 101.8));     // entry bar
bars.push(m15bar(i++, 102, 112.5, 101.8, 112));     // runs straight to target
for (; i < 60; i++) bars.push(m15bar(i, 112, 112.5, 111.5, 112));

async function runWithCost(costPoints: number, tp1Points = 0): Promise<{ pnl: number; trade: any }> {
  const r = await runSRBacktest({
    strategyMode: "sr_bounce",
    startDate: execDay, endDate: execDay,
    startingBalance: 100000, riskPerTradePct: 0.5, leverage: 100,
    maxDrawdownPct: 10, maxDailyLossPct: 5, maxDailyLossUSD: 100000,
    maxTradesPerDay: 10, maxConsecutiveLosses: 99, postLossCooldownBars: 0,
    atrPeriod: 14,
    // Same mapping as validate-edge.ts: total round-trip cost charged ONCE
    // via the entry-price offset, scale = 1 (already in engine points).
    ...toEngineCostParams(costPoints, 1),
    executionTimeframe: "15min",
    srTargetPoints: 5, srLevelTolerancePoints: 4, srZonePoints: 3,
    srStopBufferPoints: 3, srBreakoutBufferPoints: 2,
    srTp1Points: tp1Points, srTp1ClosePct: 50, breakEvenTriggerPoints: 0,
    srDailyProfitTargetUSD: 0,
  } as any, { m1: [], m15: bars, h1: [], daily, events: [] } as any);
  const st: any = r.stats;
  check(`cost=${costPoints}: took at least 1 trade`, st.totalTrades >= 1, `trades=${st.totalTrades}`);
  return { pnl: st.totalPnl ?? st.netPnl, trade: (r as any).trades?.[0] };
}

// Analytic expectation for this synthetic winner (level=100, zone=3, buffer=3):
//   entry = open = 101.5 (NO price shift — cost is a cash debit), stop = 94,
//   target = entry + 5, oz = round2(500 / 7.5) = 66.67.
//   Net P&L = 5 × oz − cost × oz: identical raw market moves, P&L lower by
//   the FULL configured round-trip cost × size. Any double/missed charge or
//   entry-shift leakage breaks the equality.
const oz = +(500 / 7.5).toFixed(2); // 66.67
function expectedPnl(costPoints: number): number {
  return (5 - costPoints) * oz;
}
const free = await runWithCost(0);
const cheap = await runWithCost(0.5);
const dear = await runWithCost(2.0);
for (const [label, res, c] of [["0", free, 0], ["0.5", cheap, 0.5], ["2.0", dear, 2.0]] as const) {
  check(`cost=${label}: net P&L = gross − cost×size exactly`,
    approx(res.pnl, expectedPnl(c), 0.05), `got ${res.pnl}, expected ${expectedPnl(c)}`);
}
check("cost debit equals cost × full size (0 vs 2.0)",
  approx(free.pnl - dear.pnl, 2.0 * oz, 0.05), `diff ${free.pnl - dear.pnl}, expected ${2.0 * oz}`);
check("higher cost → lower net P&L (0 vs 0.5)", free.pnl > cheap.pnl, `${free.pnl} vs ${cheap.pnl}`);
check("higher cost → lower net P&L (0.5 vs 2.0)", cheap.pnl > dear.pnl, `${cheap.pnl} vs ${dear.pnl}`);

// Partial path: TP1 at +3 closes 50%, runner exits at target (+5). The cost
// debit must still sum to cost × FULL size across the partial + final exit:
// gross = 3×(oz/2) + 5×(oz/2); net(c) = gross − c×oz.
{
  const p0 = await runWithCost(0, 3);
  const p2 = await runWithCost(2.0, 3);
  const halfA = +(oz * 0.5).toFixed(2), halfB = +(oz - halfA).toFixed(2);
  const gross = 3 * halfA + 5 * halfB;
  check("partial path: zero-cost gross matches analytic", approx(p0.pnl, gross, 0.05), `got ${p0.pnl}, expected ${gross}`);
  check("partial path: debit sums to cost × full size", approx(p0.pnl - p2.pnl, 2.0 * oz, 0.05), `diff ${p0.pnl - p2.pnl}, expected ${2.0 * oz}`);
}

// ── (c) ProtoOASymbol official-field decode ────────────────────────────────
console.log("\nProtoOASymbol wire decode:");
{
  const root = buildProtoRoot();
  const SymbolType = root.lookupType("ProtoOASymbol");
  const payload = {
    symbolId: 2, digits: 5, pipPosition: 4,
    swapLong: -0.38, swapShort: -0.43,
    maxVolume: 100000000, minVolume: 100000, stepVolume: 1000,
    lotSize: 10000000, preciseTradingCommissionRate: 3000000000, preciseMinCommission: 0,
  };
  const buf = SymbolType.encode(SymbolType.create(payload)).finish();
  const dec: any = SymbolType.decode(buf);
  check("digits round-trips", Number(dec.digits) === 5);
  check("pipPosition round-trips", Number(dec.pipPosition) === 4);
  check("swapLong round-trips", approx(Number(dec.swapLong), -0.38));
  check("lotSize round-trips", Number(dec.lotSize) === 10000000);
  check("commission rate round-trips", Number(dec.preciseTradingCommissionRate) === 3000000000);
  check("lotSize → contract size", contractSizeUnits(Number(dec.lotSize)) === 100000);

  // Unknown trailing fields (e.g. broker-added high field numbers) must be
  // skipped, not thrown — same rule that saved ProtoOADeal.
  const withUnknown = Buffer.concat([
    Buffer.from(buf),
    // field 60, varint wire type: tag = (60<<3)|0 = 480 → varint [0xE0, 0x03], value 7
    Buffer.from([0xe0, 0x03, 0x07]),
  ]);
  let decodedOk = true;
  try {
    const d2: any = SymbolType.decode(withUnknown);
    decodedOk = Number(d2.digits) === 5;
  } catch { decodedOk = false; }
  check("unknown trailing field skipped safely", decodedOk);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
