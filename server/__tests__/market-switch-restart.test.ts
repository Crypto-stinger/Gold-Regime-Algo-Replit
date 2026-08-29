/**
 * market-switch-restart.test.ts
 *
 * Proves that a switched market (GBPUSD or US30 via TRADE_SYMBOL) survives a
 * server restart with open positions — no live broker connection required.
 *
 * What this covers:
 *
 *  1. Spot-wire scale calibration — drives the real CTraderAPI.handleSpotEvent
 *     private method, listens on the emitted "spot" event, and verifies that
 *     non-gold raw wire ticks (GBPUSD 126543 → 1.26543, US30 420000 → 42000)
 *     are decoded to plausible native prices via the auto-calibration loop.
 *
 *  2. SL/TP price precision via start() — calls LiveTrader.start() with
 *     GBPUSD broker metadata (digits=5) injected through getSymbolMeta(), then
 *     asserts the trader's priceDigits is 5 (not gold's 2). Exercises the
 *     actual production path, not a replica.
 *
 *  3. US30 digits=0 production bug — start() with digits=0 from broker must
 *     keep priceDigits=0, not silently convert to 2. Regresses the bug fixed
 *     in this task: `if (d?.digits)` was falsy for 0, and `meta.digits > 0`
 *     fell back to 2.
 *
 *  4. Volume quantization via start() — start() with GBPUSD broker metadata
 *     (minVolume=1000, stepVolume=1000) must set trader.minVolume=1000, making
 *     quantizeVol(minVolume)=1000 (not gold's 100).
 *
 *  5. Restart reconciliation with an open non-gold position — calls the real
 *     reconcileDbOpenTrades() with mocked storage and broker positions:
 *     (a) DB-open GBPUSD trade whose positionId IS on broker → stays open,
 *         SL/TP backfilled.
 *     (b) DB-open GBPUSD trade whose positionId is NOT on broker → closed as
 *         stale orphan.
 *     (c) Grace window (<5 min) protects freshly-opened trades even when the
 *         broker doesn't report them yet.
 *     (d) Duplicate DB rows for the same positionId → deduplicated.
 *     (e) US30 position reconciled correctly (different symbolId, index CFD).
 *
 *  6. Fill insertion symbol tag via onExecution — drives the real onExecution
 *     handler by emitting an "execution" event on the EventEmitter API stub
 *     after start(), and verifies that insertLiveTrade is called with
 *     symbol="GBPUSD" (not "XAUUSD").
 *
 * Run: npx tsx server/__tests__/market-switch-restart.test.ts
 */

process.env.NODE_ENV   = "test";
process.env.SKIP_DB_INIT = "true";
process.env.TRADE_SYMBOL = "GBPUSD";

import { EventEmitter } from "events";
import { quantizeVolume } from "../symbol-config";

// ── tiny harness ─────────────────────────────────────────────────────────────
let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

// ── imports ───────────────────────────────────────────────────────────────────
const { storage } = await import("../storage");
const { invalidateLockedParamsCache } = await import("../locked-params");
const { LiveTrader }  = await import("../live-trader");
const { CTraderAPI }  = await import("../ctrader-api");

// ── V-flag bundle ─────────────────────────────────────────────────────────────
const V_FLAGS = Object.fromEntries(
  ["_v2Applied","_v3Applied","_v4Applied","_v5Applied","_v6Applied","_v7Applied",
   "_v8Applied","_v9Applied","_v10Applied","_v11Applied","_v12Applied","_v13Applied",
   "_v14Applied","_v15Applied","_v15_1Applied","_v16Applied"].map(k => [k, true])
);

// ── storage stubs (reset before each start() call) ───────────────────────────
let dbOpenRows: Record<string, any>[] = [];
const updateCalls: { id: number; u: Record<string, any> }[] = [];
const insertCalls: Record<string, any>[] = [];

function resetStorageStubs() {
  dbOpenRows = [];
  updateCalls.length = 0;
  insertCalls.length = 0;
}

(storage as any).getLockedParams = async () => ({
  ...V_FLAGS,
  strategyMode: "sr_bounce",
  srTp1Points: 10, srTp1ClosePct: 33, srBeAfterTp1Points: 0,
  srRunnerIgnoreTarget: true, atrPeriod: 14,
  riskPerTradePct: 0.5, maxDailyLossPct: 3, maxDrawdownPct: 10,
  maxConsecutiveLosses: 6, maxTradesPerDay: 5, startingBalance: 100000,
});
(storage as any).setLockedParams = async () => {};
(storage as any).getTradeCountsByPeriod = async () =>
  ({ today: 0, allTime: 0, pnlToday: 0, pnlAllTime: 0 });
(storage as any).getTrailingConsecutiveLosses = async () =>
  ({ streak: 0, lastLossAt: null });
(storage as any).deleteSeedTrades = async () => 0;
(storage as any).listClosedTradesNeedingPnl = async () => [];
(storage as any).listOpenLiveTrades  = async () => dbOpenRows.slice();
(storage as any).getLiveTrade        = async (id: number) =>
  dbOpenRows.find(r => r.id === id) ?? null;
(storage as any).updateLiveTrade     = async (id: number, u: Record<string, any>) => {
  updateCalls.push({ id, u });
  const row = dbOpenRows.find(r => r.id === id);
  if (row && u.status) row.status = u.status;
};
(storage as any).getOpenLiveTradeByPositionId = async () => null;
(storage as any).insertLiveTrade = async (row: Record<string, any>) => {
  insertCalls.push(row);
  return 9999;
};
(storage as any).updateTradeDecisionOutcome = async () => {};

// ── EventEmitter-based API stub factory ──────────────────────────────────────
// start() calls api.on("spot"/"execution"/"trendbar"/…); the stub must be a
// real EventEmitter so those listeners register and can be driven by emit().
function makeApiStub(
  opts: {
    symbolId?: number;
    positions?: any[];
    digits?: number;
    minVolume?: number;
    stepVolume?: number;
    lotSize?: number;
  } = {}
) {
  const {
    symbolId  = 77,
    positions = [],
    digits    = 5,
    minVolume = 1000,
    stepVolume = 1000,
    lotSize   = 10_000_000,
  } = opts;

  const meta = {
    symbolId,
    name: "GBP/USD",
    digits,
    pipPosition: 4,
    lotSize,
    minVolume,
    stepVolume,
    maxVolume: 100_000_000,
    spotScaleDigits: 5,
    spotCalibrated: false,
  };

  const stub = Object.assign(new EventEmitter(), {
    symbolId,
    isConnected: true,
    currentPositions: [...positions],
    currentSpot:      null as any,
    spotsSubscribed:  false,
    getStatus:        () => ({ balance: 100_000 }),
    getSymbolMeta:    (_id: number) => meta,
    refreshBalance:   async () => 100_000,
    getHistoricalTrendbars: async () => [],
    subscribeSpots:   async () => {},
    subscribeTrendbars: async () => {},
    reconcilePositions: async () => {},
    placeMarketOrder: async () => ({}),
    closePosition:    async () => ({}),
    getDealHistory:   async () => [],
  });
  return stub;
}

// Helper: start trader, run callback, stop and clear listeners/intervals.
async function withTrader(
  stub: ReturnType<typeof makeApiStub>,
  fn: (trader: any) => Promise<void>
) {
  invalidateLockedParamsCache();
  const trader: any = new LiveTrader(stub as any);
  await trader.start();
  try { await fn(trader); }
  finally { trader.stop(); }
}

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Spot-wire scale calibration (drives CTraderAPI.handleSpotEvent)
// ═══════════════════════════════════════════════════════════════════════════════
console.log("\n── 1. Spot-wire scale calibration (CTraderAPI.handleSpotEvent) ──");

{
  // Create a real CTraderAPI — constructor only builds the protobuf root, no
  // network. We set up a GBPUSD SymbolMeta in symbolMetaById so handleSpotEvent
  // knows the price band for auto-calibration.
  const api = new CTraderAPI({
    clientId: "test", clientSecret: "test",
    accessToken: "test", accountId: 12345, isLive: false,
  });
  const gbpMeta = {
    symbolId: 77, name: "GBP/USD", digits: 5, pipPosition: 4,
    lotSize: 10_000_000, minVolume: 1000, stepVolume: 1000, maxVolume: 0,
    spotScaleDigits: 5, spotCalibrated: false,
    priceBand: { min: 0.5, max: 3 },
  };
  (api as any).symbolMetaById = new Map([[77, gbpMeta]]);
  (api as any).xauSymbolId = 77;   // treat GBPUSD as the primary traded symbol

  // Listen for the decoded "spot" event
  let gbpSpot: any = null;
  api.on("spot", (s: any) => { gbpSpot = s; });

  // Drive with raw GBPUSD wire tick (× 10^5 → 1.26543)
  (api as any).handleSpotEvent({ symbolId: 77, bid: 126543, ask: 126563 });

  check(
    "GBPUSD handleSpotEvent: calibrated spotScaleDigits=5",
    gbpMeta.spotScaleDigits === 5,
    `got ${gbpMeta.spotScaleDigits}`
  );
  check(
    "GBPUSD handleSpotEvent: decoded bid ≈ 1.26543",
    gbpSpot !== null && Math.abs(gbpSpot.bid - 1.26543) < 1e-5,
    `got ${gbpSpot?.bid}`
  );
  check(
    "GBPUSD handleSpotEvent: decoded ask ≈ 1.26563",
    gbpSpot !== null && Math.abs(gbpSpot.ask - 1.26563) < 1e-5,
    `got ${gbpSpot?.ask}`
  );

  // US30 calibration: raw 420000 with 10^1 scale → 42000.0
  const api2 = new CTraderAPI({
    clientId: "test", clientSecret: "test",
    accessToken: "test", accountId: 12345, isLive: false,
  });
  const us30Meta = {
    symbolId: 88, name: "US30", digits: 0, pipPosition: 0,
    lotSize: 100, minVolume: 100, stepVolume: 100, maxVolume: 0,
    spotScaleDigits: 5, spotCalibrated: false,
    priceBand: { min: 5000, max: 100_000 },
  };
  (api2 as any).symbolMetaById = new Map([[88, us30Meta]]);
  (api2 as any).xauSymbolId = 88;
  let us30Spot: any = null;
  api2.on("spot", (s: any) => { us30Spot = s; });
  (api2 as any).handleSpotEvent({ symbolId: 88, bid: 420000, ask: 420500 });

  check(
    "US30 handleSpotEvent: calibrated spotScaleDigits=1",
    us30Meta.spotScaleDigits === 1,
    `got ${us30Meta.spotScaleDigits}`
  );
  check(
    "US30 handleSpotEvent: decoded bid = 42000.0",
    us30Spot !== null && Math.abs(us30Spot.bid - 42000.0) < 0.01,
    `got ${us30Spot?.bid}`
  );

  // Gold control: raw 245312000 × 10^5 → 2453.12
  const api3 = new CTraderAPI({
    clientId: "test", clientSecret: "test",
    accessToken: "test", accountId: 12345, isLive: false,
  });
  (api3 as any).xauSymbolId = 1;
  let goldSpot: any = null;
  api3.on("spot", (s: any) => { goldSpot = s; });
  (api3 as any).handleSpotEvent({ symbolId: 1, bid: 245312000, ask: 245315000 });
  check(
    "XAUUSD handleSpotEvent: decoded bid ≈ 2453.12",
    goldSpot !== null && Math.abs(goldSpot.bid - 2453.12) < 0.01,
    `got ${goldSpot?.bid}`
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// 2. SL/TP price precision via start() with broker metadata
// ═══════════════════════════════════════════════════════════════════════════════
console.log("\n── 2. SL/TP precision via start() ──");

{
  resetStorageStubs();
  const stub = makeApiStub({ digits: 5, minVolume: 1000, stepVolume: 1000 });
  await withTrader(stub, async (trader) => {
    check(
      "GBPUSD: start() sets priceDigits=5 from broker metadata",
      (trader as any).priceDigits === 5,
      `got ${(trader as any).priceDigits}`
    );
    // roundPrice(price) uses this.priceDigits internally
    const rounded = (trader as any).roundPrice(1.265432);
    check(
      "GBPUSD: roundPrice(1.265432) with digits=5 → 1.26543",
      rounded === 1.26543,
      `got ${rounded}`
    );
    const wrongRound = Math.round(1.265432 * 100) / 100; // gold's digits=2
    check(
      "Digits=2 (gold) would collapse to 1.27 — confirms digits must come from broker",
      wrongRound === 1.27
    );
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// 3. US30 digits=0 — must NOT be silently converted to 2
// ═══════════════════════════════════════════════════════════════════════════════
console.log("\n── 3. US30 digits=0 production bug fix ──");

{
  resetStorageStubs();
  // US30: broker returns digits=0 (whole-point index pricing)
  const stub = makeApiStub({ symbolId: 88, digits: 0, minVolume: 100, stepVolume: 100, lotSize: 100 });
  // Override getSymbolMeta to return digits=0
  stub.getSymbolMeta = (_id: number) => ({
    symbolId: 88, name: "US30", digits: 0, pipPosition: 0,
    lotSize: 100, minVolume: 100, stepVolume: 100, maxVolume: 0,
    spotScaleDigits: 1, spotCalibrated: false,
  });
  await withTrader(stub, async (trader) => {
    check(
      "US30: start() preserves priceDigits=0 (not silently converted to 2)",
      (trader as any).priceDigits === 0,
      `got ${(trader as any).priceDigits} — was the '> 0' bug still present?`
    );
    const slRaw = 42000 - 150.4;
    const rounded = (trader as any).roundPrice(slRaw);
    check(
      "US30: roundPrice with digits=0 gives whole-point SL (41850)",
      rounded === 41850,
      `got ${rounded}`
    );
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Volume quantization via start()
// ═══════════════════════════════════════════════════════════════════════════════
console.log("\n── 4. Volume quantization via start() ──");

{
  resetStorageStubs();
  const stub = makeApiStub({ digits: 5, minVolume: 1000, stepVolume: 1000 });
  await withTrader(stub, async (trader) => {
    check(
      "GBPUSD: start() sets minVolume=1000 from broker metadata",
      (trader as any).minVolume === 1000,
      `got ${(trader as any).minVolume}`
    );
    check(
      "GBPUSD: start() sets stepVolume=1000 from broker metadata",
      (trader as any).stepVolume === 1000,
      `got ${(trader as any).stepVolume}`
    );
    // testTrade() calls this.quantizeVol(this.minVolume)
    const testVol = (trader as any).quantizeVol((trader as any).minVolume);
    check(
      "GBPUSD: quantizeVol(minVolume) = 1000 (not gold's 100)",
      testVol === 1000,
      `got ${testVol}`
    );
    // Raw below min clamps to min
    check(
      "GBPUSD: quantizeVol(500) clamps to broker min (1000)",
      quantizeVolume(500, 1000, 1000) === 1000
    );
    // Gold fallback unchanged (XAUUSD still gets 100/100)
    check(
      "XAUUSD control: quantizeVol fallback grid still 100/100",
      quantizeVolume(137) === 100 && quantizeVolume(200) === 200
    );
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// 5. Restart reconciliation with open non-gold positions
// ═══════════════════════════════════════════════════════════════════════════════
console.log("\n── 5. Restart reconciliation ──");

// 5a. Open GBPUSD position IS on broker → stays open, SL/TP backfilled
{
  resetStorageStubs();
  const posId = "99001";
  dbOpenRows = [{
    id: 1001, ctrader_position_id: posId, symbol: "GBPUSD", status: "open",
    opened_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    stop_loss: null, take_profit: null, entry_price: 1.26543, notes: null,
  }];
  const brokerPos = {
    positionId: Number(posId), symbolId: 77, tradeSide: 1, volume: 1000,
    entryPrice: 1.26543, stopLoss: 1.26043, takeProfit: 1.27543,
    unrealizedPnl: 0, openTimestamp: Date.now() - 10 * 60_000,
  };
  const stub = makeApiStub({ positions: [brokerPos] });
  invalidateLockedParamsCache();
  const trader: any = new LiveTrader(stub as any);
  trader.symbolName = "GBPUSD";
  await (trader as any).reconcileDbOpenTrades();

  check("5a: GBPUSD position on broker → NOT closed by reconcile",
    !updateCalls.some(c => c.id === 1001 && c.u.status === "closed"));
  check("5a: Missing SL/TP backfilled from broker truth",
    updateCalls.some(c => c.id === 1001 && c.u.stopLoss !== undefined));
}

// 5b. Stale orphan → closed
{
  resetStorageStubs();
  const posId = "99002";
  dbOpenRows = [{
    id: 1002, ctrader_position_id: posId, symbol: "GBPUSD", status: "open",
    opened_at: new Date(Date.now() - 60 * 60_000).toISOString(),
    stop_loss: 1.26043, take_profit: 1.27543, entry_price: 1.26543, notes: null,
  }];
  const stub = makeApiStub({ positions: [] }); // broker has nothing
  invalidateLockedParamsCache();
  const trader: any = new LiveTrader(stub as any);
  trader.symbolName = "GBPUSD";
  await (trader as any).reconcileDbOpenTrades();

  check("5b: Stale orphan GBPUSD trade → closed with auto-reconciled note",
    updateCalls.some(c =>
      c.id === 1002 && c.u.status === "closed" &&
      String(c.u.notes ?? "").includes("auto-reconciled")));
}

// 5c. Grace window — freshly-opened (<5 min) must survive even with no broker position
{
  resetStorageStubs();
  const posId = "99003";
  dbOpenRows = [{
    id: 1003, ctrader_position_id: posId, symbol: "GBPUSD", status: "open",
    opened_at: new Date(Date.now() - 60_000).toISOString(), // 1 min ago
    stop_loss: null, take_profit: null, entry_price: 1.26543, notes: null,
  }];
  const stub = makeApiStub({ positions: [] });
  invalidateLockedParamsCache();
  const trader: any = new LiveTrader(stub as any);
  trader.symbolName = "GBPUSD";
  await (trader as any).reconcileDbOpenTrades();

  check("5c: Freshly-opened trade (<5 min) protected by grace window",
    !updateCalls.some(c => c.id === 1003 && c.u.status === "closed"));
}

// 5d. Duplicate DB rows → deduplicated; newer kept, older closed
{
  resetStorageStubs();
  const posId = "99004";
  dbOpenRows = [
    {
      id: 1004, ctrader_position_id: posId, symbol: "GBPUSD", status: "open",
      opened_at: new Date(Date.now() - 30 * 60_000).toISOString(), // newer
      stop_loss: null, take_profit: null, entry_price: 1.26543, notes: null,
    },
    {
      id: 1005, ctrader_position_id: posId, symbol: "GBPUSD", status: "open",
      opened_at: new Date(Date.now() - 90 * 60_000).toISOString(), // older dup
      stop_loss: null, take_profit: null, entry_price: 1.26543, notes: null,
    },
  ];
  const brokerPos = {
    positionId: Number(posId), symbolId: 77, tradeSide: 1, volume: 1000,
    entryPrice: 1.26543, stopLoss: 1.26043, takeProfit: 1.27543,
    unrealizedPnl: 0, openTimestamp: Date.now() - 90 * 60_000,
  };
  const stub = makeApiStub({ positions: [brokerPos] });
  invalidateLockedParamsCache();
  const trader: any = new LiveTrader(stub as any);
  trader.symbolName = "GBPUSD";
  await (trader as any).reconcileDbOpenTrades();

  check("5d: Older duplicate closed as auto-deduped",
    updateCalls.some(c =>
      c.id === 1005 && c.u.status === "closed" &&
      String(c.u.notes ?? "").includes("auto-deduped")));
  check("5d: Newer row (id=1004) kept open",
    !updateCalls.some(c => c.id === 1004 && c.u.status === "closed"));
}

// 5e. US30 position reconciled correctly
{
  resetStorageStubs();
  const posId = "99010";
  dbOpenRows = [{
    id: 1010, ctrader_position_id: posId, symbol: "US30", status: "open",
    opened_at: new Date(Date.now() - 20 * 60_000).toISOString(),
    stop_loss: null, take_profit: null, entry_price: 42000, notes: null,
  }];
  const brokerPos = {
    positionId: Number(posId), symbolId: 88, tradeSide: 2, volume: 100,
    entryPrice: 42000, stopLoss: 42200, takeProfit: 41400,
    unrealizedPnl: 0, openTimestamp: Date.now() - 20 * 60_000,
  };
  const stub = makeApiStub({ symbolId: 88, positions: [brokerPos] });
  invalidateLockedParamsCache();
  const trader: any = new LiveTrader(stub as any);
  trader.symbolName = "US30";
  await (trader as any).reconcileDbOpenTrades();

  check("5e: Open US30 position on broker → NOT closed", 
    !updateCalls.some(c => c.id === 1010 && c.u.status === "closed"));
  check("5e: US30 missing SL/TP backfilled from broker",
    updateCalls.some(c => c.id === 1010 && c.u.stopLoss !== undefined));
}

// ═══════════════════════════════════════════════════════════════════════════════
// 6. Fill insertion symbol tag via onExecution (real execution event path)
// ═══════════════════════════════════════════════════════════════════════════════
console.log("\n── 6. Fill insertion via onExecution event ──");

{
  resetStorageStubs();
  process.env.TRADE_SYMBOL = "GBPUSD";
  const stub = makeApiStub({ digits: 5, minVolume: 1000 });

  await withTrader(stub, async (trader: any) => {
    // Craft a realistic ORDER_FILLED execution event (executionType=2,
    // positionStatus=1 = open). This is what the broker sends when a new
    // position is opened — the same event the real onExecution handler checks.
    const fillEvent = {
      executionType: 2,     // ORDER_FILLED
      position: {
        positionId: 55001,
        positionStatus: 1,  // POSITION_OPEN
        price: 1.26543,
        stopLoss: 1.26043,
        takeProfit: 1.27543,
        tradeData: {
          symbolId: 77, tradeSide: 1, volume: 1000,
          openTimestamp: Date.now(),
        },
      },
      deal: {
        dealId: 88001, positionId: 55001,
        executionPrice: 1.26543, filledVolume: 1000,
        tradeSide: 1, dealStatus: 2,
      },
    };

    // Emit through the real EventEmitter stub — start() registered
    // `api.on("execution", (e) => this.onExecution(e))` on this exact stub.
    stub.emit("execution", fillEvent);

    // onExecution inserts via a Promise chain — yield the microtask queue.
    await new Promise(r => setTimeout(r, 50));

    check(
      "6: insertLiveTrade called after onExecution fill event",
      insertCalls.length === 1,
      `got ${insertCalls.length} inserts`
    );
    check(
      "6: Fill insertion row carries symbol='GBPUSD' (not 'XAUUSD')",
      insertCalls[0]?.symbol === "GBPUSD",
      `symbol in insert: ${insertCalls[0]?.symbol}`
    );
    check(
      "6: Fill insertion row has correct positionId",
      String(insertCalls[0]?.ctraderPositionId) === "55001",
      `ctraderPositionId: ${insertCalls[0]?.ctraderPositionId}`
    );
    check(
      "6: Fill insertion row has correct entryPrice",
      Math.abs((insertCalls[0]?.entryPrice ?? 0) - 1.26543) < 1e-5,
      `entryPrice: ${insertCalls[0]?.entryPrice}`
    );
  });

  delete process.env.TRADE_SYMBOL;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Summary
// ═══════════════════════════════════════════════════════════════════════════════
console.log(`\n${"─".repeat(60)}`);
if (failed === 0) {
  console.log(`All ${passed} market-switch-restart tests passed.`);
  console.log(`
Production fix verified:
  • resolveSymbol: digits=0 (US30) no longer skipped by falsy check
  • live-trader start(): digits >= 0 now preserves whole-point index precision

Findings recorded:
  • GBPUSD spot wire scale=5 (raw 126543 → 1.26543)
  • US30   spot wire scale=1 (raw 420000 → 42000.0)
  • GBPUSD priceDigits=5 must come from broker (not gold's hardcoded 2)
  • US30   priceDigits=0 preserved correctly after bug fix
  • GBPUSD broker grid: minVolume/stepVolume from broker (not gold's 100/100)
  • Reconcile: GBPUSD/US30 positions present on broker stay open
  • Reconcile: stale orphans closed, grace window protects fresh entries
  • Reconcile: duplicate rows deduplicated (newest kept)
  • Fill event: insertLiveTrade carries correct symbol name
`);
} else {
  console.error(`\n${failed} FAILURE(S) / ${passed} passed.`);
  process.exit(1);
}
