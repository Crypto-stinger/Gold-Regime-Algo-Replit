/**
 * The watchdog must recover a stopped trader after a broker reconnect without
 * overriding an operator's deliberate stop (which clears the trader instance).
 */
process.env.SKIP_DB_INIT = "true";
process.env.NODE_ENV = "test";

import { EventEmitter } from "events";
const { restartStoppedLiveTrader } = await import("../system-watchdog");
const { LiveTrader } = await import("../live-trader");
const { storage } = await import("../storage");
const { invalidateLockedParamsCache } = await import("../locked-params");

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

let starts = 0;
const api = { isConnected: true };
const stoppedTrader = {
  isRunning: false,
  async start() {
    starts++;
    this.isRunning = true;
  },
  stop() {
    this.isRunning = false;
  },
};

let activeTrader: object | null = stoppedTrader;
const isActive = (candidate: object) => activeTrader === candidate;
const resumed = await restartStoppedLiveTrader(api, stoppedTrader, isActive);
check("restarts a stopped trader when the broker session remains connected", resumed && starts === 1 && stoppedTrader.isRunning);

const noTraderRestart = await restartStoppedLiveTrader(api, null, isActive);
check("does not override an intentional stop with no active trader", noTraderRestart === false && starts === 1);

const disconnectedApiRestart = await restartStoppedLiveTrader({ isConnected: false }, {
  isRunning: false,
  async start() {
    starts++;
  },
  stop() {},
}, isActive);
check("does not start against a disconnected broker session", disconnectedApiRestart === false && starts === 1);

const alreadyRunningRestart = await restartStoppedLiveTrader(api, {
  isRunning: true,
  async start() {
    starts++;
  },
  stop() {},
}, isActive);
check("does not duplicate-start an already running trader", alreadyRunningRestart === false && starts === 1);

let rejected = false;
try {
  const incompleteTrader = {
    isRunning: false,
    async start() {},
    stop() {
      this.isRunning = false;
    },
  };
  activeTrader = incompleteTrader;
  await restartStoppedLiveTrader(api, incompleteTrader, isActive);
} catch (err: any) {
  rejected = err.message.includes("without entering the running state");
}
check("fails loudly when start returns without becoming active", rejected);

let releaseStaleStart!: () => void;
const staleStartEntered = new Promise<void>((resolve) => {
  releaseStaleStart = resolve;
});
let staleStopCalls = 0;
const staleTrader = {
  isRunning: false,
  async start() {
    await staleStartEntered;
    this.isRunning = true;
  },
  stop() {
    staleStopCalls++;
    this.isRunning = false;
  },
};
activeTrader = staleTrader;
const staleRestart = restartStoppedLiveTrader(api, staleTrader, isActive);
await new Promise((resolve) => setImmediate(resolve));
activeTrader = null; // Simulates an operator replacing/stopping this instance.
releaseStaleStart();
const staleRestarted = await staleRestart;
check(
  "cancels and cleans up when operator changes active trader during watchdog restart",
  staleRestarted === false && !staleTrader.isRunning && staleStopCalls === 1,
);

let allowSubscription!: () => void;
const subscriptionEntered = new Promise<void>((resolve) => {
  allowSubscription = resolve;
});
const apiStub = Object.assign(new EventEmitter(), {
  symbolId: 41,
  isConnected: true,
  currentPositions: [],
  currentSpot: null,
  spotsSubscribed: false,
  getStatus: () => ({ balance: 100000 }),
  getSymbolMeta: () => ({ symbolId: 41, digits: 2, minVolume: 100, stepVolume: 100, lotSize: 10000 }),
  refreshBalance: async () => 100000,
  subscribeSpots: async () => subscriptionEntered,
  subscribeTrendbars: async () => {},
  reconcilePositions: async () => {},
});
(storage as any).getLockedParams = async () => ({
  _v2Applied: true, _v3Applied: true, _v4Applied: true, _v5Applied: true, _v6Applied: true,
  _v7Applied: true, _v8Applied: true, _v9Applied: true, _v10Applied: true, _v11Applied: true,
  _v12Applied: true, _v13Applied: true, _v14Applied: true, _v15Applied: true, _v15_1Applied: true,
  _v16Applied: true, startingBalance: 100000,
});
(storage as any).getTradeCountsByPeriod = async () => ({ today: 0, allTime: 0, pnlToday: 0, pnlAllTime: 0 });
(storage as any).getTrailingConsecutiveLosses = async () => ({ streak: 0, lastLossAt: null });
invalidateLockedParamsCache();
const lifecycleTrader: any = new LiveTrader(apiStub);
lifecycleTrader.loadHistoricalData = async () => {};
const inFlightStart = lifecycleTrader.start();
await new Promise((resolve) => setImmediate(resolve));
lifecycleTrader.stop();
allowSubscription();
let cancelled = false;
try {
  await inFlightStart;
} catch (err: any) {
  cancelled = err.message.includes("cancelled by operator stop");
}
check(
  "operator stop during awaited restart leaves no live listeners or timers",
  cancelled &&
    !lifecycleTrader.isRunning &&
    apiStub.listenerCount("spot") === 0 &&
    apiStub.listenerCount("execution") === 0 &&
    apiStub.listenerCount("trendbar") === 0 &&
    apiStub.listenerCount("reconnected") === 0 &&
    lifecycleTrader.barCheckInterval === null &&
    lifecycleTrader.dbReconcileInterval === null,
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);