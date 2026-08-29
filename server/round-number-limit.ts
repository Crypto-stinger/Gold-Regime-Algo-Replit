/**
 * Round-number limit-order research.
 *
 * This module is intentionally pure. It does not read V16 parameters, call a
 * broker, or make a BTC-derived decision. The same frozen configuration is
 * persisted with every candidate so the study cannot be tuned after outcomes
 * are known.
 */

export type RoundLimitSide = "buy" | "sell";

export type RoundLimitCandle = {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
};

export type RoundLimitConfig = {
  version: string;
  gridStep: number;
  maxDistanceFromRound: number;
  orderExpiryMs: number;
  sessionUtc: { startHour: number; endHour: number };
  spread: number;
  slippagePerSide: number;
  commissionPerUnitRoundTrip: number;
  observationMs: number;
};

export const ROUND_NUMBER_LIMIT_CONFIG: Readonly<RoundLimitConfig> = Object.freeze({
  version: "round-number-limit-v1",
  gridStep: 100,
  maxDistanceFromRound: 50,
  orderExpiryMs: 60 * 60_000,
  sessionUtc: { startHour: 7, endHour: 21 },
  spread: 0.30,
  slippagePerSide: 0.10,
  commissionPerUnitRoundTrip: 0.05,
  observationMs: 4 * 60 * 60_000,
});

export type RoundLimitBaseline = {
  signalAt: string;
  side: RoundLimitSide;
  /** Mid/last reference before bid/ask and market slippage are applied. */
  marketPrice: number;
  stopLoss: number;
  takeProfit: number;
  regime?: string;
  session?: string;
  /** Informational only. It is never consulted by the decision functions. */
  btcContext?: Record<string, unknown> | null;
};

export type RoundLimitCandidate = {
  decision: "candidate" | "no_signal";
  reason: string;
  signalAt: string;
  side: RoundLimitSide;
  marketEntryPrice: number;
  roundLevel: number | null;
  distanceFromMarket: number | null;
  tolerance: number;
  expiresAt: string | null;
  stopLoss: number | null;
  takeProfit: number | null;
  config: RoundLimitConfig;
  regime?: string;
  session?: string;
  btcContext?: Record<string, unknown> | null;
};

export type ReplayTradeOutcome = {
  variant: "market" | "round_limit";
  status: "filled" | "no_signal" | "no_fill" | "expired" | "stopped" | "target";
  signalAt: string;
  entryAt: string | null;
  exitAt: string | null;
  side: RoundLimitSide;
  entryPrice: number | null;
  exitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  touched: boolean;
  wouldFillAtBidAsk: boolean;
  timeToFillMs: number | null;
  cancellationReason: string | null;
  adverseExcursion: number | null;
  netResultPerUnit: number;
  estimatedCostsPerUnit: number;
  missedTrade: boolean;
  noFill: boolean;
  roundLevel: number | null;
  distanceFromMarket: number | null;
  session?: string;
  regime?: string;
  btcContext?: Record<string, unknown> | null;
  assumptions: RoundLimitConfig;
};

export type RoundLimitComparison = {
  config: RoundLimitConfig;
  records: ReplayTradeOutcome[];
  market: VariantSummary;
  roundLimit: VariantSummary;
};

export type VariantSummary = {
  variant: "market" | "round_limit";
  signals: number;
  candidates: number;
  filled: number;
  targets: number;
  stopped: number;
  noSignal: number;
  noFill: number;
  expired: number;
  missedTrades: number;
  touched: number;
  fillRateAmongCandidates: number;
  noFillRateAmongCandidates: number;
  totalNetResultPerUnit: number;
  averageNetResultPerUnit: number;
  averageTimeToFillMs: number | null;
  averageAdverseExcursion: number | null;
};

function validPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function hourUtc(iso: string): number {
  return new Date(iso).getUTCHours();
}

function inSession(iso: string, config: RoundLimitConfig): boolean {
  const hour = hourUtc(iso);
  return hour >= config.sessionUtc.startHour && hour < config.sessionUtc.endHour;
}

function cloneConfig(config: RoundLimitConfig): RoundLimitConfig {
  return { ...config, sessionUtc: { ...config.sessionUtc } };
}

function roundLevelFor(side: RoundLimitSide, price: number, step: number): number {
  return side === "buy"
    ? Math.floor(price / step) * step
    : Math.ceil(price / step) * step;
}

/**
 * Quantize the closest favorable major number. A buy limit must be below (or
 * at) the market reference and a sell limit above (or at) it.
 */
export function buildRoundNumberCandidate(
  baseline: RoundLimitBaseline,
  suppliedConfig: RoundLimitConfig = ROUND_NUMBER_LIMIT_CONFIG,
): RoundLimitCandidate {
  const config = cloneConfig(suppliedConfig);
  const base = {
    decision: "no_signal" as const,
    reason: "",
    signalAt: baseline.signalAt,
    side: baseline.side,
    marketEntryPrice: baseline.marketPrice,
    roundLevel: null,
    distanceFromMarket: null,
    tolerance: config.maxDistanceFromRound,
    expiresAt: null,
    stopLoss: null,
    takeProfit: null,
    config,
    regime: baseline.regime,
    session: baseline.session,
    btcContext: baseline.btcContext ?? null,
  };

  if (!validPrice(baseline.marketPrice) || !validPrice(baseline.stopLoss) || !validPrice(baseline.takeProfit)) {
    return { ...base, reason: "invalid_baseline_prices" };
  }
  if (!Number.isFinite(Date.parse(baseline.signalAt))) {
    return { ...base, reason: "invalid_signal_timestamp" };
  }
  if (!inSession(baseline.signalAt, config)) {
    return { ...base, reason: "outside_configured_session" };
  }
  if (!validPrice(config.gridStep) || !validPrice(config.maxDistanceFromRound) || config.maxDistanceFromRound > config.gridStep / 2) {
    return { ...base, reason: "invalid_round_grid_configuration" };
  }

  const level = roundLevelFor(baseline.side, baseline.marketPrice, config.gridStep);
  const distance = Math.abs(baseline.marketPrice - level);
  if (!Number.isFinite(distance) || distance > config.maxDistanceFromRound) {
    return { ...base, reason: "market_price_outside_round_tolerance", roundLevel: level, distanceFromMarket: distance };
  }
  if (baseline.side === "buy" && level > baseline.marketPrice) {
    return { ...base, reason: "buy_limit_not_below_market", roundLevel: level, distanceFromMarket: distance };
  }
  if (baseline.side === "sell" && level < baseline.marketPrice) {
    return { ...base, reason: "sell_limit_not_above_market", roundLevel: level, distanceFromMarket: distance };
  }

  const stopDistance = Math.abs(baseline.marketPrice - baseline.stopLoss);
  const rewardDistance = Math.abs(baseline.takeProfit - baseline.marketPrice);
  if (!stopDistance || !rewardDistance) {
    return { ...base, reason: "baseline_exit_geometry_is_zero", roundLevel: level, distanceFromMarket: distance };
  }
  const rewardRatio = rewardDistance / stopDistance;
  const stopLoss = baseline.side === "buy" ? level - stopDistance : level + stopDistance;
  const takeProfit = baseline.side === "buy"
    ? level + stopDistance * rewardRatio
    : level - stopDistance * rewardRatio;
  const expiry = new Date(Date.parse(baseline.signalAt) + config.orderExpiryMs).toISOString();

  return {
    ...base,
    decision: "candidate",
    reason: "round_level_within_tolerance",
    roundLevel: level,
    distanceFromMarket: distance,
    expiresAt: expiry,
    stopLoss,
    takeProfit,
  };
}

function candlesAfter(candles: RoundLimitCandle[], timestamp: number, until: number, includeUntil = true): RoundLimitCandle[] {
  return candles
    .filter((candle) => {
      const time = Date.parse(candle.timestamp);
      return Number.isFinite(time) && time >= timestamp && (includeUntil ? time <= until : time < until);
    })
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}

function entryMarketPrice(baseline: RoundLimitBaseline, config: RoundLimitConfig): number {
  const halfSpread = config.spread / 2;
  return baseline.side === "buy"
    ? baseline.marketPrice + halfSpread + config.slippagePerSide
    : baseline.marketPrice - halfSpread - config.slippagePerSide;
}

function exitPrice(side: RoundLimitSide, reference: number, config: RoundLimitConfig): number {
  const halfSpread = config.spread / 2;
  return side === "buy"
    ? reference - halfSpread - config.slippagePerSide
    : reference + halfSpread + config.slippagePerSide;
}

function resultPerUnit(side: RoundLimitSide, entry: number, exit: number, config: RoundLimitConfig): number {
  const gross = side === "buy" ? exit - entry : entry - exit;
  return gross - config.commissionPerUnitRoundTrip;
}

function summary(variant: "market" | "round_limit", records: ReplayTradeOutcome[], signalCount: number): VariantSummary {
  const variantRecords = records.filter((record) => record.variant === variant);
  // A rejected out-of-tolerance candidate deliberately keeps its nearest grid
  // level for auditability, so `roundLevel != null` is not an eligibility test.
  // Status is the durable outcome boundary: only non-no_signal limits were
  // eligible resting orders.
  const candidates = signalCount - variantRecords.filter((record) => record.status === "no_signal").length;
  const filled = variantRecords.filter((r) => r.status === "filled" || r.status === "target" || r.status === "stopped").length;
  const times = variantRecords.map((r) => r.timeToFillMs).filter((v): v is number => v != null);
  const maes = variantRecords.map((r) => r.adverseExcursion).filter((v): v is number => v != null);
  const total = variantRecords.reduce((sum, record) => sum + record.netResultPerUnit, 0);
  const noFill = variantRecords.filter((r) => r.noFill).length;
  const touched = variantRecords.filter((r) => r.touched).length;
  return {
    variant,
    signals: signalCount,
    candidates,
    filled,
    targets: variantRecords.filter((r) => r.status === "target").length,
    stopped: variantRecords.filter((r) => r.status === "stopped").length,
    noSignal: variantRecords.filter((r) => r.status === "no_signal").length,
    noFill,
    expired: variantRecords.filter((r) => r.status === "expired").length,
    missedTrades: variantRecords.filter((r) => r.missedTrade).length,
    touched,
    fillRateAmongCandidates: candidates > 0 ? (filled / candidates) * 100 : 0,
    noFillRateAmongCandidates: candidates > 0 ? (noFill / candidates) * 100 : 0,
    totalNetResultPerUnit: total,
    averageNetResultPerUnit: signalCount > 0 ? total / signalCount : 0,
    averageTimeToFillMs: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null,
    averageAdverseExcursion: maes.length ? maes.reduce((a, b) => a + b, 0) / maes.length : null,
  };
}

function replayFilled(
  variant: "market" | "round_limit",
  baseline: RoundLimitBaseline,
  entry: number,
  stopLoss: number,
  takeProfit: number,
  bars: RoundLimitCandle[],
  config: RoundLimitConfig,
  extras: Partial<ReplayTradeOutcome>,
): ReplayTradeOutcome {
  let maxAdverse = 0;
  for (const candle of bars) {
    const low = candle.low;
    const high = candle.high;
    // MAE is calculated at an executable exit price, including the same
    // spread-side and slippage convention as a stop exit. Mid/last OHLC alone
    // would make the result look better than a realizable close.
    const adverseExit = baseline.side === "buy"
      ? low - config.spread / 2 - config.slippagePerSide
      : high + config.spread / 2 + config.slippagePerSide;
    const adverse = baseline.side === "buy"
      ? Math.max(0, entry - adverseExit)
      : Math.max(0, adverseExit - entry);
    maxAdverse = Math.max(maxAdverse, adverse);

    // When one OHLC bar hits both exits, stop-first is the conservative,
    // non-lookahead assumption.
    // OHLC is modeled as mid/last. Exit triggers happen on the executable
    // close side: a long exits at bid and a short exits at ask. Applying this
    // at the trigger (not only to the reported fill price) prevents a candle
    // that merely touches a target on the wrong side of the spread from being
    // counted as a win.
    const bidLow = low - config.spread / 2;
    const bidHigh = high - config.spread / 2;
    const askLow = low + config.spread / 2;
    const askHigh = high + config.spread / 2;
    const stopHit = baseline.side === "buy" ? bidLow <= stopLoss : askHigh >= stopLoss;
    const targetHit = baseline.side === "buy" ? bidHigh >= takeProfit : askLow <= takeProfit;
    if (stopHit || targetHit) {
      const hitTarget = !stopHit && targetHit;
      const reference = hitTarget ? takeProfit : stopLoss;
      const exit = exitPrice(baseline.side, reference, config);
      return {
        ...extras,
        variant,
        status: hitTarget ? "target" : "stopped",
        signalAt: baseline.signalAt,
        entryAt: extras.entryAt || candle.timestamp,
        exitAt: candle.timestamp,
        side: baseline.side,
        entryPrice: entry,
        exitPrice: exit,
        stopLoss,
        takeProfit,
        touched: extras.touched ?? true,
        wouldFillAtBidAsk: extras.wouldFillAtBidAsk ?? true,
        timeToFillMs: extras.timeToFillMs ?? 0,
        cancellationReason: null,
        adverseExcursion: maxAdverse,
        netResultPerUnit: resultPerUnit(baseline.side, entry, exit, config),
        estimatedCostsPerUnit: config.spread / 2 + config.slippagePerSide + config.commissionPerUnitRoundTrip,
        missedTrade: false,
        noFill: false,
        roundLevel: extras.roundLevel ?? null,
        distanceFromMarket: extras.distanceFromMarket ?? null,
        session: baseline.session,
        regime: baseline.regime,
        btcContext: baseline.btcContext ?? null,
        assumptions: cloneConfig(config),
      };
    }
  }
  return {
    ...extras,
    variant,
    status: "filled",
    signalAt: baseline.signalAt,
    entryAt: extras.entryAt || baseline.signalAt,
    exitAt: null,
    side: baseline.side,
    entryPrice: entry,
    exitPrice: null,
    stopLoss,
    takeProfit,
    touched: extras.touched ?? true,
    wouldFillAtBidAsk: extras.wouldFillAtBidAsk ?? true,
    timeToFillMs: extras.timeToFillMs ?? 0,
    cancellationReason: null,
    adverseExcursion: maxAdverse,
    netResultPerUnit: 0,
    estimatedCostsPerUnit: config.spread / 2 + config.slippagePerSide + config.commissionPerUnitRoundTrip,
    missedTrade: false,
    noFill: false,
    roundLevel: extras.roundLevel ?? null,
    distanceFromMarket: extras.distanceFromMarket ?? null,
    session: baseline.session,
    regime: baseline.regime,
    btcContext: baseline.btcContext ?? null,
    assumptions: cloneConfig(config),
  };
}

export function replayMarketEntry(
  baseline: RoundLimitBaseline,
  candles: RoundLimitCandle[],
  suppliedConfig: RoundLimitConfig = ROUND_NUMBER_LIMIT_CONFIG,
): ReplayTradeOutcome {
  const config = cloneConfig(suppliedConfig);
  if (!inSession(baseline.signalAt, config)) {
    return emptyOutcome("market", baseline, config, "outside_configured_session");
  }
  const entry = entryMarketPrice(baseline, config);
  const start = Date.parse(baseline.signalAt);
  const bars = candlesAfter(candles, start, start + config.observationMs);
  return replayFilled("market", baseline, entry, baseline.stopLoss, baseline.takeProfit, bars, config, {
    entryAt: baseline.signalAt,
    touched: true,
    wouldFillAtBidAsk: true,
  });
}

function emptyOutcome(
  variant: "market" | "round_limit",
  baseline: RoundLimitBaseline,
  config: RoundLimitConfig,
  reason: string,
  candidate?: RoundLimitCandidate,
): ReplayTradeOutcome {
  // A built candidate that never receives an executable fill is a no-fill
  // regardless of the more specific cancellation label. Only a rejected
  // candidate is a true no-signal.
  const noFill = candidate?.decision === "candidate";
  const noSignal = !noFill;
  return {
    variant,
    status: noSignal ? "no_signal" : "expired",
    signalAt: baseline.signalAt,
    entryAt: null,
    exitAt: null,
    side: baseline.side,
    entryPrice: null,
    exitPrice: null,
    stopLoss: candidate?.stopLoss ?? null,
    takeProfit: candidate?.takeProfit ?? null,
    touched: false,
    wouldFillAtBidAsk: false,
    timeToFillMs: null,
    cancellationReason: reason,
    adverseExcursion: null,
    netResultPerUnit: 0,
    estimatedCostsPerUnit: 0,
    missedTrade: variant === "round_limit" && noFill,
    noFill,
    roundLevel: candidate?.roundLevel ?? null,
    distanceFromMarket: candidate?.distanceFromMarket ?? null,
    session: baseline.session,
    regime: baseline.regime,
    btcContext: baseline.btcContext ?? null,
    assumptions: cloneConfig(config),
  };
}

export function replayRoundNumberLimit(
  baseline: RoundLimitBaseline,
  candles: RoundLimitCandle[],
  suppliedConfig: RoundLimitConfig = ROUND_NUMBER_LIMIT_CONFIG,
): ReplayTradeOutcome {
  const config = cloneConfig(suppliedConfig);
  const candidate = buildRoundNumberCandidate(baseline, config);
  if (candidate.decision !== "candidate") return emptyOutcome("round_limit", baseline, config, candidate.reason, candidate);
  const start = Date.parse(baseline.signalAt);
  const expiry = Date.parse(candidate.expiresAt!);
  // Trendbar timestamps are bar openings. At exactly `expiresAt`, the order
  // is no longer resting, so that newly opened bar cannot create a fill.
  const bars = candlesAfter(candles, start, expiry, false);
  let touched = false;
  let fillBar: RoundLimitCandle | null = null;
  for (const candle of bars) {
    const touch = baseline.side === "buy" ? candle.low <= candidate.roundLevel! : candle.high >= candidate.roundLevel!;
    touched ||= touch;
    // Bars are modeled as mid/last OHLC. A buy's ask and a sell's bid must
    // reach the resting level, not merely the opposite side of the spread.
    const executable = baseline.side === "buy"
      ? candle.low + config.spread / 2 <= candidate.roundLevel!
      : candle.high - config.spread / 2 >= candidate.roundLevel!;
    if (executable) {
      fillBar = candle;
      break;
    }
  }
  if (!fillBar) {
    return {
      ...emptyOutcome("round_limit", baseline, config, touched ? "expired_no_bid_ask_fill" : "no_touch", candidate),
      touched,
      cancellationReason: touched ? "expired_no_bid_ask_fill" : "expired_without_touch",
      missedTrade: true,
    };
  }
  const fillTime = Date.parse(fillBar.timestamp);
  // A candle's OHLC cannot prove whether its high/low occurred before or
  // after the resting order was filled. Excluding the complete fill bar from
  // exit/MAE evaluation prevents target-before-fill and stop-before-fill
  // lookahead. Subsequent bars retain the documented stop-first rule.
  // Expiry ends only the resting-order phase. Once a limit has filled, its
  // protective stop and target remain active through the same full observation
  // window as the market-entry baseline. Do not reuse `bars`: it stops at
  // expiry and would discard valid post-fill outcome evidence.
  const observationEnd = start + config.observationMs;
  const remaining = candlesAfter(candles, fillTime, observationEnd)
    .filter((candle) => Date.parse(candle.timestamp) > fillTime);
  return replayFilled("round_limit", baseline, candidate.roundLevel!, candidate.stopLoss!, candidate.takeProfit!, remaining, config, {
    entryAt: fillBar.timestamp,
    timeToFillMs: fillTime - start,
    touched: true,
    wouldFillAtBidAsk: true,
    roundLevel: candidate.roundLevel,
    distanceFromMarket: candidate.distanceFromMarket,
  });
}

export function compareRoundNumberEntries(
  baselines: RoundLimitBaseline[],
  candlesBySignal: (baseline: RoundLimitBaseline) => RoundLimitCandle[],
  suppliedConfig: RoundLimitConfig = ROUND_NUMBER_LIMIT_CONFIG,
): RoundLimitComparison {
  const config = cloneConfig(suppliedConfig);
  const records: ReplayTradeOutcome[] = [];
  for (const baseline of baselines) {
    const candles = candlesBySignal(baseline);
    records.push(replayMarketEntry(baseline, candles, config));
    records.push(replayRoundNumberLimit(baseline, candles, config));
  }
  return {
    config,
    records,
    market: summary("market", records, baselines.length),
    roundLimit: summary("round_limit", records, baselines.length),
  };
}