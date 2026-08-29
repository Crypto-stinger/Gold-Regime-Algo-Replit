import { randomUUID } from "crypto";
import {
  CTraderAPI,
  ProtoOATrendbarPeriod,
  type CTraderConfig,
  type Position,
  type SpotPrice,
  type TradeSignal,
} from "./ctrader-api";
import { getActiveAccessToken } from "./ctrader-token-manager";
import { storage } from "./storage";
import { isPlausiblePrice, isValidOhlc, isWithinPriceBand, XAUUSD_PRICE_BAND } from "./price-safety";
import {
  ROUND_NUMBER_LIMIT_CONFIG,
  buildRoundNumberCandidate,
  type RoundLimitCandidate,
} from "./round-number-limit";

type Candle = { timestamp: string; open: number; high: number; low: number; close: number; volume: number };
type Side = "buy" | "sell";
type RunStatus = "stopped" | "starting" | "running" | "paused" | "faulted";
type ProfileKind = "consolidation" | "swing" | "surgical" | "machine" | "round_limit";
export const CLOSED_M5_BAR_DURATION_MS = 5 * 60_000;

/**
 * cTrader trendbar timestamps identify the bar opening time. A signal based on
 * a completed M5 bar therefore exists at its close, not its opening timestamp.
 */
export function signalAtClosedM5Bar(openedAt: string): string {
  const openTime = Date.parse(openedAt);
  if (!Number.isFinite(openTime)) throw new Error("Closed M5 bar has an invalid opening timestamp");
  return new Date(openTime + CLOSED_M5_BAR_DURATION_MS).toISOString();
}

/** The exact validated expiry sent to cTrader for a research limit order. */
export function roundLimitBrokerExpiryTimestamp(candidate: RoundLimitCandidate): number {
  const expiry = Date.parse(candidate.expiresAt || "");
  if (!Number.isFinite(expiry)) throw new Error("Round-limit candidate has an invalid expiry timestamp");
  return expiry;
}

export type DemoExperimentProfile = {
  id: string;
  version: string;
  name: string;
  kind: ProfileKind;
  session: { timeZone: string; startHour: number; endHour: number };
  rewardRatio: number;
  maxTradesPerDay: number;
  assumptions: string[];
};

// These are deliberately labelled operational proxies. FTMO's published
// profiles do not disclose sufficient deterministic rules to claim a literal
// reproduction, so every proxy has a stable version and a visible assumption
// set. A changed interpretation must create a new version.
export const DEMO_EXPERIMENT_PROFILES: DemoExperimentProfile[] = [
  {
    id: "choon-chiat-consolidation",
    version: "v1",
    name: "Choon Chiat · Gold consolidation",
    kind: "consolidation",
    session: { timeZone: "Europe/London", startHour: 7, endHour: 17 },
    rewardRatio: 1,
    maxTradesPerDay: 3,
    assumptions: [
      "M30 support/resistance is the high/low of the previous eight completed M30 bars.",
      "A valid M5 bounce closes back into the range after touching the relevant edge.",
      "Bollinger Bands (20, 2σ) and RSI(14) are deterministic confirmation filters.",
      "The published no-SL/no-TP practice is replaced by a mandatory ATR-buffered stop and 1R target.",
    ],
  },
  {
    id: "one-market-gold-swing",
    version: "proxy-v1",
    name: "One-market Gold swing · proxy",
    kind: "swing",
    session: { timeZone: "Europe/London", startHour: 12, endHour: 20 },
    rewardRatio: 2,
    maxTradesPerDay: 2,
    assumptions: [
      "The published profile lacks a deterministic entry; this proxy uses an M30 trend-aligned range-edge rejection.",
      "Trend alignment is the latest completed M30 close relative to its 20-period SMA.",
      "Each entry has an ATR-buffered hard stop and a fixed 2R protective target.",
    ],
  },
  {
    id: "surgical-gold-scalp",
    version: "proxy-v1",
    name: "Surgical Gold scalp · proxy",
    kind: "surgical",
    session: { timeZone: "Europe/London", startHour: 9, endHour: 14 },
    rewardRatio: 0.8,
    maxTradesPerDay: 3,
    assumptions: [
      "The published profile omits rules; this proxy requires a pronounced M5 rejection wick at a recent M30 range edge.",
      "The target is deliberately modest (0.8R) and every trade has an ATR-buffered hard stop.",
      "Signals outside the stated platform-time window are rejected.",
    ],
  },
  {
    id: "machine-gold-scalper",
    version: "proxy-v1",
    name: "Machine-like Gold scalp · proxy",
    kind: "machine",
    session: { timeZone: "Europe/Paris", startHour: 16, endHour: 20 },
    rewardRatio: 0.7,
    maxTradesPerDay: 3,
    assumptions: [
      "The published method contains manual intervention; this proxy replaces it with a deterministic momentum-and-volume confirmation.",
      "The public fixed 0.51-lot detail is not copied; the broker-validated risk cap selects volume.",
      "An ATR-buffered hard stop and 0.7R target replace discretionary exits.",
    ],
  },
  {
    id: "round-number-limit-gold",
    version: "research-v1",
    name: "Gold round-number limit · research",
    kind: "round_limit",
    session: { timeZone: "UTC", startHour: 7, endHour: 21 },
    rewardRatio: 1,
    maxTradesPerDay: 2,
    assumptions: [
      "This is an isolated A/B entry-timing study, not a V16 strategy change or a claim that any round number is support/resistance.",
      "A qualifying rejection signal creates a resting limit only at the favorable 100-dollar grid level within a frozen 50-dollar tolerance.",
      "Every pending order expires after 60 minutes, has broker-native hard protection, and is cancelled/reconciled before another entry can be considered.",
      "BTC is logged only as timestamped context and cannot create, authorize, veto, or resize a Gold order.",
    ],
  },
];

const DAILY_LOSS_PCT = 1;
const TOTAL_DRAWDOWN_PCT = 2;
const MAX_OPEN_POSITIONS = 1;

function numberValue(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function average(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function standardDeviation(values: number[]): number {
  if (!values.length) return 0;
  const mean = average(values);
  return Math.sqrt(average(values.map((value) => (value - mean) ** 2)));
}

function simpleMovingAverage(values: number[], period: number): number {
  if (values.length < period) return 0;
  return average(values.slice(-period));
}

function rsi(candles: Candle[], period = 14): number {
  if (candles.length < period + 1) return 50;
  const closes = candles.slice(-(period + 1)).map((candle) => candle.close);
  let gains = 0;
  let losses = 0;
  for (let i = 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gains += delta;
    else losses -= delta;
  }
  if (losses === 0) return 100;
  const relativeStrength = gains / losses;
  return 100 - (100 / (1 + relativeStrength));
}

function atr(candles: Candle[], period = 14): number {
  if (candles.length < period + 1) return 0;
  const bars = candles.slice(-(period + 1));
  const ranges = bars.slice(1).map((bar, index) => {
    const previousClose = bars[index].close;
    return Math.max(bar.high - bar.low, Math.abs(bar.high - previousClose), Math.abs(bar.low - previousClose));
  });
  return average(ranges);
}

function hourForZone(date: Date, timeZone: string): number {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Number(formatted.find((part) => part.type === "hour")?.value ?? "0");
}

function inSession(profile: DemoExperimentProfile, now: Date): boolean {
  const hour = hourForZone(now, profile.session.timeZone);
  return hour >= profile.session.startHour && hour < profile.session.endHour;
}

export function hasReachedDemoDailyEntryCap(
  completedOrOpenTradesToday: number,
  durableOrderAttemptsToday: number,
  maxTradesPerDay: number,
): boolean {
  return Math.max(completedOrOpenTradesToday, durableOrderAttemptsToday) >= maxTradesPerDay;
}

function quantizeVolume(rawVolume: number, minVolume: number, stepVolume: number, maxVolume: number): number {
  if (!Number.isFinite(rawVolume) || rawVolume < minVolume || minVolume <= 0 || stepVolume <= 0) return 0;
  const capped = Math.min(rawVolume, maxVolume || rawVolume);
  return minVolume + Math.floor((capped - minVolume) / stepVolume) * stepVolume;
}

function profileById(profileId: string): DemoExperimentProfile | undefined {
  return DEMO_EXPERIMENT_PROFILES.find((profile) => profile.id === profileId);
}

/** Both configured identifiers must be excluded. CTRADER_ACCOUNT_ID can be a
 * visible login/account number, so resolve it against the broker list too. */
function canonicalV16AccountIds(accounts: any[] = []): Set<string> {
  const ids = new Set(
    [process.env.CTRADER_API_ACCOUNT_ID, process.env.CTRADER_ACCOUNT_ID]
      .map((value) => String(value || "").trim())
      .filter(Boolean),
  );
  const visibleAccount = String(process.env.CTRADER_ACCOUNT_ID || "").trim();
  for (const account of accounts) {
    if (visibleAccount && String(account.traderLogin || "") === visibleAccount) {
      ids.add(String(account.ctidTraderAccountId));
    }
  }
  return ids;
}

function generateSignal(profile: DemoExperimentProfile, m5: Candle[], m30: Candle[], spot: SpotPrice): {
  side: Side;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  reason: string;
  context: Record<string, any>;
} | null {
  // The latest historical bar may still be forming. Trade only the last
  // completed bar and use the live bid/ask solely for the executable price.
  const m5Closed = m5.slice(0, -1);
  const m30Closed = m30.slice(0, -1);
  if (m5Closed.length < 25 || m30Closed.length < 24) return null;

  const latest = m5Closed[m5Closed.length - 1];
  const previous = m5Closed[m5Closed.length - 2];
  const contextBars = m30Closed.slice(-8);
  const m5Atr = atr(m5Closed);
  const m30Atr = atr(m30Closed);
  if (!m5Atr || !m30Atr || !isValidOhlc(latest)) return null;

  const support = Math.min(...contextBars.map((bar) => bar.low));
  const resistance = Math.max(...contextBars.map((bar) => bar.high));
  const rangeWidth = resistance - support;
  if (rangeWidth < m30Atr * 0.45 || rangeWidth > m30Atr * 2.5) return null;

  const closes = m5Closed.map((bar) => bar.close);
  const bbMean = simpleMovingAverage(closes, 20);
  const bbStdDev = standardDeviation(closes.slice(-20));
  const lowerBand = bbMean - bbStdDev * 2;
  const upperBand = bbMean + bbStdDev * 2;
  const rsiValue = rsi(m5Closed);
  const trendSma = simpleMovingAverage(m30Closed.map((bar) => bar.close), 20);
  const body = Math.max(Math.abs(latest.close - latest.open), 0.00001);
  const lowerWick = Math.min(latest.open, latest.close) - latest.low;
  const upperWick = latest.high - Math.max(latest.open, latest.close);
  const volumeAverage = average(m5Closed.slice(-20).map((bar) => bar.volume || 0));
  const zone = Math.max(m5Atr * 0.35, 0.15);
  const buyBounce =
    latest.low <= support + zone &&
    latest.close > latest.open &&
    latest.close > previous.close &&
    latest.close >= lowerBand &&
    rsiValue >= 35 && rsiValue <= 58;
  const sellBounce =
    latest.high >= resistance - zone &&
    latest.close < latest.open &&
    latest.close < previous.close &&
    latest.close <= upperBand &&
    rsiValue >= 42 && rsiValue <= 65;

  let side: Side | null = buyBounce ? "buy" : sellBounce ? "sell" : null;
  if (!side) return null;
  if (profile.kind === "swing") {
    if ((side === "buy" && latest.close <= trendSma) || (side === "sell" && latest.close >= trendSma)) return null;
  }
  if (profile.kind === "surgical") {
    if ((side === "buy" && lowerWick < body * 1.2) || (side === "sell" && upperWick < body * 1.2)) return null;
  }
  if (profile.kind === "machine") {
    if (volumeAverage <= 0 || latest.volume < volumeAverage * 1.15) return null;
  }

  const entryPrice = side === "buy" ? spot.ask : spot.bid;
  const rawStop = side === "buy"
    ? Math.min(latest.low, support) - m5Atr * 0.35
    : Math.max(latest.high, resistance) + m5Atr * 0.35;
  const stopDistance = Math.abs(entryPrice - rawStop);
  if (!Number.isFinite(stopDistance) || stopDistance < 0.25 || stopDistance > m5Atr * 3.5) return null;
  const takeProfit = side === "buy"
    ? entryPrice + stopDistance * profile.rewardRatio
    : entryPrice - stopDistance * profile.rewardRatio;

  return {
    side,
    entryPrice,
    stopLoss: rawStop,
    takeProfit,
    reason: `${profile.kind}_range_edge_rejection`,
    context: {
      support, resistance, rangeWidth, m5Atr, m30Atr, rsi: rsiValue,
      lowerBand, upperBand, trendSma, body, lowerWick, upperWick,
      volume: latest.volume, volumeAverage, closedBarAt: latest.timestamp,
    },
  };
}

export class DemoExperimentRunner {
  private api: CTraderAPI | null = null;
  private status: RunStatus = "stopped";
  private symbolId = 0;
  private minVolume = 0;
  private stepVolume = 0;
  private maxVolume = 0;
  private initialBalance = 0;
  private lastSpot: SpotPrice | null = null;
  private lastCompletedBar = "";
  private lastRefreshSlot = -1;
  private interval: NodeJS.Timeout | null = null;
  private busy = false;
  private placingOrder = false;
  private executionReconciliation = false;
  private stopRequested = false;
  private cyclePromise: Promise<void> | null = null;
  private lastError: string | null = null;
  private startedAt: Date | null = null;
  private readonly profile: DemoExperimentProfile;

  constructor(private readonly run: any) {
    const profile = profileById(run.profile_id);
    if (!profile) throw new Error(`Unknown demo experiment profile: ${run.profile_id}`);
    this.profile = profile;
    this.initialBalance = numberValue(run.initial_balance);
  }

  getState() {
    const apiStatus = this.api?.getStatus();
    return {
      id: this.run.id,
      profileId: this.profile.id,
      profileName: this.profile.name,
      profileVersion: this.profile.version,
      accountId: Number(this.run.account_id),
      status: this.status,
      symbolId: this.symbolId || null,
      connected: this.api?.isConnected || false,
      balance: apiStatus?.balance ?? null,
      positions: apiStatus?.positions ?? [],
      lastSpot: this.lastSpot,
      lastCompletedBar: this.lastCompletedBar || null,
      lastError: this.lastError,
      startedAt: this.startedAt?.toISOString() ?? this.run.started_at ?? null,
      assumptions: this.profile.assumptions,
    };
  }

  private async event(eventType: string, severity = "info", reason?: string, payload?: Record<string, any>) {
    await storage.recordDemoExperimentEvent({
      runId: this.run.id,
      accountId: Number(this.run.account_id),
      eventType,
      severity,
      reason: reason || null,
      payload: payload || {},
    });
  }

  private async setStatus(status: RunStatus, reason?: string) {
    this.status = status;
    if (reason) this.lastError = reason;
    await storage.updateDemoExperimentRun(this.run.id, {
      status,
      pauseReason: reason || null,
      stoppedAt: status === "stopped" || status === "paused" || status === "faulted" ? new Date() : undefined,
    });
  }

  async start() {
    if (this.status === "running" || this.status === "starting") return;
    this.stopRequested = false;
    const accountId = Number(this.run.account_id);
    if (!Number.isInteger(accountId) || accountId <= 0) throw new Error("Experiment account ID is invalid.");
    if (canonicalV16AccountIds().has(String(accountId))) {
      throw new Error("Primary V16 account is permanently excluded from demo experiments.");
    }

    const clientId = process.env.CTRADER_CLIENT_ID;
    const clientSecret = process.env.CTRADER_CLIENT_SECRET;
    const accessToken = (await getActiveAccessToken()) || process.env.CTRADER_ACCESS_TOKEN;
    if (!clientId || !clientSecret || !accessToken) throw new Error("cTrader authorization is unavailable. Re-authorize before starting a demo experiment.");

    this.status = "starting";
    await storage.updateDemoExperimentRun(this.run.id, { status: "starting", pauseReason: null });
    const config: CTraderConfig = {
      clientId,
      clientSecret,
      accessToken,
      accountId,
      // The experiment manager never accepts a real-trading host. This is a
      // hard-coded execution boundary, not a client-controlled request field.
      isLive: false,
    };
    this.api = new CTraderAPI(config);
    try {
      await this.api.connect();
      const brokerAccounts = await this.api.getAccounts();
      const brokerAccount = brokerAccounts.find((account: any) => String(account.ctidTraderAccountId) === String(accountId));
      if (!brokerAccount || brokerAccount.isLive !== false || canonicalV16AccountIds(brokerAccounts).has(String(accountId))) {
        throw new Error("Account failed demo-only validation or belongs to V16. Experiment order placement is blocked.");
      }
      await storage.upsertDemoExperimentAllowedAccount({
        accountId,
        traderLogin: brokerAccount.traderLogin ? String(brokerAccount.traderLogin) : null,
        brokerName: brokerAccount.brokerName || null,
        isDemo: true,
        metadata: { brokerValidatedAt: new Date().toISOString(), isLive: false },
      });
      const symbol = await this.api.resolveSymbol("XAUUSD", ["XAU/USD"], XAUUSD_PRICE_BAND);
      if (!symbol.minVolume || !symbol.stepVolume || !symbol.maxVolume) {
        throw new Error("Broker volume grid is incomplete; experiment order placement is blocked.");
      }
      this.symbolId = symbol.symbolId;
      this.minVolume = symbol.minVolume;
      this.stepVolume = symbol.stepVolume;
      this.maxVolume = symbol.maxVolume;
      await this.api.subscribeSpots(symbol.symbolId);
      this.api.on("spot", this.onSpot);
      this.api.on("disconnected", this.onDisconnected);
      this.api.on("execution", this.onExecution);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      this.lastSpot = this.api.currentSpot;
      const validated = await this.api.validateAccount(100, 1_000_000_000);
      this.initialBalance = this.initialBalance || numberValue(validated.balance);
      if (!this.initialBalance) throw new Error("Broker returned no positive demo-account balance.");

      await this.api.reconcilePositions();
      await this.recoverStartupPositions();

      this.startedAt = this.run.started_at ? new Date(this.run.started_at) : new Date();
      await storage.updateDemoExperimentRun(this.run.id, {
        status: "running",
        symbolId: this.symbolId,
        initialBalance: this.initialBalance,
        lastBalance: this.initialBalance,
        startedAt: this.run.started_at ? undefined : this.startedAt,
        pauseReason: null,
        metadata: {
          ...(this.run.metadata || {}),
          demoOnly: true,
          brokerHost: "demo",
          minVolume: this.minVolume,
          stepVolume: this.stepVolume,
          maxVolume: this.maxVolume,
          startedWithBalance: this.initialBalance,
        },
      });
      this.status = "running";
      await this.event("runner_started", "info", undefined, { symbolId: this.symbolId, balance: this.initialBalance });
      this.interval = setInterval(() => { void this.cycle(); }, 60_000);
      await this.cycle();
    } catch (error: any) {
      await this.fault(error.message || String(error));
      throw error;
    }
  }

  async pause(reason: string) {
    if (this.status === "paused" || this.status === "stopped") return;
    this.stopRequested = true;
    this.clearInterval();
    if (this.cyclePromise) await this.cyclePromise;
    await this.pauseFromCycle(reason);
  }

  private async pauseFromCycle(reason: string) {
    if (this.status === "paused" || this.status === "stopped") return;
    this.clearInterval();
    await this.setStatus("paused", reason);
    await this.event("runner_paused", "warning", reason);
  }

  async stop(reason = "operator_stop") {
    // Fence new orders first, then wait for any already-submitted order to be
    // reconciled and persisted before severing the broker connection.
    this.stopRequested = true;
    this.clearInterval();
    if (this.cyclePromise) await this.cyclePromise;
    this.detach();
    this.api?.disconnect();
    this.api = null;
    this.status = "stopped";
    await storage.updateDemoExperimentRun(this.run.id, { status: "stopped", pauseReason: reason, stoppedAt: new Date() });
    await this.event("runner_stopped", "info", reason);
  }

  /**
   * Recovery after a process/socket interruption. A durable label is written
   * before every submission, so a broker position may be adopted only when it
   * matches that exact pending label (or a previously persisted position ID).
   * Anything else remains an unknown position and blocks the runner.
   */
  private async recoverStartupPositions() {
    if (!this.api) return;
    const [knownTrades, pendingOrders] = await Promise.all([
      storage.listDemoExperimentTrades(this.run.id, 500),
      storage.listDemoExperimentUnresolvedOrders(this.run.id),
    ]);
    const ownedPositionIds = new Set(knownTrades.filter((trade) => trade.status === "open").map((trade) => String(trade.position_id)));
    const pendingByLabel = new Map(pendingOrders.map((order) => [String(order.label), order]));
    for (const position of this.api.currentPositions) {
      if (ownedPositionIds.has(String(position.positionId))) continue;
      const order = position.label ? pendingByLabel.get(position.label) : undefined;
      if (!order) {
        throw new Error("Experiment account already has an unowned open position. The runner will not claim or manage it.");
      }
      if (!position.stopLoss || !position.takeProfit) {
        await storage.updateDemoExperimentOrder(order.label, { status: "protective_orders_unconfirmed", positionId: String(position.positionId) });
        throw new Error("Recovered order lacks confirmed broker protective levels.");
      }
      const actualRisk = Math.abs(position.entryPrice - position.stopLoss) * (position.volume / 100);
      if (!Number.isFinite(actualRisk)) throw new Error("Recovered order has invalid broker risk geometry.");
      await storage.upsertDemoExperimentTrade({
        runId: this.run.id,
        accountId: Number(this.run.account_id),
        positionId: String(position.positionId),
        label: order.label,
        side: order.side === "sell" ? "sell" : "buy",
        status: "open",
        entryPrice: position.entryPrice,
        volume: position.volume,
        stopLoss: position.stopLoss,
        takeProfit: position.takeProfit,
        openedAt: new Date(position.openTimestamp),
        details: { pendingOrderRecovery: true, orderPayload: order.payload || {}, actualRisk, sizingMode: "broker_max" },
      });
      await storage.updateDemoExperimentOrder(order.label, { status: "confirmed", positionId: String(position.positionId), payload: { recoveredAfterInterruption: true, actualRisk } });
      await this.event("pending_order_recovered", "warning", "broker_position_recovered_after_interruption", { positionId: position.positionId, label: order.label });
      ownedPositionIds.add(String(position.positionId));
    }
  }

  private clearInterval() {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
  }

  private detach() {
    if (!this.api) return;
    this.api.off("spot", this.onSpot);
    this.api.off("disconnected", this.onDisconnected);
    this.api.off("execution", this.onExecution);
  }

  private async fault(reason: string) {
    this.clearInterval();
    this.status = "faulted";
    this.lastError = reason;
    await storage.updateDemoExperimentRun(this.run.id, { status: "faulted", pauseReason: reason, stoppedAt: new Date() });
    await this.event("runner_faulted", "error", reason);
  }

  private onSpot = (spot: SpotPrice) => {
    if (spot.symbolId === this.symbolId) this.lastSpot = spot;
  };

  private onDisconnected = () => {
    void this.pause("broker_disconnected");
  };

  private onExecution = () => {
    if (this.status === "running" && !this.placingOrder) void this.reconcileExecutionEvent();
  };

  /**
   * cTrader updates its in-memory position list before emitting a fill event.
   * A pending round limit therefore has to be adopted by its durable label
   * before generic ownership detection runs, or the valid fill looks unknown
   * during the one-cycle persistence race.
   */
  private async reconcileExecutionEvent() {
    if (this.executionReconciliation) return;
    this.executionReconciliation = true;
    try {
      await this.reconcilePendingLimitOrders();
      if (this.status === "running") await this.reconcileOwnedTrades();
    } catch (error: any) {
      await this.fault(error?.message || String(error));
    } finally {
      this.executionReconciliation = false;
    }
  }

  private async cycle() {
    if (this.cyclePromise) return this.cyclePromise;
    if (this.status !== "running" || !this.api?.isConnected || this.stopRequested) return;
    this.cyclePromise = this.runCycle().finally(() => {
      this.cyclePromise = null;
    });
    return this.cyclePromise;
  }

  private async runCycle() {
    if (this.busy || this.status !== "running" || !this.api?.isConnected || this.stopRequested) return;
    this.busy = true;
    try {
      await this.api.reconcilePositions();
      if (this.stopRequested) return;
      if (await this.reconcilePendingLimitOrders()) return;
      if (this.stopRequested) return;
      await this.reconcileOwnedTrades();
      if (this.stopRequested) return;
      const status = this.api.getStatus();
      const balance = numberValue(status.balance);
      if (!balance) throw new Error("Broker balance is unavailable; runner paused.");
      await storage.updateDemoExperimentRun(this.run.id, { lastBalance: balance });

      const now = new Date();
      const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).getTime();
      const [allTrades, durableOrderAttemptsToday] = await Promise.all([
        storage.listDemoExperimentTrades(this.run.id, 500),
        storage.countDemoExperimentOrderAttempts(this.run.id, new Date(dayStart)),
      ]);
      const openTrades = allTrades.filter((trade) => trade.status === "open");
      if (openTrades.length > MAX_OPEN_POSITIONS || status.positions.length > MAX_OPEN_POSITIONS) {
        await this.pauseFromCycle("position_limit_or_unknown_position");
        return;
      }
      const realizedPnl = allTrades
        .filter((trade) => trade.status === "closed")
        .reduce((sum, trade) => sum + numberValue(trade.pnl), 0);
      const dailyPnl = allTrades
        .filter((trade) => trade.status === "closed" && new Date(trade.closed_at || trade.updated_at).getTime() >= dayStart)
        .reduce((sum, trade) => sum + numberValue(trade.pnl), 0);
      if (dailyPnl <= -(this.initialBalance * DAILY_LOSS_PCT / 100)) {
        await this.pauseFromCycle("daily_loss_limit");
        return;
      }
      if (balance <= this.initialBalance * (1 - TOTAL_DRAWDOWN_PCT / 100) || realizedPnl <= -(this.initialBalance * TOTAL_DRAWDOWN_PCT / 100)) {
        await this.pauseFromCycle("experiment_drawdown_limit");
        return;
      }
      if (openTrades.length > 0) return;
      if (!this.lastSpot || Date.now() - this.lastSpot.timestamp > 90_000 || !isWithinPriceBand(this.lastSpot.bid, XAUUSD_PRICE_BAND) || !isWithinPriceBand(this.lastSpot.ask, XAUUSD_PRICE_BAND)) {
        await this.pauseFromCycle("stale_or_invalid_broker_quote");
        return;
      }
      const tradesToday = allTrades.filter((trade) => new Date(trade.opened_at || trade.created_at).getTime() >= dayStart).length;
      // A pending limit is a real demo entry attempt even if it expires without
      // becoming a position. Count its durable pre-submission intent so no-fill
      // outcomes cannot bypass the profile's daily cap.
      if (hasReachedDemoDailyEntryCap(tradesToday, durableOrderAttemptsToday, this.profile.maxTradesPerDay)) return;
      if (!inSession(this.profile, now)) return;

      const slot = Math.floor(Date.now() / (5 * 60_000));
      if (slot === this.lastRefreshSlot) return;
      const [m5, m30] = await Promise.all([
        this.api.getHistoricalTrendbars(this.symbolId, ProtoOATrendbarPeriod.M5, Date.now() - 48 * 60 * 60_000, Date.now()),
        this.api.getHistoricalTrendbars(this.symbolId, ProtoOATrendbarPeriod.M30, Date.now() - 10 * 24 * 60 * 60_000, Date.now()),
      ]);
      if (this.stopRequested) return;
      const lastClosed = m5[m5.length - 2];
      if (!lastClosed || !isValidOhlc(lastClosed) || !isPlausiblePrice(lastClosed.close, this.lastSpot.bid)) {
        await this.pauseFromCycle("invalid_or_misaligned_broker_candle");
        return;
      }
      this.lastRefreshSlot = slot;
      this.lastCompletedBar = lastClosed.timestamp;
      const candidate = generateSignal(this.profile, m5, m30, this.lastSpot);
      if (!candidate) return;
      const roundLimitSignalAt = this.profile.kind === "round_limit"
        ? signalAtClosedM5Bar(lastClosed.timestamp)
        : null;

      const roundCandidate = this.profile.kind === "round_limit"
        ? buildRoundNumberCandidate({
          signalAt: roundLimitSignalAt!,
          side: candidate.side,
          marketPrice: (this.lastSpot.bid + this.lastSpot.ask) / 2,
          stopLoss: candidate.stopLoss,
          takeProfit: candidate.takeProfit,
          regime: "demo_range_edge_rejection",
          session: "UTC_07_21",
          // BTC is intentionally never read from the candidate or runner
          // decision path. The null context is persisted to make that boundary
          // auditable rather than inferring a directional relationship.
          btcContext: null,
        })
        : null;
      if (roundCandidate?.decision === "no_signal") {
        await this.event("round_limit_no_signal", "info", roundCandidate.reason, { candidate: roundCandidate });
        return;
      }
      const executableCandidate = roundCandidate?.decision === "candidate"
        ? {
          ...candidate,
          entryPrice: roundCandidate.roundLevel!,
          stopLoss: roundCandidate.stopLoss!,
          takeProfit: roundCandidate.takeProfit!,
          reason: "round_number_limit_candidate",
          context: {
            ...candidate.context,
            roundNumber: roundCandidate,
            closedBarOpenedAt: lastClosed.timestamp,
            signalAt: roundLimitSignalAt,
          },
        }
        : candidate;

      const stopDistance = Math.abs(executableCandidate.entryPrice - executableCandidate.stopLoss);
      // Demo accounts are the controlled risk sandbox. Use the broker's
      // validated maximum volume rather than the old artificial 0.25% cap.
      const requestedVolume = this.maxVolume;
      const volume = quantizeVolume(requestedVolume, this.minVolume, this.stepVolume, this.maxVolume);
      const estimatedRisk = stopDistance * (volume / 100);
      if (!volume || estimatedRisk <= 0) {
        await this.event("signal_blocked", "warning", "broker_maximum_volume_unavailable", { candidate: executableCandidate, requestedVolume, volume, estimatedRisk });
        return;
      }

      const label = `GRL_DEMO_${this.profile.id.slice(0, 12)}_${this.run.id.slice(0, 8)}_${Date.now()}`;
      const signal: TradeSignal = {
        side: executableCandidate.side,
        symbolId: this.symbolId,
        volume,
        stopLoss: executableCandidate.stopLoss,
        takeProfit: executableCandidate.takeProfit,
        label,
        entryPrice: executableCandidate.entryPrice,
      };
      await this.event("entry_signal", "info", executableCandidate.reason, {
        ...executableCandidate,
        roundLimit: roundCandidate,
        volume,
        estimatedRisk,
        sizingMode: "broker_max",
        label,
      });
      if (this.stopRequested) return;
      await storage.recordDemoExperimentOrder({
        runId: this.run.id,
        accountId: Number(this.run.account_id),
        label,
        side: executableCandidate.side,
        symbolId: this.symbolId,
        volume,
        entryPrice: executableCandidate.entryPrice,
        stopLoss: executableCandidate.stopLoss,
        takeProfit: executableCandidate.takeProfit,
        status: "pending_submission",
        payload: {
          candidate: executableCandidate,
          roundLimit: roundCandidate,
          estimatedRisk,
          sizingMode: "broker_max",
          profileVersion: this.profile.version,
          orderKind: roundCandidate ? "limit" : "market",
          signalAt: roundCandidate?.signalAt ?? null,
          closedBarOpenedAt: roundCandidate ? lastClosed.timestamp : null,
          expiryAt: roundCandidate?.expiresAt ?? null,
        },
      });
      if (this.stopRequested) {
        await storage.updateDemoExperimentOrder(label, { status: "cancelled_before_submission" });
        return;
      }
      this.placingOrder = true;
      try {
        if (roundCandidate) {
          const expiry = roundLimitBrokerExpiryTimestamp(roundCandidate);
          const response = await this.api.placeLimitOrder(signal, roundCandidate.roundLevel!, expiry);
          // cTrader may acknowledge NEW_ORDER through a correlated execution
          // event instead of a populated NewOrder response. Reconcile by the
          // durable label rather than trusting either transport shape.
          await new Promise((resolve) => setTimeout(resolve, 500));
          await this.api.reconcilePositions();
          const brokerOrder = this.api.currentOrders.find((order) => order.label === label);
          const brokerPosition = this.api.currentPositions.find((position) => position.label === label);
          const orderId = Number(response?.order?.orderId ?? response?.orderId ?? brokerOrder?.orderId ?? 0);
          if ((!Number.isFinite(orderId) || orderId <= 0) && !brokerPosition) {
            await storage.updateDemoExperimentOrder(label, { status: "ownership_unconfirmed", payload: { limitOrderResponse: response } });
            await this.fault("limit_order_id_unconfirmed");
            return;
          }
          await storage.updateDemoExperimentOrder(label, {
            status: "limit_pending",
            orderId: Number.isFinite(orderId) && orderId > 0 ? orderId : null,
            payload: { limitOrderResponse: response, expiryAt: roundCandidate.expiresAt, immediatePositionId: brokerPosition?.positionId ?? null },
          });
          // An already-marketable limit can fill in the submission/reconcile
          // interval. Adopt it through the same protective-order validation
          // path rather than assume the pending order remains open.
          if (brokerPosition) {
            await this.reconcilePendingLimitOrders();
          }
          await this.event("round_limit_submitted", "info", "pending_limit_with_protective_levels", {
            label, orderId: Number.isFinite(orderId) && orderId > 0 ? orderId : null, roundLimit: roundCandidate, estimatedRisk,
          });
          return;
        }
        await this.api.placeMarketOrder(signal);
        await storage.updateDemoExperimentOrder(label, { status: "submitted" });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await this.api.reconcilePositions();
        const matches = this.api.currentPositions.filter((position) => position.label === label);
        if (matches.length !== 1) {
          await storage.updateDemoExperimentOrder(label, { status: "ownership_unconfirmed" });
          await this.fault("order_not_ownership_confirmed");
          return;
        }
        const position = matches[0];
        if (!position.stopLoss || !position.takeProfit) {
          await storage.updateDemoExperimentOrder(label, { status: "protective_orders_unconfirmed", positionId: String(position.positionId) });
          await this.fault("protective_order_not_confirmed");
          return;
        }
        const actualRisk = Math.abs(position.entryPrice - position.stopLoss) * (position.volume / 100);
        if (!Number.isFinite(actualRisk)) {
          await storage.updateDemoExperimentOrder(label, { status: "invalid_fill_risk", positionId: String(position.positionId), payload: { actualRisk } });
          await this.fault("post_fill_invalid_risk_geometry");
          return;
        }
        await storage.updateDemoExperimentOrder(label, { status: "confirmed", positionId: String(position.positionId), payload: { actualRisk, sizingMode: "broker_max" } });
        await storage.upsertDemoExperimentTrade({
          runId: this.run.id,
          accountId: Number(this.run.account_id),
          positionId: String(position.positionId),
          label,
          side: executableCandidate.side,
          status: "open",
          entryPrice: position.entryPrice,
          volume: position.volume,
          stopLoss: position.stopLoss,
          takeProfit: position.takeProfit,
          openedAt: new Date(position.openTimestamp),
          details: { candidate: executableCandidate, estimatedRisk, actualRisk, sizingMode: "broker_max", profileVersion: this.profile.version },
        });
        await this.event("order_confirmed", "info", undefined, { positionId: position.positionId, label, stopLoss: position.stopLoss, takeProfit: position.takeProfit });
      } finally {
        this.placingOrder = false;
      }
    } catch (error: any) {
      await this.fault(error.message || String(error));
    } finally {
      this.busy = false;
    }
  }

  /**
   * Pending round-limit orders are a distinct broker state: no replacement
   * entry may be created while one exists. Every expiry is actively cancelled,
   * re-reconciled, and durably recorded. A missing broker order before expiry
   * is treated as unsafe rather than silently assumed cancelled.
   *
   * Returns true when this cycle must not consider a fresh signal.
   */
  private async reconcilePendingLimitOrders(): Promise<boolean> {
    if (!this.api) return false;
    const orders = await storage.listDemoExperimentUnresolvedOrders(this.run.id);
    // A process can stop at any point between durable intent, broker
    // submission, and the post-submit status update. Treat ALL limit-order
    // submission states as unresolved until a label-correlated broker order
    // or a protected broker position proves the outcome. This deliberately
    // fails closed rather than ever allowing a duplicate replacement entry.
    const pending = orders.filter((order) =>
      order.payload?.orderKind === "limit" &&
      ["pending_submission", "submitted", "ownership_unconfirmed", "limit_pending"].includes(order.status),
    );
    if (!pending.length) return false;

    for (const order of pending) {
      const position = this.api.currentPositions.find((candidate) => candidate.label === order.label);
      if (position) {
        if (!position.stopLoss || !position.takeProfit) {
          await storage.updateDemoExperimentOrder(order.label, {
            status: "protective_orders_unconfirmed",
            positionId: String(position.positionId),
          });
          await this.fault("limit_fill_protection_unconfirmed");
          return true;
        }
        const actualRisk = Math.abs(position.entryPrice - position.stopLoss) * (position.volume / 100);
        if (!Number.isFinite(actualRisk) || actualRisk <= 0) {
          await storage.updateDemoExperimentOrder(order.label, {
            status: "invalid_fill_risk",
            positionId: String(position.positionId),
            payload: { actualRisk },
          });
          await this.fault("limit_fill_invalid_risk_geometry");
          return true;
        }
        await storage.updateDemoExperimentOrder(order.label, {
          status: "confirmed",
          positionId: String(position.positionId),
          payload: { actualRisk, filledFromPendingLimit: true },
        });
        await storage.upsertDemoExperimentTrade({
          runId: this.run.id,
          accountId: Number(this.run.account_id),
          positionId: String(position.positionId),
          label: order.label,
          side: order.side === "sell" ? "sell" : "buy",
          status: "open",
          entryPrice: position.entryPrice,
          volume: position.volume,
          stopLoss: position.stopLoss,
          takeProfit: position.takeProfit,
          openedAt: new Date(position.openTimestamp),
          details: {
            pendingLimitFilled: true,
            orderPayload: order.payload || {},
            actualRisk,
            sizingMode: "broker_max",
          },
        });
        await this.event("round_limit_filled", "info", "broker_position_with_protection_confirmed", {
          label: order.label,
          orderId: order.order_id,
          positionId: position.positionId,
          actualRisk,
        });
        return true;
      }

      const expiryAt = Date.parse(order.payload?.expiryAt || "");
      const brokerOrder = this.api.currentOrders.find((candidate) =>
        String(candidate.orderId) === String(order.order_id) || candidate.label === order.label,
      );
      if (brokerOrder && order.status !== "limit_pending") {
        await storage.updateDemoExperimentOrder(order.label, {
          status: "limit_pending",
          orderId: brokerOrder.orderId,
          payload: { reconciledAfterInterruption: true },
        });
        await this.event("round_limit_pending_recovered", "warning", "broker_order_recovered_after_interruption", {
          label: order.label,
          orderId: brokerOrder.orderId,
        });
        return true;
      }
      if (Number.isFinite(expiryAt) && Date.now() >= expiryAt) {
        const orderId = Number(order.order_id || brokerOrder?.orderId || 0);
        if (!Number.isFinite(orderId) || orderId <= 0) {
          await this.fault("limit_expiry_order_id_missing");
          return true;
        }
        await this.api.cancelOrder(orderId);
        await this.api.reconcilePositions();
        const filledDuringCancel = this.api.currentPositions.find((candidate) => candidate.label === order.label);
        if (filledDuringCancel) {
          // Leave it pending; the next cycle will adopt the protected fill.
          await this.event("round_limit_expiry_race", "warning", "position_opened_during_cancel", {
            label: order.label, orderId, positionId: filledDuringCancel.positionId,
          });
          return true;
        }
        const stillOpen = this.api.currentOrders.some((candidate) =>
          String(candidate.orderId) === String(orderId) || candidate.label === order.label,
        );
        if (stillOpen) {
          await this.fault("limit_cancel_not_confirmed");
          return true;
        }
        await storage.updateDemoExperimentOrder(order.label, {
          status: "expired",
          orderId,
          payload: { expiredAt: new Date().toISOString(), cancelConfirmed: true },
        });
        await this.event("round_limit_expired", "info", "expiry_cancel_confirmed", {
          label: order.label, orderId, expiryAt: new Date(expiryAt).toISOString(),
        });
        return true;
      }

      if (!brokerOrder) {
        await this.event("round_limit_missing_at_broker", "error", "pending_order_not_reconciled", {
          label: order.label, orderId: order.order_id, expiryAt: order.payload?.expiryAt ?? null,
        });
        await this.fault("pending_limit_order_missing_at_broker");
        return true;
      }
    }
    return true;
  }

  private async reconcileOwnedTrades() {
    if (!this.api) return;
    const knownTrades = await storage.listDemoExperimentTrades(this.run.id, 500);
    const openTrades = knownTrades.filter((trade) => trade.status === "open");
    const openPositionIds = new Set(this.api.currentPositions.map((position) => String(position.positionId)));
    const unknown = this.api.currentPositions.filter((position) => !openTrades.some((trade) => String(trade.position_id) === String(position.positionId)));
    if (unknown.length > 0) {
      await this.pauseFromCycle("unknown_broker_position_detected");
      return;
    }
    const missing = openTrades.filter((trade) => !openPositionIds.has(String(trade.position_id)));
    if (!missing.length) return;
    for (const trade of missing) {
      // An experiment may be deliberately stopped while its hard broker SL/TP
      // remains open. On restart, query from the trade's own opening time—not
      // this process start—so we never synthesize a close or lose its P&L.
      const historySince = trade.opened_at
        ? new Date(trade.opened_at).getTime()
        : (this.startedAt?.getTime() || Date.now() - 7 * 24 * 60 * 60_000);
      const deals = await this.api.getDealHistory(historySince);
      const closes = deals.filter((deal) => String(deal.positionId) === String(trade.position_id) && deal.closePositionDetail);
      if (!closes.length) {
        await this.event("close_reconciliation_unresolved", "error", "missing_broker_close_deal", { positionId: trade.position_id, historySince });
        await this.fault("missing_broker_close_deal");
        return;
      }
      const pnl = closes.reduce((sum, deal) => {
        const close = deal.closePositionDetail;
        return sum + numberValue(close?.profit) + numberValue(close?.swap) + numberValue(close?.commission);
      }, 0);
      const last = closes[closes.length - 1];
      await storage.upsertDemoExperimentTrade({
        runId: this.run.id,
        accountId: Number(this.run.account_id),
        positionId: String(trade.position_id),
        label: trade.label,
        side: trade.side,
        status: "closed",
        entryPrice: numberValue(trade.entry_price) || null,
        exitPrice: numberValue(last?.executionPrice) || null,
        volume: numberValue(trade.volume) || null,
        stopLoss: numberValue(trade.stop_loss) || null,
        takeProfit: numberValue(trade.take_profit) || null,
        pnl,
        openedAt: trade.opened_at ? new Date(trade.opened_at) : null,
        closedAt: last?.executionTimestamp ? new Date(last.executionTimestamp) : new Date(),
        details: { brokerDeals: closes.map((deal) => deal.dealId), closeReconciled: true },
      });
      await this.event("position_closed", "info", undefined, { positionId: trade.position_id, pnl });
    }
  }
}

export class DemoExperimentManager {
  private runners = new Map<string, DemoExperimentRunner>();

  profiles() {
    return DEMO_EXPERIMENT_PROFILES;
  }

  async discoverDemoAccounts() {
    const clientId = process.env.CTRADER_CLIENT_ID;
    const clientSecret = process.env.CTRADER_CLIENT_SECRET;
    const accessToken = (await getActiveAccessToken()) || process.env.CTRADER_ACCESS_TOKEN;
    if (!clientId || !clientSecret || !accessToken) throw new Error("cTrader authorization is unavailable. Re-authorize first.");
    const api = new CTraderAPI({ clientId, clientSecret, accessToken, accountId: 0, isLive: false });
    try {
      await api.connectAppOnly();
      const accounts = await api.getAccounts();
      const primaryIds = canonicalV16AccountIds(accounts);
      await Promise.all(accounts.map((account: any) => storage.upsertDemoExperimentAllowedAccount({
        accountId: Number(account.ctidTraderAccountId),
        traderLogin: account.traderLogin ? String(account.traderLogin) : null,
        brokerName: account.brokerName || null,
        isDemo: account.isLive === false && !primaryIds.has(String(account.ctidTraderAccountId)),
        metadata: { brokerValidatedAt: new Date().toISOString(), isLive: account.isLive === true },
      })));
      return accounts.map((account: any) => {
        const accountId = Number(account.ctidTraderAccountId);
        const isPrimaryV16Account = primaryIds.has(String(account.ctidTraderAccountId));
        const isDemo = account.isLive === false;
        return {
          accountId,
          traderLogin: account.traderLogin ? String(account.traderLogin) : null,
          isPrimaryV16Account,
          brokerEnvironment: isDemo ? "demo" : "live",
          selectable: isDemo && !isPrimaryV16Account,
        };
      });
    } finally {
      api.disconnect();
    }
  }

  async createRun(profileId: string, accountId: number) {
    const profile = profileById(profileId);
    if (!profile) throw new Error("Unknown FTMO Gold profile.");
    if (!Number.isInteger(accountId) || accountId <= 0) throw new Error("Choose a valid cTrader demo account.");
    if (canonicalV16AccountIds().has(String(accountId))) {
      throw new Error("The primary V16 account cannot be used for a demo experiment.");
    }
    const allowedAccount = await storage.getDemoExperimentAllowedAccount(accountId);
    if (!allowedAccount?.is_demo) {
      throw new Error("Account is not on the broker-validated demo allowlist. Discover accounts before assigning a runner.");
    }
    const existing = (await storage.listDemoExperimentRuns()).find((run) => Number(run.account_id) === accountId);
    if (existing) throw new Error("That demo account is already assigned to an experiment. Use one account per profile.");
    const id = randomUUID();
    const config = {
      environment: "demo",
      riskPerTradePct: null,
      sizingMode: "broker_max",
      dailyLossPct: DAILY_LOSS_PCT,
      totalDrawdownPct: TOTAL_DRAWDOWN_PCT,
      maxOpenPositions: MAX_OPEN_POSITIONS,
      maxTradesPerDay: profile.maxTradesPerDay,
      rewardRatio: profile.rewardRatio,
      session: profile.session,
      proxy: profile.kind !== "consolidation",
    };
    const run = await storage.createDemoExperimentRun({
      id,
      profileId: profile.id,
      profileVersion: profile.version,
      profileName: profile.name,
      accountId,
      symbol: "XAUUSD",
      config,
      assumptions: profile.assumptions,
      metadata: {
        demoOnly: true,
        brokerHost: "demo",
        v16ExcludedAccountIds: [...canonicalV16AccountIds()],
        allowlistValidatedAt: allowedAccount.validated_at || null,
      },
    });
    await storage.recordDemoExperimentEvent({
      runId: id,
      accountId,
      eventType: "run_assigned",
      payload: { profileId: profile.id, profileVersion: profile.version, demoOnly: true },
    });
    return run;
  }

  async start(runId: string) {
    if (this.runners.has(runId)) throw new Error("This demo runner is already active.");
    const run = await storage.getDemoExperimentRun(runId);
    if (!run) throw new Error("Demo experiment run not found.");
    const runner = new DemoExperimentRunner(run);
    this.runners.set(runId, runner);
    try {
      await runner.start();
      return runner.getState();
    } catch (error) {
      this.runners.delete(runId);
      throw error;
    }
  }

  async pause(runId: string, reason = "operator_pause") {
    const runner = this.runners.get(runId);
    if (runner) {
      await runner.pause(reason);
      return runner.getState();
    }
    const run = await storage.getDemoExperimentRun(runId);
    if (!run) throw new Error("Demo experiment run not found.");
    await storage.updateDemoExperimentRun(runId, { status: "paused", pauseReason: reason, stoppedAt: new Date() });
    await storage.recordDemoExperimentEvent({ runId, accountId: Number(run.account_id), eventType: "runner_paused", severity: "warning", reason });
    return { ...run, status: "paused", pauseReason: reason };
  }

  async stop(runId: string, reason = "operator_stop") {
    const runner = this.runners.get(runId);
    if (runner) {
      await runner.stop(reason);
      this.runners.delete(runId);
      return runner.getState();
    }
    const run = await storage.getDemoExperimentRun(runId);
    if (!run) throw new Error("Demo experiment run not found.");
    await storage.updateDemoExperimentRun(runId, { status: "stopped", pauseReason: reason, stoppedAt: new Date() });
    await storage.recordDemoExperimentEvent({ runId, accountId: Number(run.account_id), eventType: "runner_stopped", reason });
    return { ...run, status: "stopped", pauseReason: reason };
  }

  async stopAll(reason = "emergency_stop") {
    const active = [...this.runners.keys()];
    await Promise.all(active.map((runId) => this.stop(runId, reason)));
    return { stopped: active.length };
  }

  async status() {
    const summaries = await storage.getDemoExperimentSummary();
    return summaries.map((summary) => ({
      ...summary,
      runtime: this.runners.get(summary.id)?.getState() || null,
    }));
  }
}

export const demoExperimentManager = new DemoExperimentManager();