import type { Candle } from "../shared/schema";

export type SessionTrapEvent = {
  timestamp: string;
  event?: string;
  impact?: string;
};

export type SessionTrapConfig = {
  startDate?: string;
  endDate?: string;
  startingBalance: number;
  riskPerTradePct: number;
  maxDailyLossPct: number;
  maxDrawdownPct: number;
  maxTradesPerDay: number;
  pipSize: number;
  pipValuePerUnit: number;
  volumeStepUnits: number;
  minVolumeUnits: number;
  trapBufferPips: number;
  stopBufferPips: number;
  localExtremeLookbackBars: number;
  rewardRisk: number;
  newsBeforeMin: number;
  newsAfterMin: number;
  spreadPips: number;
  slippagePerSidePips: number;
  commissionRoundTripPips: number;
};

export const DEFAULT_SESSION_TRAP_CONFIG: SessionTrapConfig = {
  startingBalance: 100_000,
  riskPerTradePct: 0.5,
  maxDailyLossPct: 5,
  maxDrawdownPct: 10,
  maxTradesPerDay: 2,
  pipSize: 0.0001,
  pipValuePerUnit: 0.0001,
  volumeStepUnits: 1_000,
  minVolumeUnits: 1_000,
  trapBufferPips: 0.1,
  stopBufferPips: 1,
  localExtremeLookbackBars: 3,
  rewardRisk: 3,
  newsBeforeMin: 30,
  newsAfterMin: 30,
  spreadPips: 1.2,
  slippagePerSidePips: 0.4,
  commissionRoundTripPips: 0.35,
};

export type SessionTrapTrade = {
  id: string;
  session: "London" | "NewYork";
  side: "long" | "short";
  signalTime: string;
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  stopPrice: number;
  targetPrice: number;
  units: number;
  riskCash: number;
  grossPips: number;
  costPips: number;
  netPnl: number;
  resultR: number;
  exitReason: "stop" | "target" | "data_end";
  regime: "low" | "normal" | "high";
  trapLevel: number;
  priorSessionHigh: number;
  priorSessionLow: number;
};

export type SessionTrapMetrics = {
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  expectancyPnl: number;
  expectancyR: number;
  profitFactor: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  finalBalance: number;
  grossProfit: number;
  grossLoss: number;
  exits: Record<SessionTrapTrade["exitReason"], number>;
  sessions: Record<SessionTrapTrade["session"], number>;
  sides: Record<SessionTrapTrade["side"], number>;
  regimes: Record<SessionTrapTrade["regime"], { trades: number; wins: number; netPnl: number; avgR: number }>;
};

export type SessionTrapDiagnostics = {
  sessionsSeen: number;
  candidateSignals: number;
  pendingOrders: number;
  fills: number;
  noFill: number;
  newsBlocked: number;
  invalidTarget: number;
  dailyLossBlocked: number;
  drawdownBlocked: number;
  maxTradesBlocked: number;
  missingPriorSession: number;
  dataQualityGaps: number;
};

export type SessionTrapResult = {
  config: SessionTrapConfig;
  trades: SessionTrapTrade[];
  metrics: SessionTrapMetrics;
  diagnostics: SessionTrapDiagnostics;
  equity: { time: string; balance: number; drawdownPct: number }[];
};

type SessionInfo = {
  session: "London" | "NewYork";
  zone: "Europe/London" | "America/New_York";
  localDate: string;
  openMs: number;
  entryWindow: boolean;
};

export type SessionTrapSession = Pick<SessionInfo, "session" | "localDate" | "openMs" | "entryWindow">;

const round = (n: number, decimals = 2) => {
  const p = 10 ** decimals;
  return Math.round(n * p) / p;
};

function parts(date: Date, timeZone: string): Record<string, number> {
  const values = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(values
    .filter(p => p.type !== "literal")
    .map(p => [p.type, Number(p.value)]));
}

function localDate(date: Date, zone: string): string {
  const p = parts(date, zone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

function sessionOpenMs(date: Date, zone: "Europe/London" | "America/New_York"): number {
  const p = parts(date, zone);
  const nominal = Date.UTC(p.year, p.month - 1, p.day, 8);
  const offsetParts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "longOffset",
  }).formatToParts(new Date(nominal));
  const offset = offsetParts.find(x => x.type === "timeZoneName")?.value ?? "GMT";
  const match = offset.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  const offsetMin = match
    ? (Number(match[2]) * 60 + Number(match[3] ?? 0)) * (match[1] === "-" ? -1 : 1)
    : 0;
  return nominal - offsetMin * 60_000;
}

function sessionFor(date: Date): SessionInfo | null {
  const london = parts(date, "Europe/London");
  if (london.hour >= 9 && london.hour < 11) {
    return {
      session: "London",
      zone: "Europe/London",
      localDate: localDate(date, "Europe/London"),
      openMs: sessionOpenMs(date, "Europe/London"),
      entryWindow: true,
    };
  }
  const ny = parts(date, "America/New_York");
  if (ny.hour >= 9 && ny.hour < 11) {
    return {
      session: "NewYork",
      zone: "America/New_York",
      localDate: localDate(date, "America/New_York"),
      openMs: sessionOpenMs(date, "America/New_York"),
      entryWindow: true,
    };
  }
  return null;
}

/** DST-aware, pure session-clock surface for regression tests and reporting. */
export function getSessionTrapSessionAt(date: Date): SessionTrapSession | null {
  const info = sessionFor(date);
  if (!info) return null;
  return {
    session: info.session,
    localDate: info.localDate,
    openMs: info.openMs,
    entryWindow: info.entryWindow,
  };
}

function isMajorNews(event: SessionTrapEvent): boolean {
  const impact = String(event.impact ?? "").toLowerCase();
  const name = String(event.event ?? "").toLowerCase();
  return impact === "high" || /\bfomc\b|\bnfp\b|non[- ]?farm|inflation|\bcpi\b|\bpce\b/.test(name);
}

function inNewsBlackout(timeMs: number, events: SessionTrapEvent[], cfg: SessionTrapConfig): boolean {
  return events.some(event => {
    if (!isMajorNews(event)) return false;
    const eventMs = new Date(event.timestamp).getTime();
    if (!Number.isFinite(eventMs)) return false;
    return timeMs >= eventMs - cfg.newsBeforeMin * 60_000 &&
      timeMs <= eventMs + cfg.newsAfterMin * 60_000;
  });
}

function dailyBefore(daily: Candle[], timeMs: number): Candle | null {
  let result: Candle | null = null;
  for (const candle of daily) {
    if (new Date(candle.timestamp).getTime() < timeMs) result = candle;
    else break;
  }
  return result;
}

function volatilityRegime(daily: Candle[], beforeMs: number): "low" | "normal" | "high" {
  const past = daily.filter(c => new Date(c.timestamp).getTime() < beforeMs).slice(-21);
  if (past.length < 6) return "normal";
  const ranges = past.slice(0, -1).map(c => c.high - c.low).sort((a, b) => a - b);
  const median = ranges[Math.floor(ranges.length / 2)] || 0;
  const current = past[past.length - 1].high - past[past.length - 1].low;
  if (!median) return "normal";
  if (current < median * 0.75) return "low";
  if (current > median * 1.25) return "high";
  return "normal";
}

function emptyMetrics(): SessionTrapMetrics {
  return {
    trades: 0, wins: 0, losses: 0, winRatePct: 0, netPnl: 0, expectancyPnl: 0,
    expectancyR: 0, profitFactor: 0, maxDrawdown: 0, maxDrawdownPct: 0,
    finalBalance: 0, grossProfit: 0, grossLoss: 0,
    exits: { stop: 0, target: 0, data_end: 0 },
    sessions: { London: 0, NewYork: 0 },
    sides: { long: 0, short: 0 },
    regimes: {
      low: { trades: 0, wins: 0, netPnl: 0, avgR: 0 },
      normal: { trades: 0, wins: 0, netPnl: 0, avgR: 0 },
      high: { trades: 0, wins: 0, netPnl: 0, avgR: 0 },
    },
  };
}

function computeMetrics(trades: SessionTrapTrade[], cfg: SessionTrapConfig, equity: { time: string; balance: number; drawdownPct: number }[]): SessionTrapMetrics {
  const metrics = emptyMetrics();
  metrics.trades = trades.length;
  metrics.wins = trades.filter(t => t.netPnl > 0).length;
  metrics.losses = trades.length - metrics.wins;
  metrics.winRatePct = trades.length ? round(metrics.wins / trades.length * 100, 1) : 0;
  metrics.netPnl = round(trades.reduce((sum, t) => sum + t.netPnl, 0));
  metrics.expectancyPnl = trades.length ? round(metrics.netPnl / trades.length) : 0;
  metrics.expectancyR = trades.length ? round(trades.reduce((sum, t) => sum + t.resultR, 0) / trades.length, 3) : 0;
  metrics.grossProfit = round(trades.filter(t => t.netPnl > 0).reduce((sum, t) => sum + t.netPnl, 0));
  metrics.grossLoss = round(Math.abs(trades.filter(t => t.netPnl <= 0).reduce((sum, t) => sum + t.netPnl, 0)));
  metrics.profitFactor = metrics.grossLoss ? round(metrics.grossProfit / metrics.grossLoss, 2) : (metrics.grossProfit ? 999 : 0);
  metrics.finalBalance = round(cfg.startingBalance + metrics.netPnl);
  for (const trade of trades) {
    metrics.exits[trade.exitReason]++;
    metrics.sessions[trade.session]++;
    metrics.sides[trade.side]++;
    const regime = metrics.regimes[trade.regime];
    regime.trades++;
    regime.wins += trade.netPnl > 0 ? 1 : 0;
    regime.netPnl = round(regime.netPnl + trade.netPnl);
    regime.avgR = round(regime.avgR + trade.resultR, 3);
  }
  for (const regime of Object.values(metrics.regimes)) {
    regime.avgR = regime.trades ? round(regime.avgR / regime.trades, 3) : 0;
  }
  let runningPeak = cfg.startingBalance;
  let worstDrawdown = 0;
  for (const point of equity) {
    runningPeak = Math.max(runningPeak, point.balance);
    worstDrawdown = Math.max(worstDrawdown, runningPeak - point.balance);
  }
  metrics.maxDrawdown = round(worstDrawdown);
  metrics.maxDrawdownPct = round(metrics.maxDrawdown / cfg.startingBalance * 100, 2);
  return metrics;
}

function inDateRange(timeMs: number, cfg: SessionTrapConfig): boolean {
  const start = cfg.startDate ? Date.parse(`${cfg.startDate}T00:00:00Z`) : -Infinity;
  const end = cfg.endDate ? Date.parse(`${cfg.endDate}T23:59:59.999Z`) : Infinity;
  return timeMs >= start && timeMs <= end;
}

export function runSessionTrapBacktest(
  rawM15: Candle[],
  rawDaily: Candle[],
  events: SessionTrapEvent[] = [],
  overrides: Partial<SessionTrapConfig> = {},
): SessionTrapResult {
  const cfg = { ...DEFAULT_SESSION_TRAP_CONFIG, ...overrides };
  const m15 = rawM15
    .filter(c => Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const daily = rawDaily
    .filter(c => Number.isFinite(c.high) && Number.isFinite(c.low))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const diagnostics: SessionTrapDiagnostics = {
    sessionsSeen: 0, candidateSignals: 0, pendingOrders: 0, fills: 0, noFill: 0,
    newsBlocked: 0, invalidTarget: 0, dailyLossBlocked: 0, drawdownBlocked: 0,
    maxTradesBlocked: 0, missingPriorSession: 0, dataQualityGaps: 0,
  };
  const trades: SessionTrapTrade[] = [];
  const equity: { time: string; balance: number; drawdownPct: number }[] = [];
  let balance = cfg.startingBalance;
  let peak = balance;
  let active: (SessionTrapTrade & { entryIndex: number; stopDistancePips: number }) | null = null;
  let pending: {
    signalIndex: number; signalTime: string; session: SessionInfo; side: "long" | "short";
    trapLevel: number; stopPrice: number; targetPrice: number; regime: "low" | "normal" | "high";
    previousHigh: number; previousLow: number;
  } | null = null;
  const seenSessionKeys = new Set<string>();
  const candidateSessionKeys = new Set<string>();
  let tradesToday = 0;
  let dayKey = "";
  let dayStartBalance = balance;
  const rangeStartMs = cfg.startDate ? Date.parse(`${cfg.startDate}T00:00:00Z`) : -Infinity;
  const rangeEndMs = cfg.endDate ? Date.parse(`${cfg.endDate}T23:59:59.999Z`) : Infinity;
  let lastInRangeIndex = -1;

  const recordEquity = (candle: Candle) => {
    peak = Math.max(peak, balance);
    equity.push({
      time: candle.timestamp,
      balance: round(balance),
      drawdownPct: round((peak - balance) / cfg.startingBalance * 100, 3),
    });
  };
  const closeActive = (index: number, exitPrice: number, exitReason: SessionTrapTrade["exitReason"]) => {
    if (!active) return;
    const grossPips = active.side === "long"
      ? (exitPrice - active.entryPrice) / cfg.pipSize
      : (active.entryPrice - exitPrice) / cfg.pipSize;
    const costPips = cfg.spreadPips + cfg.slippagePerSidePips * 2 + cfg.commissionRoundTripPips;
    const netPnl = (grossPips - costPips) * active.units * cfg.pipValuePerUnit;
    const riskCash = active.riskCash;
    active.exitPrice = exitPrice;
    active.exitTime = m15[index]?.timestamp ?? m15[m15.length - 1].timestamp;
    active.exitReason = exitReason;
    active.grossPips = round(grossPips, 2);
    active.costPips = round(costPips, 2);
    active.netPnl = round(netPnl);
    active.resultR = round(netPnl / riskCash, 3);
    balance = round(balance + netPnl);
    trades.push({ ...active });
    active = null;
  };

  for (let i = 0; i < m15.length; i++) {
    const candle = m15[i];
    const timeMs = new Date(candle.timestamp).getTime();
    if (!Number.isFinite(timeMs)) continue;
    if (timeMs < rangeStartMs) continue;
    if (timeMs > rangeEndMs) {
      // Window outcomes may not borrow validation/holdout candles. A live
      // fixed-risk position is conservatively marked at the last in-window
      // close; a still-pending next-bar limit is cancelled.
      if (active && lastInRangeIndex >= 0) {
        closeActive(lastInRangeIndex, m15[lastInRangeIndex].close, "data_end");
      }
      if (pending) {
        diagnostics.noFill++;
        pending = null;
      }
      break;
    }
    lastInRangeIndex = i;
    const dateKey = candle.timestamp.slice(0, 10);
    if (dateKey !== dayKey) {
      dayKey = dateKey;
      dayStartBalance = balance;
      tradesToday = 0;
    }
    if (active) {
      const hitStop = active.side === "long" ? candle.low <= active.stopPrice : candle.high >= active.stopPrice;
      const hitTarget = active.side === "long" ? candle.high >= active.targetPrice : candle.low <= active.targetPrice;
      if (hitStop || hitTarget) {
        // Ambiguous OHLC bars are resolved against the strategy: stop first.
        const rawExit = hitStop ? active.stopPrice : active.targetPrice;
        const gapExit = active.side === "long"
          ? (candle.open <= active.stopPrice ? candle.open : candle.open >= active.targetPrice ? candle.open : rawExit)
          : (candle.open >= active.stopPrice ? candle.open : candle.open <= active.targetPrice ? candle.open : rawExit);
        closeActive(i, gapExit, hitStop ? "stop" : "target");
      }
      recordEquity(candle);
      continue;
    }
    if (pending) {
      diagnostics.pendingOrders++;
      const isNextM15 = timeMs - new Date(pending.signalTime).getTime() === 15 * 60_000;
      if (i !== pending.signalIndex + 1 || !isNextM15) {
        diagnostics.noFill++;
        if (!isNextM15) diagnostics.dataQualityGaps++;
        pending = null;
      } else {
        const touched = candle.low <= pending.trapLevel && candle.high >= pending.trapLevel;
        if (touched) {
          const stopDistancePips = Math.abs(pending.trapLevel - pending.stopPrice) / cfg.pipSize;
          if (stopDistancePips > 0) {
            const riskCash = balance * cfg.riskPerTradePct / 100;
            const rawUnits = riskCash / (stopDistancePips * cfg.pipValuePerUnit);
            const units = Math.max(cfg.minVolumeUnits,
              Math.floor(rawUnits / cfg.volumeStepUnits) * cfg.volumeStepUnits);
            const expectedStopLoss = (stopDistancePips + cfg.spreadPips +
              cfg.slippagePerSidePips * 2 + cfg.commissionRoundTripPips) *
              units * cfg.pipValuePerUnit;
            const dailyFloor = dayStartBalance * (1 - cfg.maxDailyLossPct / 100);
            const totalFloor = cfg.startingBalance * (1 - cfg.maxDrawdownPct / 100);
            // Reserve the whole expected stop-and-cost loss before entry so
            // a normal stopped trade cannot cross the configured FTMO-style
            // account floor. OHLC gaps can still be worse and are reported.
            if (balance - expectedStopLoss < dailyFloor) {
              diagnostics.dailyLossBlocked++;
              pending = null;
            } else if (balance - expectedStopLoss < totalFloor) {
              diagnostics.drawdownBlocked++;
              pending = null;
            } else {
              if (tradesToday >= cfg.maxTradesPerDay) {
                diagnostics.maxTradesBlocked++;
                pending = null;
              } else {
                active = {
                  id: `ftmo-gbpusd-${trades.length + 1}`,
                  session: pending.session.session,
                  side: pending.side,
                  signalTime: pending.signalTime,
                  entryTime: candle.timestamp,
                  exitTime: "",
                  entryPrice: pending.trapLevel,
                  exitPrice: pending.trapLevel,
                  stopPrice: pending.stopPrice,
                  targetPrice: pending.targetPrice,
                  units,
                  riskCash,
                  grossPips: 0,
                  costPips: 0,
                  netPnl: 0,
                  resultR: 0,
                  exitReason: "data_end",
                  regime: pending.regime,
                  trapLevel: pending.trapLevel,
                  priorSessionHigh: pending.previousHigh,
                  priorSessionLow: pending.previousLow,
                  entryIndex: i,
                  stopDistancePips,
                };
                diagnostics.fills++;
                tradesToday++;
                pending = null;
                // A limit can fill and hit stop/target inside one M15 candle.
                // With only OHLC available, resolve that ambiguity against the
                // strategy and assume the stop occurred first.
                const hitStop = active.side === "long"
                  ? candle.low <= active.stopPrice
                  : candle.high >= active.stopPrice;
                const hitTarget = active.side === "long"
                  ? candle.high >= active.targetPrice
                  : candle.low <= active.targetPrice;
                if (hitStop || hitTarget) {
                  const rawExit = hitStop ? active.stopPrice : active.targetPrice;
                  const gapExit = active.side === "long"
                    ? (candle.open <= active.stopPrice ? candle.open : candle.open >= active.targetPrice ? candle.open : rawExit)
                    : (candle.open >= active.stopPrice ? candle.open : candle.open <= active.targetPrice ? candle.open : rawExit);
                  closeActive(i, gapExit, hitStop ? "stop" : "target");
                }
              }
            }
          } else {
            diagnostics.noFill++;
            pending = null;
          }
        } else {
          diagnostics.noFill++;
          pending = null;
        }
      }
      if (active) {
        recordEquity(candle);
        continue;
      }
    }
    const session = sessionFor(new Date(timeMs));
    if (!session) {
      recordEquity(candle);
      continue;
    }
    const key = `${session.session}:${session.localDate}`;
    if (!seenSessionKeys.has(key)) {
      diagnostics.sessionsSeen++;
      seenSessionKeys.add(key);
    }
    if (candidateSessionKeys.has(key)) {
      recordEquity(candle);
      continue;
    }
    const prior = m15.filter(c => {
      const t = new Date(c.timestamp).getTime();
      return t >= session.openMs - 8 * 60 * 60_000 && t < session.openMs;
    });
    const priorIsContiguous = prior.length === 32 && prior.every((c, index) =>
      index === 0 || new Date(c.timestamp).getTime() - new Date(prior[index - 1].timestamp).getTime() === 15 * 60_000);
    if (!priorIsContiguous) {
      diagnostics.missingPriorSession++;
      if (prior.length > 0) diagnostics.dataQualityGaps++;
      recordEquity(candle);
      continue;
    }
    const previousHigh = Math.max(...prior.map(c => c.high));
    const previousLow = Math.min(...prior.map(c => c.low));
    const buffer = cfg.trapBufferPips * cfg.pipSize;
    const longTrap = candle.low < previousLow - buffer && candle.close > previousLow;
    const shortTrap = candle.high > previousHigh + buffer && candle.close < previousHigh;
    if (!longTrap && !shortTrap) {
      recordEquity(candle);
      continue;
    }
    // The disclosed method is formalized as at most one candidate per
    // session. A quiet first window bar does not consume the session.
    candidateSessionKeys.add(key);
    diagnostics.candidateSignals++;
    const side = longTrap ? "long" : "short";
    const lookback = m15.slice(Math.max(0, i - cfg.localExtremeLookbackBars + 1), i + 1);
    const localExtreme = side === "long"
      ? Math.min(...lookback.map(c => c.low))
      : Math.max(...lookback.map(c => c.high));
    const trapLevel = side === "long" ? previousLow : previousHigh;
    const stopPrice = side === "long"
      ? localExtreme - cfg.stopBufferPips * cfg.pipSize
      : localExtreme + cfg.stopBufferPips * cfg.pipSize;
    const priorDay = dailyBefore(daily, session.openMs);
    const oppositeExtreme = side === "long" ? priorDay?.high : priorDay?.low;
    const threeR = side === "long"
      ? trapLevel + cfg.rewardRisk * (trapLevel - stopPrice)
      : trapLevel - cfg.rewardRisk * (stopPrice - trapLevel);
    const targetPrice = side === "long"
      ? Math.min(threeR, oppositeExtreme ?? threeR)
      : Math.max(threeR, oppositeExtreme ?? threeR);
    if (!Number.isFinite(targetPrice) ||
        (side === "long" && targetPrice <= trapLevel) ||
        (side === "short" && targetPrice >= trapLevel)) {
      diagnostics.invalidTarget++;
      recordEquity(candle);
      continue;
    }
    if (inNewsBlackout(timeMs, events, cfg)) {
      diagnostics.newsBlocked++;
      recordEquity(candle);
      continue;
    }
    pending = {
      signalIndex: i, signalTime: candle.timestamp, session, side, trapLevel,
      stopPrice, targetPrice, regime: volatilityRegime(daily, session.openMs),
      previousHigh, previousLow,
    };
    recordEquity(candle);
  }
  if (active && lastInRangeIndex >= 0) {
    closeActive(lastInRangeIndex, m15[lastInRangeIndex].close, "data_end");
  }
  const metrics = computeMetrics(trades, cfg, equity);
  return { config: cfg, trades, metrics, diagnostics, equity };
}