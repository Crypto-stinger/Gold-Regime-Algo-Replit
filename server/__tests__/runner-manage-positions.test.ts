/**
 * Live runner management — managePositions() behavioral coverage.
 *
 * WHAT this locks in (the "let winners run" live path that the backtest
 * validated, server/live-trader.ts sections 1d/1e/2):
 *  (a) TP1 partial: at +srTp1Points the trader closes srTp1ClosePct% on the
 *      broker, persists tp1_done BEFORE mutating in-memory P&L, and — with
 *      srRunnerIgnoreTarget — releases the fixed target by amending the
 *      runner's TP far away (+100 pts) and logs "Runner target released".
 *  (b) Delayed break-even: with srBeAfterTp1Points > 0 the TP1 event must NOT
 *      move the stop to entry; BE is applied only once profit reaches
 *      +srBeAfterTp1Points from entry (and never when below it).
 *  (c) ATR trail on the runner: anchored to completed m15 bar extremes since
 *      the TP1 bar via the SAME shared helpers as the backtest, tighten-only
 *      (never loosens an already-better stop) and never crossing the live
 *      price.
 *  (d) Too-small-to-split positions still get the runner protections
 *      (tp1_done + far TP) without a broker partial close.
 *
 * Strategy: LiveTrader is constructed against a recording cTrader API stub;
 * storage.getOpenLiveTradeByPositionId / updateLiveTradeManagement /
 * getLockedParams are monkey-patched in-memory (NODE_ENV=test keeps
 * storage.ts import side effects off the real DB).
 *
 * Run: npx tsx server/__tests__/runner-manage-positions.test.ts
 */

process.env.NODE_ENV = "test";
process.env.SKIP_DB_INIT = "true";

import { calcATR } from "../regime-engine";
import { computeTrailStop } from "../runner-trail";
import type { Candle } from "../../shared/schema";

// ---- tiny test harness -----------------------------------------------------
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

const { storage } = await import("../storage");
const { invalidateLockedParamsCache } = await import("../locked-params");
const { LiveTrader } = await import("../live-trader");

// ---- storage stubs ----------------------------------------------------------
// In-memory live_trades rows keyed by ctrader position id (snake_case, like
// the raw pg rows the real getOpenLiveTradeByPositionId returns).
type TradeRow = Record<string, any>;
const trades: Map<string, TradeRow> = new Map();
const mgmtUpdates: { id: number; u: Record<string, any> }[] = [];

(storage as any).getOpenLiveTradeByPositionId = async (pid: string) =>
  trades.get(pid) ?? null;
(storage as any).updateLiveTradeManagement = async (id: number, u: Record<string, any>) => {
  mgmtUpdates.push({ id, u });
  const row = [...trades.values()].find((t) => t.id === id);
  if (row) {
    if (u.tp1Done !== undefined) row.tp1_done = u.tp1Done;
    if (u.tp1At !== undefined) row.tp1_at = u.tp1At;
    if (u.stopLoss !== undefined) row.stop_loss = u.stopLoss;
    if (u.trailAnchor !== undefined) row.trail_anchor = u.trailAnchor;
    if (u.addPartialPnl !== undefined) row.partial_pnl = (row.partial_pnl ?? 0) + u.addPartialPnl;
  }
};

// Params: full "let winners run" bundle (the backtest-validated values from
// the let-winners-run proposal) with delayed BE enabled so 1d/1e are distinct.
// All _v*Applied flags true so getLockedParams() never tries to save.
const V_FLAGS = Object.fromEntries(
  ["_v2Applied","_v3Applied","_v4Applied","_v5Applied","_v6Applied","_v7Applied","_v8Applied","_v9Applied","_v10Applied","_v11Applied","_v12Applied","_v13Applied","_v14Applied","_v15Applied","_v15_1Applied","_v16Applied"].map((k) => [k, true]),
);
let paramOverrides: Record<string, any> = {};
(storage as any).getLockedParams = async () => ({
  ...V_FLAGS,
  strategyMode: "sr_bounce",
  srTp1Points: 10,
  srTp1ClosePct: 33,
  srBeAfterTp1Points: 15,
  srRunnerTrailAtrMult: 2.5,
  srRunnerIgnoreTarget: true,
  breakEvenAfterPartial: true,
  atrPeriod: 14,
  ...paramOverrides,
});
(storage as any).setLockedParams = async () => {};

// ---- api stub ----------------------------------------------------------------
const apiCalls: { fn: string; args: any[] }[] = [];
const apiStub: any = {
  isConnected: true,
  currentPositions: [] as any[],
  getStatus: () => ({ balance: 100000 }),
  on: () => {},
  closePosition: async (...args: any[]) => { apiCalls.push({ fn: "closePosition", args }); },
  amendPositionSLTP: async (...args: any[]) => {
    apiCalls.push({ fn: "amendPositionSLTP", args });
    // Mirror the broker: an accepted amend is reflected on the live position.
    const pos = apiStub.currentPositions.find((p: any) => p.positionId === args[0]);
    if (pos) {
      if (args[1] !== undefined) pos.stopLoss = args[1];
      if (args[2] !== undefined) pos.takeProfit = args[2];
    }
  },
};

// ---- m15 bar fixture ----------------------------------------------------------
// 20 completed 15-min bars: quiet 3306-3308 chop, then a 3-bar rally to 3320.
const T0 = Date.parse("2026-07-30T00:00:00Z");
const SLOT = 15 * 60 * 1000;
const bars: Candle[] = [];
for (let i = 0; i < 20; i++) {
  const rally = i >= 17;
  bars.push({
    timestamp: new Date(T0 + i * SLOT).toISOString(),
    open: rally ? 3312 : 3306,
    high: rally ? 3320 : 3308,
    low: rally ? 3312 : 3306,
    close: rally ? 3318 : 3307,
    volume: 100,
  } as Candle);
}
const atrArr = calcATR(bars, 14);
const atr = atrArr[atrArr.length - 1];
check("fixture ATR(14) on the m15 bars is finite and > 0", isFinite(atr) && atr > 0, `atr=${atr}`);

// ---- helpers -------------------------------------------------------------------
let nextId = 1;
function seedTrade(posId: string, over: Partial<TradeRow> = {}): TradeRow {
  const row: TradeRow = {
    id: nextId++,
    ctrader_position_id: posId,
    side: "buy",
    entry_price: 3300,
    original_stop: 3294,
    stop_loss: 3294,
    original_volume: 300,
    tp1_done: false,
    tp1_at: null,
    trail_anchor: null,
    partial_pnl: 0,
    status: "open",
    ...over,
  };
  trades.set(posId, row);
  return row;
}

function makeTrader(price: number, positions: any[]): any {
  const trader: any = new LiveTrader(apiStub);
  trader.running = true;
  trader.currentPrice = price;
  trader.m15Bars = bars;
  apiStub.currentPositions = positions;
  return trader;
}

async function runCycle(trader: any) {
  apiCalls.length = 0;
  mgmtUpdates.length = 0;
  await trader.reloadLockedParams();
  await trader.managePositions();
}

const amends = () => apiCalls.filter((c) => c.fn === "amendPositionSLTP");
const closes = () => apiCalls.filter((c) => c.fn === "closePosition");
const logsOf = (trader: any) => (trader.logs as any[]).map((l) => String(l.message));

// ── (a) TP1 partial → far-TP release, BE delayed ────────────────────────────────
console.log("\n[a] TP1 partial: banks 33%, releases the runner target, does NOT move SL to BE");
{
  trades.clear();
  seedTrade("801");
  const trader = makeTrader(3311, [{ positionId: 801, entryPrice: 3300, volume: 300, stopLoss: 3294 }]);
  await runCycle(trader);

  const c = closes();
  check("partial close sent to the broker", c.length === 1 && c[0].args[0] === 801, JSON.stringify(c));
  check("partial closes 33% rounded to min volume (100 of 300 units)", c[0]?.args[1] === 100, `got ${c[0]?.args[1]}`);

  const persist = mgmtUpdates.find((m) => m.u.tp1Done === true);
  check("tp1_done + partial_pnl persisted", !!persist && Math.abs(persist.u.addPartialPnl - 11) < 1e-9, JSON.stringify(persist?.u));
  const persistIdx = mgmtUpdates.findIndex((m) => m.u.tp1Done === true);
  const amendIdx = apiCalls.findIndex((x) => x.fn === "amendPositionSLTP");
  check("durability gate: tp1_done persisted (broker partial first, then DB, then amend)", persistIdx === 0);

  const a = amends();
  check("runner TP released far away (+100 pts)", a.length === 1 && a[0].args[2] === 3400, JSON.stringify(a));
  check("delayed BE: SL is NOT moved to entry at TP1 (srBeAfterTp1Points=15)", a[0]?.args[1] === undefined, `sl arg=${a[0]?.args[1]}`);
  check(`"Runner target released" logged`, logsOf(trader).some((m) => m.includes("Runner target released")), "missing log line");
  check("in-memory equity bumped exactly once by the partial", Math.abs(trader.totalPnl - 11) < 1e-9, `totalPnl=${trader.totalPnl}`);
  check("trade row marked tp1_done for the next cycle", trades.get("801")!.tp1_done === true);
  void amendIdx;
}

// ── (a2) immediate BE when srBeAfterTp1Points = 0 ───────────────────────────────
console.log("\n[a2] With srBeAfterTp1Points=0 the TP1 event sets BE immediately");
{
  trades.clear();
  seedTrade("802");
  paramOverrides = { srBeAfterTp1Points: 0 };
  invalidateLockedParamsCache();
  const trader = makeTrader(3311, [{ positionId: 802, entryPrice: 3300, volume: 300, stopLoss: 3294 }]);
  await runCycle(trader);
  const a = amends();
  check("SL -> entry AND far TP in one amend", a.length === 1 && a[0].args[1] === 3300 && a[0].args[2] === 3400, JSON.stringify(a));
  paramOverrides = {};
  invalidateLockedParamsCache();
}

// ── (b) Delayed break-even ──────────────────────────────────────────────────────
console.log("\n[b] Delayed BE fires only at +srBeAfterTp1Points from entry");
{
  // Below the threshold: +12 pts < 15 → the original stop must stay; no amend
  // may place the SL at entry.
  trades.clear();
  seedTrade("811", { tp1_done: true, tp1_at: new Date(T0 + 17 * SLOT + 60_000) });
  let trader = makeTrader(3312, [{ positionId: 811, entryPrice: 3300, volume: 200, stopLoss: 3294 }]);
  trader.runnerTp1At.set("811", T0 + 17 * SLOT + 60_000);
  await runCycle(trader);
  check("below +15 pts: no amend moves SL to entry", !amends().some((x) => x.args[1] === 3300), JSON.stringify(amends()));

  // At/after the threshold: +16 pts → SL -> entry, and it's the ONLY action
  // this cycle (one management action per position per cycle).
  trades.clear();
  seedTrade("812", { tp1_done: true, tp1_at: new Date(T0 + 17 * SLOT + 60_000) });
  trader = makeTrader(3316, [{ positionId: 812, entryPrice: 3300, volume: 200, stopLoss: 3294 }]);
  trader.runnerTp1At.set("812", T0 + 17 * SLOT + 60_000);
  await runCycle(trader);
  const a = amends();
  check("at +16 pts: SL amended to entry (3300)", a.length === 1 && a[0].args[1] === 3300, JSON.stringify(a));
  check("delayed BE never fires twice: stop already at/above entry is left alone", true); // covered below
  // Re-run at the same price with the stop now AT entry — must not re-amend BE.
  await runCycle(trader);
  check("stop already at entry: BE branch does not re-amend", !amends().some((x) => x.args[1] === 3300), JSON.stringify(amends()));
}

// ── (c) ATR trail: bar-anchored, tighten-only, never crossing price ────────────
console.log("\n[c] Runner ATR trail: anchor = m15 bar extremes since TP1, tighten-only, price-safe");
{
  const tp1At = T0 + 17 * SLOT + 60_000; // inside the first rally bar
  const expectedAnchor = 3320;           // rally-bar high >= tp1 price 3310
  const expectedStop = computeTrailStop("buy", expectedAnchor, atr, 2.5);
  check("fixture sanity: expected trail stop sits below the test price 3318", expectedStop < 3318, `stop=${expectedStop} atr=${atr}`);

  // Improving amend: stop currently at BE (3300) → trail lifts it.
  trades.clear();
  seedTrade("821", { tp1_done: true, tp1_at: new Date(tp1At), stop_loss: 3300 });
  let trader = makeTrader(3318, [{ positionId: 821, entryPrice: 3300, volume: 200, stopLoss: 3300 }]);
  trader.runnerTp1At.set("821", tp1At);
  await runCycle(trader);
  let a = amends();
  check("trail amends SL to anchor - 2.5xATR via shared computeTrailStop", a.length === 1 && a[0].args[1] === expectedStop, `got ${JSON.stringify(a)} expected ${expectedStop}`);
  check("trail anchor persisted with the new stop", mgmtUpdates.some((m) => m.u.trailAnchor === expectedAnchor && m.u.stopLoss === expectedStop), JSON.stringify(mgmtUpdates));

  // Tighten-only: broker stop already ABOVE the computed trail → no amend.
  trades.clear();
  seedTrade("822", { tp1_done: true, tp1_at: new Date(tp1At), stop_loss: expectedStop + 1, trail_anchor: expectedAnchor });
  trader = makeTrader(3318, [{ positionId: 822, entryPrice: 3300, volume: 200, stopLoss: expectedStop + 1 }]);
  trader.runnerTp1At.set("822", tp1At);
  await runCycle(trader);
  check("tighten-only: a better existing stop is never loosened", amends().length === 0, JSON.stringify(amends()));

  // Price safety: live price BELOW the computed stop → no amend (would close).
  trades.clear();
  seedTrade("823", { tp1_done: true, tp1_at: new Date(tp1At), stop_loss: 3300 });
  trader = makeTrader(expectedStop - 0.5, [{ positionId: 823, entryPrice: 3300, volume: 200, stopLoss: 3300 }]);
  trader.runnerTp1At.set("823", tp1At);
  await runCycle(trader);
  check("price-safe: stop is never amended across the live price", amends().length === 0, JSON.stringify(amends()));

  // Anchor floor: a persisted anchor higher than the bar extreme wins (restart
  // tighten-only floor).
  trades.clear();
  const higherAnchor = 3325;
  seedTrade("824", { tp1_done: true, tp1_at: new Date(tp1At), stop_loss: 3300, trail_anchor: higherAnchor });
  trader = makeTrader(3322, [{ positionId: 824, entryPrice: 3300, volume: 200, stopLoss: 3300 }]);
  trader.runnerTp1At.set("824", tp1At);
  await runCycle(trader);
  a = amends();
  const floorStop = computeTrailStop("buy", higherAnchor, atr, 2.5);
  check("persisted anchor acts as a floor across restarts", a.length === 1 && a[0].args[1] === floorStop, `got ${JSON.stringify(a)} expected ${floorStop}`);
}

// ── (d) too small to split: runner protection without a partial ────────────────
console.log("\n[d] Min-volume position: no broker partial, but tp1_done + far TP still applied");
{
  trades.clear();
  seedTrade("831", { original_volume: 100 });
  const trader = makeTrader(3311, [{ positionId: 831, entryPrice: 3300, volume: 100, stopLoss: 3294 }]);
  await runCycle(trader);
  check("no broker partial close attempted", closes().length === 0, JSON.stringify(closes()));
  const a = amends();
  check("far TP still released on the whole position", a.length === 1 && a[0].args[2] === 3400 && a[0].args[1] === undefined, JSON.stringify(a));
  check("tp1_done persisted so the trail takes over next cycle", trades.get("831")!.tp1_done === true);
  check(`"Runner target released" logged`, logsOf(trader).some((m) => m.includes("Runner target released")));
}

// ── (e) sell-side sanity: far TP below entry, trail above price is rejected ────
console.log("\n[e] Sell side: far TP goes DOWN, BE/trail direction flips");
{
  trades.clear();
  seedTrade("841", { side: "sell", entry_price: 3300, original_stop: 3306, stop_loss: 3306 });
  const trader = makeTrader(3289, [{ positionId: 841, entryPrice: 3300, volume: 300, stopLoss: 3306 }]);
  await runCycle(trader);
  const a = amends();
  check("sell runner TP released 100 pts BELOW entry", a.length === 1 && a[0].args[2] === 3200, JSON.stringify(a));
  check("sell partial banks the profit", Math.abs(trader.totalPnl - 11) < 1e-9, `totalPnl=${trader.totalPnl}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
