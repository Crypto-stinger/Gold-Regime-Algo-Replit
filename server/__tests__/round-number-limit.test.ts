/**
 * Round-number limit research contract.
 *
 * The study must be deterministic, cost-aware, and strictly informational:
 * BTC context never changes a Gold candidate, and missed/no-fill outcomes are
 * reported alongside fills.
 *
 * Run: SKIP_DB_INIT=true npx tsx server/__tests__/round-number-limit.test.ts
 */

process.env.NODE_ENV = "test";
process.env.SKIP_DB_INIT = "true";

import {
  ROUND_NUMBER_LIMIT_CONFIG,
  buildRoundNumberCandidate,
  compareRoundNumberEntries,
  replayRoundNumberLimit,
  type RoundLimitBaseline,
  type RoundLimitCandle,
} from "../round-number-limit";
import { buildProtoRoot, CTraderAPI, ProtoOAOrderType, ProtoOAPayloadType } from "../ctrader-api";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const signal: RoundLimitBaseline = {
  signalAt: "2026-08-24T10:00:00.000Z",
  side: "buy",
  marketPrice: 4648,
  stopLoss: 4638,
  takeProfit: 4668,
  regime: "range",
  session: "London",
};

const shortConfig = {
  ...ROUND_NUMBER_LIMIT_CONFIG,
  orderExpiryMs: 60 * 60_000,
  observationMs: 4 * 60 * 60_000,
};

console.log("\nRound-number candidate");
const candidate = buildRoundNumberCandidate(signal, shortConfig);
check("quantizes 4648 BUY to the favorable 4600 grid level", candidate.roundLevel === 4600, JSON.stringify(candidate));
check("keeps the frozen 50-point eligibility tolerance", candidate.tolerance === 50);
check("preserves equivalent stop/target geometry around the limit", candidate.stopLoss === 4590 && candidate.takeProfit === 4620, JSON.stringify(candidate));
check("sets a deterministic one-hour expiry", candidate.expiresAt === "2026-08-24T11:00:00.000Z", String(candidate.expiresAt));

const tooFar = buildRoundNumberCandidate({ ...signal, marketPrice: 4651 }, shortConfig);
check("records no-signal when price is outside the declared tolerance", tooFar.decision === "no_signal" && tooFar.reason === "market_price_outside_round_tolerance");

const outOfSession = buildRoundNumberCandidate({ ...signal, signalAt: "2026-08-24T03:00:00.000Z" }, shortConfig);
check("does not create an order outside the configured session", outOfSession.decision === "no_signal" && outOfSession.reason === "outside_configured_session");

console.log("\nBid/ask fill assumptions and expiry");
const touchWithoutAskFill: RoundLimitCandle[] = [
  { timestamp: "2026-08-24T10:05:00.000Z", open: 4648, high: 4650, low: 4599.90, close: 4603 },
  { timestamp: "2026-08-24T10:40:00.000Z", open: 4603, high: 4610, low: 4601, close: 4608 },
];
const noFill = replayRoundNumberLimit(signal, touchWithoutAskFill, shortConfig);
check("records a level touch even when the BUY ask never reaches 4600", noFill.touched && !noFill.wouldFillAtBidAsk, JSON.stringify(noFill));
check("reports the bid/ask no-fill as an expired missed trade", noFill.status === "expired" && noFill.noFill && noFill.missedTrade && noFill.cancellationReason === "expired_no_bid_ask_fill", JSON.stringify(noFill));

const exactExpiryWouldFill = replayRoundNumberLimit(signal, [
  // M5 timestamps are bar openings. The 11:00 bar opens exactly at a 10:00
  // signal's 60-minute expiry and must not resurrect the resting order.
  { timestamp: "2026-08-24T11:00:00.000Z", open: 4602, high: 4605, low: 4599.60, close: 4601 },
], shortConfig);
check(
  "expires before an equal-timestamp M5 bar can fill the limit",
  exactExpiryWouldFill.status === "expired" && !exactExpiryWouldFill.wouldFillAtBidAsk && !exactExpiryWouldFill.touched,
  JSON.stringify(exactExpiryWouldFill),
);

const filledAndTargeted: RoundLimitCandle[] = [
  { timestamp: "2026-08-24T10:05:00.000Z", open: 4648, high: 4650, low: 4599.60, close: 4602 },
  { timestamp: "2026-08-24T10:10:00.000Z", open: 4602, high: 4620.20, low: 4599.40, close: 4619 },
];
const filled = replayRoundNumberLimit(signal, filledAndTargeted, shortConfig);
check("fills only when the modeled BUY ask reaches the non-aligned broker level", filled.wouldFillAtBidAsk && filled.entryPrice === 4600 && filled.timeToFillMs === 5 * 60_000, JSON.stringify(filled));
check("applies exit-side spread, slippage, commission, and executable-price adverse excursion", filled.status === "target" && filled.netResultPerUnit > 0 && Math.abs((filled.adverseExcursion ?? 0) - 0.85) < 1e-9, JSON.stringify(filled));

const filledBeforeExpiryThenTarget = replayRoundNumberLimit(signal, [
  { timestamp: "2026-08-24T10:30:00.000Z", open: 4648, high: 4650, low: 4599.60, close: 4602 },
  // The resting order expired at 11:00, but this protective target is reached
  // at 11:30 and must still count within the four-hour trade observation.
  { timestamp: "2026-08-24T11:30:00.000Z", open: 4602, high: 4620.30, low: 4601, close: 4620 },
], shortConfig);
check(
  "evaluates a filled limit through the full observation window after order expiry",
  filledBeforeExpiryThenTarget.status === "target" && filledBeforeExpiryThenTarget.exitAt === "2026-08-24T11:30:00.000Z",
  JSON.stringify(filledBeforeExpiryThenTarget),
);

const targetBeforeLimitFill = replayRoundNumberLimit(signal, [
  // This bar contains the target and the later possible limit fill; its
  // intrabar order cannot be known from OHLC, so it must not be a credited TP.
  { timestamp: "2026-08-24T10:05:00.000Z", open: 4648, high: 4625, low: 4599.60, close: 4601 },
  { timestamp: "2026-08-24T10:10:00.000Z", open: 4601, high: 4610, low: 4601, close: 4605 },
], shortConfig);
check("does not credit a target that may have occurred before a same-bar limit fill", targetBeforeLimitFill.status === "filled" && targetBeforeLimitFill.exitAt === null, JSON.stringify(targetBeforeLimitFill));

const stopBeforeLimitFill = replayRoundNumberLimit(signal, [
  // The same ambiguity applies to an apparent stop; the report waits for a
  // later bar instead of assigning an unknowable fill-bar loss.
  { timestamp: "2026-08-24T10:05:00.000Z", open: 4648, high: 4650, low: 4589, close: 4592 },
  { timestamp: "2026-08-24T10:10:00.000Z", open: 4592, high: 4605, low: 4595, close: 4600 },
], shortConfig);
check("does not use the same fill bar to claim an unknowable stop", stopBeforeLimitFill.status === "filled" && stopBeforeLimitFill.exitAt === null, JSON.stringify(stopBeforeLimitFill));

const targetTouchedOnWrongSide = replayRoundNumberLimit(signal, [
  { timestamp: "2026-08-24T10:05:00.000Z", open: 4648, high: 4605, low: 4599.60, close: 4602 },
  // Mid high is above 4620, but the modeled bid is only 4619.95.
  { timestamp: "2026-08-24T10:10:00.000Z", open: 4602, high: 4620.10, low: 4601, close: 4619 },
], shortConfig);
check("does not count a BUY target until the executable bid reaches it", targetTouchedOnWrongSide.status === "filled", JSON.stringify(targetTouchedOnWrongSide));

const sellSignal: RoundLimitBaseline = {
  ...signal,
  side: "sell",
  marketPrice: 4652,
  stopLoss: 4662,
  takeProfit: 4632,
};
const sellTargetTouchedOnWrongSide = replayRoundNumberLimit(sellSignal, [
  { timestamp: "2026-08-24T10:05:00.000Z", open: 4652, high: 4700.20, low: 4698, close: 4699 },
  // Mid low is below 4680, but the modeled ask is 4680.05.
  { timestamp: "2026-08-24T10:10:00.000Z", open: 4699, high: 4699.5, low: 4679.90, close: 4681 },
], shortConfig);
check("does not count a SELL target until the executable ask reaches it", sellTargetTouchedOnWrongSide.status === "filled", JSON.stringify(sellTargetTouchedOnWrongSide));

console.log("\nComparison and BTC boundary");
const btcPositive = buildRoundNumberCandidate({ ...signal, btcContext: { timestamp: "2026-08-24T10:00:00.000Z", returnPct: 4.2 } }, shortConfig);
const btcNegative = buildRoundNumberCandidate({ ...signal, btcContext: { timestamp: "2026-08-24T10:00:00.000Z", returnPct: -4.2 } }, shortConfig);
check("BTC context cannot authorize, veto, resize, or alter a Gold candidate", btcPositive.roundLevel === btcNegative.roundLevel && btcPositive.stopLoss === btcNegative.stopLoss && btcPositive.takeProfit === btcNegative.takeProfit);

const comparison = compareRoundNumberEntries(
  [signal, { ...signal, marketPrice: 4651, signalAt: "2026-08-24T10:30:00.000Z" }],
  (baseline) => baseline.marketPrice === 4648 ? filledAndTargeted : [],
  shortConfig,
);
check("reports both variants rather than filled limits alone", comparison.market.signals === 2 && comparison.roundLimit.signals === 2);
check("separates out-of-tolerance no-signals from eligible missed limits", comparison.roundLimit.noSignal === 1 && comparison.roundLimit.candidates === 1 && comparison.roundLimit.missedTrades === 0, JSON.stringify(comparison.roundLimit));
check("persists the exact frozen assumptions in every record", comparison.records.every((record) => record.assumptions.version === ROUND_NUMBER_LIMIT_CONFIG.version && record.assumptions.gridStep === 100));

console.log("\nBroker-compatible pending-order schema");
const proto = buildProtoRoot();
const newOrderType = proto.lookupType("ProtoOANewOrderReq");
const orderPayload = {
  payloadType: ProtoOAPayloadType.NEW_ORDER_REQ,
  ctidTraderAccountId: 700002,
  symbolId: 12,
  orderType: ProtoOAOrderType.LIMIT,
  tradeSide: 1,
  volume: 100,
  limitPrice: 4600,
  expirationTimestamp: Date.parse("2026-08-24T11:00:00.000Z"),
  stopLoss: 4590,
  takeProfit: 4620,
  label: "GRL_DEMO_round-test",
};
const decodedOrder = newOrderType.toObject(newOrderType.decode(newOrderType.encode(orderPayload).finish()), { longs: Number, defaults: true }) as any;
check("limit payload retains level, expiry, and broker-native protective levels", decodedOrder.orderType === ProtoOAOrderType.LIMIT && decodedOrder.limitPrice === 4600 && decodedOrder.expirationTimestamp === orderPayload.expirationTimestamp && decodedOrder.stopLoss === 4590 && decodedOrder.takeProfit === 4620);
check("cancel payload is available at cTrader's dedicated 2108 type", !!proto.lookupType("ProtoOACancelOrderReq") && ProtoOAPayloadType.CANCEL_ORDER_REQ === 2108);
const liveResearchApi: any = new CTraderAPI({ clientId: "x", clientSecret: "x", accessToken: "x", accountId: 1, isLive: true });
let liveLimitRejected = false;
try {
  await liveResearchApi.placeLimitOrder({ side: "buy", symbolId: 12, volume: 100, stopLoss: 4590, takeProfit: 4620, label: "must-not-live" }, 4600, Date.now() + 60_000);
} catch (error: any) {
  liveLimitRejected = error.message.includes("blocked on live");
}
check("research limit primitive refuses a live cTrader client before any broker call", liveLimitRejected);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);