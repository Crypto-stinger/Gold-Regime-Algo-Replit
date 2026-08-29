/**
 * Demo experiment safety contract.
 *
 * Covers the configuration boundary that must remain true even when no broker
 * connection is available: profiles are capped and versioned, demo runs carry
 * conservative hard limits, and the primary V16 account cannot be assigned.
 *
 * Run: SKIP_DB_INIT=true npx tsx server/__tests__/demo-experiments.test.ts
 */

import fs from "node:fs/promises";

process.env.NODE_ENV = "test";
process.env.SKIP_DB_INIT = "true";
process.env.CTRADER_ACCOUNT_ID = "700001";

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

const { storage } = await import("../storage");
const {
  DEMO_EXPERIMENT_PROFILES,
  DemoExperimentManager,
  DemoExperimentRunner,
  CLOSED_M5_BAR_DURATION_MS,
  hasReachedDemoDailyEntryCap,
  signalAtClosedM5Bar,
  roundLimitBrokerExpiryTimestamp,
} = await import("../demo-experiments");
const { buildRoundNumberCandidate, ROUND_NUMBER_LIMIT_CONFIG } = await import("../round-number-limit");

const created: any[] = [];
(storage as any).listDemoExperimentRuns = async () => [];
(storage as any).createDemoExperimentRun = async (run: any) => {
  created.push(run);
  return run;
};
(storage as any).recordDemoExperimentEvent = async () => {};
(storage as any).getDemoExperimentAllowedAccount = async (accountId: number) =>
  accountId === 700002 ? { account_id: accountId, is_demo: true, validated_at: new Date() } : null;

console.log("\nDemo profile registry");
check("contains four FTMO proxies plus the isolated round-limit research profile", DEMO_EXPERIMENT_PROFILES.length === 5, `found ${DEMO_EXPERIMENT_PROFILES.length}`);
check("every profile is explicitly versioned", DEMO_EXPERIMENT_PROFILES.every((profile: any) => typeof profile.version === "string" && profile.version.length > 0));
check("every profile publishes proxy assumptions", DEMO_EXPERIMENT_PROFILES.every((profile: any) => Array.isArray(profile.assumptions) && profile.assumptions.length >= 2));
check("every profile caps entries at three or fewer daily", DEMO_EXPERIMENT_PROFILES.every((profile: any) => profile.maxTradesPerDay > 0 && profile.maxTradesPerDay <= 3));
check("every profile declares a bounded session", DEMO_EXPERIMENT_PROFILES.every((profile: any) => profile.session.startHour >= 0 && profile.session.endHour <= 24 && profile.session.startHour < profile.session.endHour));
const roundProfile = DEMO_EXPERIMENT_PROFILES.find((profile: any) => profile.id === "round-number-limit-gold");
check("round-limit research profile is explicitly versioned and isolated", roundProfile?.version === "research-v1" && roundProfile?.kind === "round_limit");
check("round-limit profile documents expiry, hard protection, and BTC non-authority", roundProfile?.assumptions?.join(" ").includes("expires after 60 minutes") && roundProfile?.assumptions?.join(" ").includes("BTC is logged only"));

const closedM5OpenedAt = "2026-08-24T10:00:00.000Z";
const closedM5SignalAt = signalAtClosedM5Bar(closedM5OpenedAt);
const closedM5Candidate = buildRoundNumberCandidate({
  signalAt: closedM5SignalAt,
  side: "buy",
  marketPrice: 4648,
  stopLoss: 4638,
  takeProfit: 4668,
});
const submittedBrokerExpiry = roundLimitBrokerExpiryTimestamp(closedM5Candidate);
check(
  "submits a full 60-minute broker expiry from the closed M5 signal time, not its opening time",
  closedM5SignalAt === "2026-08-24T10:05:00.000Z" &&
    submittedBrokerExpiry - Date.parse(closedM5SignalAt) === ROUND_NUMBER_LIMIT_CONFIG.orderExpiryMs &&
    submittedBrokerExpiry - Date.parse(closedM5OpenedAt) === CLOSED_M5_BAR_DURATION_MS + ROUND_NUMBER_LIMIT_CONFIG.orderExpiryMs,
);
check(
  "unfilled durable limit attempts consume the daily demo entry cap",
  hasReachedDemoDailyEntryCap(0, 2, 2) && hasReachedDemoDailyEntryCap(1, 2, 2) && !hasReachedDemoDailyEntryCap(0, 1, 2),
);

console.log("\nAccount isolation");
const manager = new DemoExperimentManager();
let primaryRejected = false;
try {
  await manager.createRun("choon-chiat-consolidation", 700001);
} catch (error: any) {
  primaryRejected = error.message.includes("primary V16 account");
}
check("rejects assigning the primary V16 account", primaryRejected);

let unallowlistedRejected = false;
try {
  await manager.createRun("choon-chiat-consolidation", 700003);
} catch (error: any) {
  unallowlistedRejected = error.message.includes("broker-validated demo allowlist");
}
check("rejects accounts that have not passed broker demo allowlisting", unallowlistedRejected);

const run = await manager.createRun("choon-chiat-consolidation", 700002);
check("allows an independent demo-account assignment", run.accountId === 700002 || run.account_id === 700002);
check("persists a demo-only execution boundary", created[0]?.config?.environment === "demo" && created[0]?.metadata?.demoOnly === true);
check("uses broker-maximum sizing for demo experiments", created[0]?.config?.riskPerTradePct === null && created[0]?.config?.sizingMode === "broker_max");
check("persists the 1% daily and 2% total pause thresholds", created[0]?.config?.dailyLossPct === 1 && created[0]?.config?.totalDrawdownPct === 2);

console.log("\nRound-limit pending-order safety");
const pendingUpdates: any[] = [];
const pendingEvents: any[] = [];
const recoveredTrades: any[] = [];
const pendingLabel = "GRL_DEMO_round-restart";
const pendingOrder = {
  label: pendingLabel,
  status: "limit_pending",
  side: "buy",
  order_id: "444",
  payload: { orderKind: "limit", expiryAt: "2020-01-01T00:00:00.000Z" },
};
(storage as any).listDemoExperimentUnresolvedOrders = async () => [pendingOrder];
(storage as any).updateDemoExperimentOrder = async (label: string, updates: any) => pendingUpdates.push({ label, updates });
(storage as any).recordDemoExperimentEvent = async (event: any) => pendingEvents.push(event);
(storage as any).upsertDemoExperimentTrade = async (trade: any) => recoveredTrades.push(trade);

const expiringRunner: any = new DemoExperimentRunner({
  id: "round-expiry-run",
  profile_id: "round-number-limit-gold",
  account_id: 700002,
  initial_balance: 100000,
});
const expiringApi: any = {
  currentPositions: [],
  currentOrders: [{ orderId: 444, label: pendingLabel }],
  cancelOrder: async (orderId: number) => {
    check("uses the durable broker order ID when cancelling at expiry", orderId === 444);
    expiringApi.currentOrders = [];
  },
  reconcilePositions: async () => {},
};
expiringRunner.api = expiringApi;
const expiryBlocked = await expiringRunner.reconcilePendingLimitOrders();
check("expired pending order blocks a replacement signal during cancellation", expiryBlocked === true);
check("writes a durable expiry/cancel result only after broker reconciliation", pendingUpdates.some((u) => u.label === pendingLabel && u.updates.status === "expired" && u.updates.payload?.cancelConfirmed === true));

pendingUpdates.length = 0;
pendingEvents.length = 0;
recoveredTrades.length = 0;
const recoveredRunner: any = new DemoExperimentRunner({
  id: "round-recovery-run",
  profile_id: "round-number-limit-gold",
  account_id: 700002,
  initial_balance: 100000,
});
recoveredRunner.api = {
  currentPositions: [{
    positionId: 88,
    label: pendingLabel,
    entryPrice: 4600,
    volume: 100,
    stopLoss: 4590,
    takeProfit: 4620,
    openTimestamp: Date.parse("2026-08-24T10:05:00.000Z"),
  }],
};
(storage as any).listDemoExperimentTrades = async () => [];
await recoveredRunner.recoverStartupPositions();
check("restart adopts only the durable-label position with confirmed protection", recoveredTrades.length === 1 && recoveredTrades[0].positionId === "88" && recoveredTrades[0].stopLoss === 4590 && recoveredTrades[0].takeProfit === 4620);
check("restart records the recovered position as a confirmed order", pendingUpdates.some((u) => u.label === pendingLabel && u.updates.status === "confirmed" && u.updates.positionId === "88"));

pendingUpdates.length = 0;
pendingEvents.length = 0;
const interruptedRunner: any = new DemoExperimentRunner({
  id: "round-interrupted-run",
  profile_id: "round-number-limit-gold",
  account_id: 700002,
  initial_balance: 100000,
});
const interruptedOrder = {
  ...pendingOrder,
  status: "pending_submission",
  order_id: null,
  payload: { orderKind: "limit", expiryAt: "2030-01-01T00:00:00.000Z" },
};
(storage as any).listDemoExperimentUnresolvedOrders = async () => [interruptedOrder];
interruptedRunner.api = {
  currentPositions: [],
  currentOrders: [{ orderId: 445, label: pendingLabel }],
};
const interruptedBlocked = await interruptedRunner.reconcilePendingLimitOrders();
check("crash-window submission is recovered by label and blocks another limit signal", interruptedBlocked === true && pendingUpdates.some((u) => u.updates.status === "limit_pending" && u.updates.orderId === 445));

const storageSource = await fs.readFile(new URL("../storage.ts", import.meta.url), "utf8");
check(
  "production unresolved-order query includes every fail-closed pending state",
  ["pending_submission", "submitted", "ownership_unconfirmed", "limit_pending", "protective_orders_unconfirmed", "invalid_fill_risk", "confirmed"]
    .every((status) => storageSource.includes(`'${status}'`)),
);

pendingUpdates.length = 0;
pendingEvents.length = 0;
recoveredTrades.length = 0;
const eventFillRunner: any = new DemoExperimentRunner({
  id: "round-event-fill-run",
  profile_id: "round-number-limit-gold",
  account_id: 700002,
  initial_balance: 100000,
});
eventFillRunner.status = "running";
const eventFillOrder = {
  ...pendingOrder,
  payload: { orderKind: "limit", expiryAt: "2030-01-01T00:00:00.000Z" },
};
(storage as any).listDemoExperimentUnresolvedOrders = async () => [eventFillOrder];
(storage as any).listDemoExperimentTrades = async () =>
  recoveredTrades.map((trade) => ({ ...trade, position_id: trade.positionId }));
eventFillRunner.api = {
  currentOrders: [],
  currentPositions: [{
    positionId: 99,
    label: pendingLabel,
    entryPrice: 4600,
    volume: 100,
    stopLoss: 4590,
    takeProfit: 4620,
    openTimestamp: Date.parse("2026-08-24T10:05:00.000Z"),
  }],
};
eventFillRunner.onExecution();
while (eventFillRunner.executionReconciliation) {
  await new Promise((resolve) => setTimeout(resolve, 0));
}
check("real-time label-matched pending fill is adopted before unknown-position detection", eventFillRunner.status === "running" && recoveredTrades.some((trade) => trade.positionId === "99") && pendingUpdates.some((update) => update.updates.status === "confirmed"));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);