// Tests for the multi-symbol plumbing (Task: prepare the live bot to trade a
// second market beyond gold). Pure module — no DB, no broker connection.
import {
  getSymbolProfile,
  getActiveTradeSymbol,
  getActiveSymbolProfile,
  applySymbolParamOverrides,
  assertSymbolValidated,
  quantizeVolume,
  volumeToLots,
  listKnownSymbols,
  DEFAULT_TRADE_SYMBOL,
} from "../symbol-config";

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else { failures++; console.error(`  ✗ ${name} ${detail}`); }
}

console.log("── Symbol profiles ──");
check("XAUUSD, GBPUSD, US30 profiles exist", ["XAUUSD", "GBPUSD", "US30"].every(s => !!getSymbolProfile(s)));
check("lookup is case/space-insensitive", getSymbolProfile(" gbpusd ")?.name === "GBPUSD");
check("unknown symbol returns null", getSymbolProfile("BTCUSD") === null);
check("gold profile has NO point overrides (locked params stay gold-native)",
  Object.keys(getSymbolProfile("XAUUSD")!.pointParamOverrides).length === 0);
check("gold gate values preserved (farTp=100, minStop=0.5, spread=0.1%)",
  getSymbolProfile("XAUUSD")!.runnerFarTpPoints === 100 &&
  getSymbolProfile("XAUUSD")!.minStopDistance === 0.5 &&
  getSymbolProfile("XAUUSD")!.maxSpreadFrac === 0.001);

console.log("── Validation gate (Aug-2026 OOS verdict: gold-only) ──");
check("XAUUSD is validated for live trading", getSymbolProfile("XAUUSD")!.validated === true);
check("GBPUSD is NOT validated (reference only)", getSymbolProfile("GBPUSD")!.validated === false);
check("US30 is NOT validated (reference only)", getSymbolProfile("US30")!.validated === false);
// assertSymbolValidated must pass for gold and throw for the others
{
  let threw = false;
  try { assertSymbolValidated(getSymbolProfile("XAUUSD")!); }
  catch { threw = true; }
  check("assertSymbolValidated passes for XAUUSD", !threw);
}
{
  let msg = "";
  try { assertSymbolValidated(getSymbolProfile("GBPUSD")!); }
  catch (e: any) { msg = e.message; }
  check("assertSymbolValidated throws for GBPUSD with clear reason", msg.includes("GBPUSD") && msg.includes("gold-only"));
}
{
  let msg = "";
  try { assertSymbolValidated(getSymbolProfile("US30")!); }
  catch (e: any) { msg = e.message; }
  check("assertSymbolValidated throws for US30 with clear reason", msg.includes("US30") && msg.includes("gold-only"));
}

console.log("── Active symbol selection (operator config only) ──");
delete process.env.TRADE_SYMBOL;
check("default is XAUUSD", getActiveTradeSymbol() === "XAUUSD" && DEFAULT_TRADE_SYMBOL === "XAUUSD");
process.env.TRADE_SYMBOL = "gbpusd";
check("TRADE_SYMBOL=gbpusd activates GBPUSD", getActiveTradeSymbol() === "GBPUSD" && getActiveSymbolProfile().name === "GBPUSD");
process.env.TRADE_SYMBOL = "DOGEUSD";
check("unknown TRADE_SYMBOL falls back to gold (never trades a typo)", getActiveTradeSymbol() === "XAUUSD");
delete process.env.TRADE_SYMBOL;

console.log("── Param overrides ──");
const goldParams = { retestBuffer: 12, srTp1Points: 10, riskPerTradePct: 0.5, maxConsecutiveLosses: 6 };
const goldMerged = applySymbolParamOverrides(goldParams, getSymbolProfile("XAUUSD")!);
check("gold overlay is identity", JSON.stringify(goldMerged) === JSON.stringify(goldParams));
const cableMerged = applySymbolParamOverrides(goldParams, getSymbolProfile("GBPUSD")!);
check("GBPUSD overlays native-unit point params", cableMerged.retestBuffer === 0.0036 && cableMerged.srTp1Points === 0.003);

// ── Pin GBPUSD reference values (Aug-2026 validation: gold-only verdict) ──
// These are reference-only placeholders. Tests pin them so any accidental
// drift is caught before it reaches the live stack.
{
  const g = getSymbolProfile("GBPUSD")!;
  check("GBPUSD pointParamOverrides pinned (retestBuffer)",      g.pointParamOverrides.retestBuffer            === 0.0036);
  check("GBPUSD pointParamOverrides pinned (srTargetPoints)",    g.pointParamOverrides.srTargetPoints          === 0.003);
  check("GBPUSD pointParamOverrides pinned (srLevelTolerance)",  g.pointParamOverrides.srLevelTolerancePoints  === 0.0012);
  check("GBPUSD pointParamOverrides pinned (srZonePoints)",      g.pointParamOverrides.srZonePoints            === 0.0009);
  check("GBPUSD pointParamOverrides pinned (srStopBuffer)",      g.pointParamOverrides.srStopBufferPoints      === 0.0009);
  check("GBPUSD pointParamOverrides pinned (srBreakoutBuffer)",  g.pointParamOverrides.srBreakoutBufferPoints  === 0.0006);
  check("GBPUSD pointParamOverrides pinned (srTp1Points)",       g.pointParamOverrides.srTp1Points             === 0.003);
  check("GBPUSD pointParamOverrides pinned (srBeAfterTp1)",      g.pointParamOverrides.srBeAfterTp1Points      === 0);
  check("GBPUSD pointParamOverrides pinned (spreadPoints)",      g.pointParamOverrides.spreadPoints            === 0.0002);
  check("GBPUSD pointParamOverrides pinned (slippagePoints)",    g.pointParamOverrides.slippagePoints          === 0.0001);
  check("GBPUSD runnerFarTpPoints pinned",   g.runnerFarTpPoints === 0.03);
  check("GBPUSD minStopDistance pinned",     g.minStopDistance   === 0.0005);
  check("GBPUSD maxSpreadFrac pinned",       g.maxSpreadFrac     === 0.0003);
}

// ── Pin US30 reference values (Aug-2026 validation: gold-only verdict) ──
{
  const u = getSymbolProfile("US30")!;
  check("US30 pointParamOverrides pinned (retestBuffer)",      u.pointParamOverrides.retestBuffer            === 120);
  check("US30 pointParamOverrides pinned (srTargetPoints)",    u.pointParamOverrides.srTargetPoints          === 100);
  check("US30 pointParamOverrides pinned (srLevelTolerance)",  u.pointParamOverrides.srLevelTolerancePoints  === 40);
  check("US30 pointParamOverrides pinned (srZonePoints)",      u.pointParamOverrides.srZonePoints            === 30);
  check("US30 pointParamOverrides pinned (srStopBuffer)",      u.pointParamOverrides.srStopBufferPoints      === 30);
  check("US30 pointParamOverrides pinned (srBreakoutBuffer)",  u.pointParamOverrides.srBreakoutBufferPoints  === 20);
  check("US30 pointParamOverrides pinned (srTp1Points)",       u.pointParamOverrides.srTp1Points             === 100);
  check("US30 pointParamOverrides pinned (srBeAfterTp1)",      u.pointParamOverrides.srBeAfterTp1Points      === 0);
  check("US30 pointParamOverrides pinned (spreadPoints)",      u.pointParamOverrides.spreadPoints            === 3);
  check("US30 pointParamOverrides pinned (slippagePoints)",    u.pointParamOverrides.slippagePoints          === 1);
  check("US30 runnerFarTpPoints pinned",   u.runnerFarTpPoints === 1000);
  check("US30 minStopDistance pinned",     u.minStopDistance   === 5);
  check("US30 maxSpreadFrac pinned",       u.maxSpreadFrac     === 0.0003);
}

check("safety/risk keys NEVER overridden",
  cableMerged.riskPerTradePct === 0.5 && cableMerged.maxConsecutiveLosses === 6 &&
  listKnownSymbols().every(sym => {
    const o = getSymbolProfile(sym)!.pointParamOverrides;
    return !("riskPerTradePct" in o) && !("maxDailyLossPct" in o) && !("maxDailyLossUSD" in o) &&
           !("maxConsecutiveLosses" in o) && !("maxDrawdownPct" in o) && !("maxTradesPerDay" in o) &&
           !("leverage" in o);
  }));
check("original params object not mutated", goldParams.retestBuffer === 12);

console.log("── Volume quantization (broker min/step, gold fallback) ──");
check("gold fallback: floor to 100-step with 100 min", quantizeVolume(1234) === 1200 && quantizeVolume(37) === 100);
check("zero/negative/NaN → broker min", quantizeVolume(0) === 100 && quantizeVolume(-5, 1000, 1000) === 1000 && quantizeVolume(NaN) === 100);
check("FX grid: min 100000, step 100000", quantizeVolume(250000, 100000, 100000) === 200000 && quantizeVolume(99999, 100000, 100000) === 100000);
check("step respected independent of min", quantizeVolume(1250, 100, 50) === 1250 && quantizeVolume(1249, 100, 50) === 1200);

console.log("── Test-order path honors broker min/step (source guard + grid) ──");
import { readFileSync } from "fs";
{
  const src = readFileSync(new URL("../live-trader.ts", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("async testTrade("));
  const fn = body.slice(0, body.indexOf("\n  }"));
  check("testTrade volume comes from broker-resolved minVolume (no hardcoded 100)",
    fn.includes("this.quantizeVol(this.minVolume)") && !/const minVolume = 100\b/.test(fn));
  // A GBPUSD-style broker grid: min 100000, step 100000 — the test order must land on it.
  check("non-gold broker minimum survives quantization (GBPUSD grid)",
    quantizeVolume(100000, 100000, 100000) === 100000 &&
    quantizeVolume(100, 100000, 100000) === 100000);
}

console.log("── Lots display ──");
check("gold: 100 centi-units = 0.01 lot", volumeToLots(100, 10000) === 0.01);
check("FX: 100000 centi-units at lotSize 10000000 = 0.01 lot", volumeToLots(100000, 10000000) === 0.01);
check("fallback lotSize is gold's 10000", volumeToLots(10000) === 1);

console.log("── Non-gold market must trade its OWN history (never gold's) ──");
process.env.NODE_ENV = process.env.NODE_ENV || "test";
process.env.TRADE_SYMBOL = "GBPUSD";
{
  const { LiveTrader } = await import("../live-trader");
  const histCalls: Array<{ symbolId: number; period: number }> = [];
  let histBars: any[] = [];
  const apiStub: any = {
    symbolId: 77,
    isConnected: true,
    currentPositions: [],
    on() {}, removeAllListeners() {},
    getStatus: () => ({ balance: 100000 }),
    getSymbolMeta: () => undefined,
    getHistoricalTrendbars: async (symbolId: number, period: number) => {
      histCalls.push({ symbolId, period });
      return histBars;
    },
  };

  // Case 1: broker has NO GBPUSD history → bars stay empty, entries blocked.
  const trader: any = new LiveTrader(apiStub);
  trader.symbolName = "GBPUSD";
  await trader.loadHistoricalData();
  check("broker history requested for the ACTIVE symbol id", histCalls.length > 0 && histCalls.every(c => c.symbolId === 77));
  check("no gold fallback: H1/H4/D1/M15 stay EMPTY when broker has no GBPUSD bars",
    trader.h1Bars.length === 0 && trader.h4Bars.length === 0 && trader.dailyBars.length === 0 && trader.m15Bars.length === 0);
  check("historyReady is false without matching market data", trader.historyReady === false);
  trader.running = true;
  trader.currentPrice = 1.25;
  trader.evaluateSREntry(10);
  trader.evaluateEntry(10);
  const blockedLog = (trader.logs as any[]).some(l => String(l.message).includes("Entries blocked") && String(l.message).includes("GBPUSD"));
  check("both entry paths hard-block and log the reason", blockedLog);

  // Case 2: broker DOES return GBPUSD bars → they are used and entries unblock.
  histCalls.length = 0;
  const nowMs = Date.now();
  histBars = Array.from({ length: 80 }, (_, i) => ({
    timestamp: new Date(nowMs - (80 - i) * 3600 * 1000).toISOString(),
    open: 1.25, high: 1.251, low: 1.249, close: 1.2505, volume: 100,
  }));
  const trader2: any = new LiveTrader(apiStub);
  trader2.symbolName = "GBPUSD";
  await trader2.loadHistoricalData();
  check("broker GBPUSD bars populate the strategy inputs", trader2.h1Bars.length === 80 && trader2.dailyBars.length === 80);
  check("historyReady true once matching market data is loaded", trader2.historyReady === true);
  check("gold prices never appear in the loaded bars", trader2.h1Bars.every((b: any) => b.close < 10));
}

console.log("── Route guard ordering: assertSymbolValidated fires before any disconnect or broker call ──");
{
  const routesSrc = readFileSync(new URL("../routes.ts", import.meta.url), "utf8");

  // /api/live-trading/connect: guard must appear before 'activeCTraderAPI.disconnect' and 'new CTraderAPI'
  {
    const handlerStart = routesSrc.indexOf('app.post("/api/live-trading/connect"');
    const handlerEnd   = routesSrc.indexOf('app.post("/api/live-trading/disconnect"', handlerStart);
    const handler      = routesSrc.slice(handlerStart, handlerEnd);
    const guardPos     = handler.indexOf("assertSymbolValidated(");
    const disconnectPos = handler.indexOf("activeCTraderAPI.disconnect()");
    const ctorPos      = handler.indexOf("new CTraderAPI(");
    check(
      "/api/live-trading/connect: guard before activeCTraderAPI.disconnect()",
      guardPos !== -1 && disconnectPos !== -1 && guardPos < disconnectPos,
    );
    check(
      "/api/live-trading/connect: guard before new CTraderAPI()",
      guardPos !== -1 && ctorPos !== -1 && guardPos < ctorPos,
    );
  }

  // /api/live-trading/switch-account: guard must appear before candidate
  // construction, and a replacement must validate before the old runner stops.
  {
    const handlerStart = routesSrc.indexOf('app.post("/api/live-trading/switch-account"');
    const handler      = routesSrc.slice(handlerStart, handlerStart + 6000);
    const guardPos      = handler.indexOf("assertSymbolValidated(");
    const stopPos       = handler.indexOf("previousTrader?.stop()");
    const ctorPos       = handler.indexOf("new CTraderAPI(");
    const validatePos   = handler.indexOf("await api.validateAccount(80000, 120000)");
    const tokenManagerPos = handler.indexOf("ensureFreshAccessToken(");
    const tokenRetryPos = handler.indexOf("refreshAccessToken(");
    check(
      "/api/live-trading/switch-account: guard before candidate CTraderAPI construction",
      guardPos !== -1 && ctorPos !== -1 && guardPos < ctorPos,
    );
    check(
      "/api/live-trading/switch-account: validates target before stopping the old runner",
      validatePos !== -1 && stopPos !== -1 && validatePos < stopPos,
    );
    check(
      "/api/live-trading/switch-account: uses the active token manager and retries one rejected token",
      tokenManagerPos !== -1 && tokenRetryPos !== -1 && tokenManagerPos < ctorPos,
    );
  }
}

console.log("── autoConnectAndTrade() refuses to connect for an unvalidated symbol ──");
// The guard must fire BEFORE new CTraderAPI / connect / resolveSymbol.
// We set fake-but-parseable credentials so the env-var checks pass, then
// verify the thrown error comes from the validation guard (not a broker call).
{
  const savedAutoTrade = process.env.CTRADER_AUTO_TRADE;
  const savedClientId  = process.env.CTRADER_CLIENT_ID;
  const savedSecret    = process.env.CTRADER_CLIENT_SECRET;
  const savedAccount   = process.env.CTRADER_ACCOUNT_ID;
  const savedApiAcct   = process.env.CTRADER_API_ACCOUNT_ID;

  process.env.CTRADER_AUTO_TRADE  = "true";
  process.env.CTRADER_CLIENT_ID   = "test-client-id";
  process.env.CTRADER_CLIENT_SECRET = "test-client-secret";
  process.env.CTRADER_ACCOUNT_ID  = "12345";
  delete process.env.CTRADER_API_ACCOUNT_ID;

  for (const badSym of ["GBPUSD", "US30"]) {
    process.env.TRADE_SYMBOL = badSym;
    const { autoConnectAndTrade } = await import("../routes");
    let routeErr = "";
    try { await autoConnectAndTrade(); } catch (e: any) { routeErr = e.message; }
    check(
      `${badSym}: autoConnectAndTrade throws before CTraderAPI.connect()`,
      routeErr.includes(badSym) && routeErr.includes("gold-only"),
    );
  }

  // Restore env
  process.env.CTRADER_AUTO_TRADE    = savedAutoTrade   ?? "";
  process.env.CTRADER_CLIENT_ID     = savedClientId    ?? "";
  process.env.CTRADER_CLIENT_SECRET = savedSecret      ?? "";
  process.env.CTRADER_ACCOUNT_ID    = savedAccount     ?? "";
  if (savedApiAcct !== undefined) process.env.CTRADER_API_ACCOUNT_ID = savedApiAcct;
  delete process.env.TRADE_SYMBOL;
}

console.log("── start() refuses to run on an unvalidated symbol ──");
// assertSymbolValidated fires before this.running=true, before any DB or
// broker calls — so a minimal stub is sufficient.
for (const badSym of ["GBPUSD", "US30"]) {
  process.env.TRADE_SYMBOL = badSym;
  const { LiveTrader: LT2 } = await import("../live-trader");
  const minStub: any = {
    symbolId: 1, isConnected: false, currentPositions: [],
    on() {}, removeAllListeners() {},
    getStatus: () => ({ balance: 0 }),
    getSymbolMeta: () => undefined,
    getHistoricalTrendbars: async () => [],
  };
  let startErr = "";
  try { await (new LT2(minStub) as any).start(); } catch (e: any) { startErr = e.message; }
  check(
    `${badSym}: start() throws before any broker/DB call`,
    startErr.includes(badSym) && startErr.includes("gold-only"),
  );
}
delete process.env.TRADE_SYMBOL;

if (failures > 0) { console.error(`\n${failures} FAILURE(S)`); process.exit(1); }
console.log("\nAll multi-symbol tests passed.");
