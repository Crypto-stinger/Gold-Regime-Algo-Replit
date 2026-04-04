import { getActiveCTraderAPI, getActiveLiveTrader, autoConnectAndTrade } from "./routes";
import { autoRefreshIfStale, getCachedData } from "./data-fetcher";

interface HealthCheck {
  name: string;
  status: "ok" | "warn" | "error";
  message: string;
  lastChecked: Date;
}

interface WatchdogState {
  running: boolean;
  lastCycle: Date | null;
  checks: HealthCheck[];
  fixes: { timestamp: Date; action: string; result: string }[];
  reconnectAttempts: number;
}

const state: WatchdogState = {
  running: false,
  lastCycle: null,
  checks: [],
  fixes: [],
  reconnectAttempts: 0,
};

const MAX_FIXES_LOG = 50;
const MAX_RECONNECT_ATTEMPTS = 5;
const WATCHDOG_INTERVAL = 2 * 60 * 1000;

let watchdogTimer: NodeJS.Timeout | null = null;

function logFix(action: string, result: string) {
  console.log(`[Watchdog] ${action}: ${result}`);
  state.fixes.push({ timestamp: new Date(), action, result });
  if (state.fixes.length > MAX_FIXES_LOG) {
    state.fixes = state.fixes.slice(-MAX_FIXES_LOG);
  }
}

async function checkCTraderConnection(): Promise<HealthCheck> {
  const api = getActiveCTraderAPI();
  if (!api) {
    return { name: "cTrader Connection", status: "warn", message: "No active API instance", lastChecked: new Date() };
  }

  if (!api.isConnected) {
    return { name: "cTrader Connection", status: "error", message: "WebSocket disconnected or not fully authenticated", lastChecked: new Date() };
  }

  return { name: "cTrader Connection", status: "ok", message: "Connected and authenticated", lastChecked: new Date() };
}

async function checkLiveTrader(): Promise<HealthCheck> {
  const trader = getActiveLiveTrader();
  if (!trader) {
    return { name: "Live Trader", status: "warn", message: "Not initialized", lastChecked: new Date() };
  }

  if (!trader.isRunning) {
    return { name: "Live Trader", status: "warn", message: "Stopped", lastChecked: new Date() };
  }

  const traderState = trader.getState();
  if (traderState.currentPrice === 0) {
    return { name: "Live Trader", status: "error", message: "Price stuck at $0 — no spot data", lastChecked: new Date() };
  }

  return { name: "Live Trader", status: "ok", message: `Running, price=$${traderState.currentPrice.toFixed(2)}, regime=${traderState.regime}`, lastChecked: new Date() };
}

async function checkDataFreshness(): Promise<HealthCheck> {
  const data = getCachedData();
  if (!data || data.h1.length === 0) {
    return { name: "Market Data", status: "error", message: "No H1 candle data loaded", lastChecked: new Date() };
  }

  const lastH1 = data.h1[data.h1.length - 1];
  const ageMinutes = (Date.now() - lastH1.timestamp) / 60000;

  if (ageMinutes > 48 * 60) {
    return { name: "Market Data", status: "error", message: `H1 data ${Math.round(ageMinutes / 60)}h stale`, lastChecked: new Date() };
  }

  if (ageMinutes > 24 * 60) {
    return { name: "Market Data", status: "warn", message: `H1 data ${Math.round(ageMinutes / 60)}h old`, lastChecked: new Date() };
  }

  return { name: "Market Data", status: "ok", message: `${data.h1.length} H1 bars, ${Math.round(ageMinutes / 60)}h old`, lastChecked: new Date() };
}

async function checkMemoryUsage(): Promise<HealthCheck> {
  const mem = process.memoryUsage();
  const heapMB = Math.round(mem.heapUsed / 1024 / 1024);
  const rssMB = Math.round(mem.rss / 1024 / 1024);

  if (rssMB > 900) {
    return { name: "Memory", status: "error", message: `RSS ${rssMB}MB — near limit`, lastChecked: new Date() };
  }

  if (rssMB > 600) {
    return { name: "Memory", status: "warn", message: `RSS ${rssMB}MB, heap ${heapMB}MB`, lastChecked: new Date() };
  }

  return { name: "Memory", status: "ok", message: `RSS ${rssMB}MB, heap ${heapMB}MB`, lastChecked: new Date() };
}

async function checkUptime(): Promise<HealthCheck> {
  const uptimeHours = process.uptime() / 3600;
  return {
    name: "Uptime",
    status: "ok",
    message: `${uptimeHours.toFixed(1)}h`,
    lastChecked: new Date(),
  };
}

async function autoFix() {
  const api = getActiveCTraderAPI();
  const trader = getActiveLiveTrader();

  if (api && !api.isConnected && state.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
    state.reconnectAttempts++;
    logFix("cTrader reconnect", `Attempt ${state.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}`);
    try {
      await autoConnectAndTrade();
      state.reconnectAttempts = 0;
      logFix("cTrader reconnect", "Success — connection restored");
    } catch (err: any) {
      logFix("cTrader reconnect", `Failed: ${err.message}`);
    }
  } else if (api && api.isConnected) {
    state.reconnectAttempts = 0;
  }

  if (!api && process.env.CTRADER_CLIENT_ID && state.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
    state.reconnectAttempts++;
    logFix("cTrader init", `No API instance, attempting connection (${state.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`);
    try {
      await autoConnectAndTrade();
      state.reconnectAttempts = 0;
      logFix("cTrader init", "Success");
    } catch (err: any) {
      logFix("cTrader init", `Failed: ${err.message}`);
    }
  }

  if (trader && trader.isRunning) {
    const ts = trader.getState();
    if (ts.currentPrice === 0) {
      logFix("Price seed", "Attempting to seed price from cached spot");
      try {
        if (api && api.currentSpot) {
          trader.onSpot(api.currentSpot);
          logFix("Price seed", `Seeded from cached spot: $${api.currentSpot.bid}`);
        }
      } catch (err: any) {
        logFix("Price seed", `Failed: ${err.message}`);
      }
    }
  }

  const data = getCachedData();
  if (data && data.h1.length > 0) {
    const lastH1 = data.h1[data.h1.length - 1];
    const ageHours = (Date.now() - lastH1.timestamp) / 3600000;
    if (ageHours > 48) {
      logFix("Data refresh", "Data is stale, triggering refresh");
      try {
        const refreshed = await autoRefreshIfStale();
        logFix("Data refresh", refreshed ? "Refreshed successfully" : "No refresh needed");
      } catch (err: any) {
        logFix("Data refresh", `Failed: ${err.message}`);
      }
    }
  }
}

async function runWatchdogCycle() {
  try {
    const checks = await Promise.all([
      checkCTraderConnection(),
      checkLiveTrader(),
      checkDataFreshness(),
      checkMemoryUsage(),
      checkUptime(),
    ]);

    state.checks = checks;
    state.lastCycle = new Date();

    const errors = checks.filter(c => c.status === "error");
    if (errors.length > 0) {
      console.log(`[Watchdog] ${errors.length} issue(s) detected: ${errors.map(e => `${e.name}: ${e.message}`).join(", ")}`);
      await autoFix();
    }
  } catch (err: any) {
    console.error("[Watchdog] Cycle error:", err.message);
  }
}

export function startWatchdog() {
  if (state.running) return;
  state.running = true;

  runWatchdogCycle();

  watchdogTimer = setInterval(runWatchdogCycle, WATCHDOG_INTERVAL);
  console.log(`[Watchdog] Started — checking system health every ${WATCHDOG_INTERVAL / 1000}s`);
}

export function stopWatchdog() {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
  state.running = false;
  console.log("[Watchdog] Stopped");
}

export function getWatchdogStatus() {
  return {
    running: state.running,
    lastCycle: state.lastCycle,
    checks: state.checks,
    recentFixes: state.fixes.slice(-10),
    reconnectAttempts: state.reconnectAttempts,
  };
}
