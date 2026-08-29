/**
 * XAUUSD FTMO Calculator Engine
 * Pure calculation functions — no side effects.
 */

export interface XauCalcCosts {
  spread: number;        // total spread in USD
  slippage: number;      // slippage in USD
  commissionPerLot: number; // commission per lot in USD
}

export interface XauCalcMeta {
  contractSize?: number;   // oz per lot, default 100
  pricePrecision?: number; // decimal places, default 2
  minLot?: number;         // minimum lot size, default 0.01
  lotStep?: number;        // lot increment, default 0.01
  minStopDistance?: number; // minimum stop distance in USD, default 0.10
}

export interface XauCalcInput {
  balance: number;
  riskPct: number;         // e.g., 0.5 for 0.5%
  side: "buy" | "sell";
  entryPrice: number;
  stopPrice: number;
  rewardRatio?: number;    // e.g., 3.0
  takeProfitPrice?: number; // alternative to rewardRatio
  symbol: string;
  leverage: number;        // e.g., 100
  costs?: XauCalcCosts;
  meta?: XauCalcMeta;
  // Optional freeMargin for buffer check
  freeMargin?: number;
  // Optional daily realized P&L for profit-lock / daily-stop warnings
  dailyRealizedPnl?: number;
}

export interface XauCalcOutput {
  recommendedLots: number;
  dollarRisk: number;
  stopDistanceUSD: number;
  marginUsed: number;
  freeMarginPost: number | null;
  entryPrice: number;
  stopPrice: number;
  takeProfitPrice: number;
  rewardRatio: number;
  pipValue: number;
  tickValue: number;
  pricePrecision: number;
  lotStep: number;
  costAdjustedEntry: number;
  costAdjustedExit: number;
  breakevenPrice: number;
  rMultipleAtTP: number;
  rMultipleAtCustomPrices?: Array<{ price: number; rMultiple: number }>;
  plot: Array<{ price: number; pnl: number }>;
  warnings: string[];
  errors: string[];
  calcId: string;
  costs: XauCalcCosts;
}

export interface XauCalcPreset {
  id: string;
  name: string;
  description: string;
  inputs: Partial<XauCalcInput>;
}

// ─── Hard-coded defaults for XAUUSD on cTrader ───
const DEFAULT_META: Required<XauCalcMeta> = {
  contractSize: 100,       // 100 oz per lot
  pricePrecision: 2,
  minLot: 0.01,
  lotStep: 0.01,
  minStopDistance: 0.10,
};

const DEFAULT_COSTS: XauCalcCosts = {
  spread: 0.30,
  slippage: 0.10,
  commissionPerLot: 0.0,
};

// FTMO Swing daily guardrails
const DAILY_PROFIT_LOCK_PCT = 1.2;
const DAILY_STOP_PCT = 1.5;
const FREE_MARGIN_BUFFER_MULTIPLIER = 3;

// ─── Scenario Presets ───
export const CALC_PRESETS: XauCalcPreset[] = [
  {
    id: "reversal-25-rr3",
    name: "Reversal 25$ stop, RR 3.0",
    description: "Classic reversal setup with tight 25$ stop and 3:1 reward",
    inputs: { riskPct: 0.5, rewardRatio: 3.0, leverage: 100, symbol: "XAUUSD" },
  },
  {
    id: "breakout-40-rr2.5",
    name: "Breakout 40$ stop, RR 2.5",
    description: "Breakout entry with wider 40$ stop for volatility",
    inputs: { riskPct: 0.5, rewardRatio: 2.5, leverage: 100, symbol: "XAUUSD" },
  },
  {
    id: "scalp-15-rr2",
    name: "Scalp 15$ stop, RR 2.0",
    description: "Short-term scalp with 15$ stop",
    inputs: { riskPct: 0.5, rewardRatio: 2.0, leverage: 100, symbol: "XAUUSD" },
  },
  {
    id: "swing-50-rr4",
    name: "Swing 50$ stop, RR 4.0",
    description: "Swing trade with wide 50$ stop for large moves",
    inputs: { riskPct: 0.5, rewardRatio: 4.0, leverage: 100, symbol: "XAUUSD" },
  },
  {
    id: "conservative-20-rr3",
    name: "Conservative 20$ stop, RR 3.0",
    description: "Conservative setup with 20$ stop",
    inputs: { riskPct: 0.5, rewardRatio: 3.0, leverage: 100, symbol: "XAUUSD" },
  },
];

function makeCalcId(): string {
  return `calc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Core calculator function.
 */
export function calculateXau(input: XauCalcInput): XauCalcOutput {
  const meta: Required<XauCalcMeta> = { ...DEFAULT_META, ...input.meta };
  const costs: XauCalcCosts = { ...DEFAULT_COSTS, ...input.costs };
  const errors: string[] = [];
  const warnings: string[] = [];

  // ─── Validate inputs ───
  if (!Number.isFinite(input.balance) || input.balance <= 0) errors.push("Balance must be a positive finite number");
  if (!Number.isFinite(input.riskPct) || input.riskPct <= 0 || input.riskPct > 100) errors.push("Risk% must be between 0 and 100");
  if (!Number.isFinite(input.entryPrice) || input.entryPrice <= 0) errors.push("Entry price must be a positive finite number");
  if (!Number.isFinite(input.stopPrice) || input.stopPrice <= 0) errors.push("Stop price must be a positive finite number");
  if (input.rewardRatio !== undefined && (!Number.isFinite(input.rewardRatio) || input.rewardRatio <= 0)) {
    errors.push("rewardRatio must be a positive finite number");
  }
  if (input.takeProfitPrice !== undefined && (!Number.isFinite(input.takeProfitPrice) || input.takeProfitPrice <= 0)) {
    errors.push("takeProfitPrice must be a positive finite number");
  }
  if (!input.rewardRatio && input.takeProfitPrice === undefined) {
    errors.push("Either rewardRatio or takeProfitPrice must be provided");
  }

  // Validate meta overrides
  if (!Number.isFinite(meta.contractSize) || meta.contractSize <= 0) errors.push("meta.contractSize must be positive");
  if (!Number.isFinite(meta.minLot) || meta.minLot <= 0) errors.push("meta.minLot must be positive");
  if (!Number.isFinite(meta.lotStep) || meta.lotStep <= 0) errors.push("meta.lotStep must be positive");
  if (!Number.isFinite(meta.minStopDistance) || meta.minStopDistance < 0) errors.push("meta.minStopDistance must be non-negative");

  const stopDistanceUSD = Math.abs(input.entryPrice - input.stopPrice);

  if (stopDistanceUSD < meta.minStopDistance) {
    errors.push(
      `Stop distance $${stopDistanceUSD.toFixed(meta.pricePrecision)} is below the minimum $${meta.minStopDistance.toFixed(meta.pricePrecision)}. Increase your stop distance or reduce precision.`
    );
  }

  if (stopDistanceUSD <= 0) {
    errors.push("Stop price must differ from entry price");
  }

  // TP direction check
  const isLong = input.side === "buy";
  if (isLong && input.stopPrice > input.entryPrice) {
    errors.push("For long trades, stop must be below entry");
  }
  if (!isLong && input.stopPrice < input.entryPrice) {
    errors.push("For short trades, stop must be above entry");
  }

  // ─── Return early if fatal errors ───
  if (errors.length > 0) {
    return {
      recommendedLots: 0,
      dollarRisk: 0,
      stopDistanceUSD,
      marginUsed: 0,
      freeMarginPost: null,
      entryPrice: input.entryPrice,
      stopPrice: input.stopPrice,
      takeProfitPrice: 0,
      rewardRatio: 0,
      pipValue: 0,
      tickValue: 0,
      pricePrecision: meta.pricePrecision,
      lotStep: meta.lotStep,
      costAdjustedEntry: input.entryPrice,
      costAdjustedExit: input.stopPrice,
      breakevenPrice: 0,
      rMultipleAtTP: 0,
      plot: [],
      warnings,
      errors,
      calcId: makeCalcId(),
      costs,
    };
  }

  // ─── Lot sizing ───
  const riskAmount = input.balance * (input.riskPct / 100);
  // $1 move on 1.00 lot = $100 (100 oz × $1 = $100)
  const rawLots = riskAmount / (stopDistanceUSD * meta.contractSize);
  // Floor DOWN to lotStep to stay UNDER the risk budget (safer)
  const recommendedLots = Math.max(
    meta.minLot,
    Math.floor(rawLots / meta.lotStep) * meta.lotStep
  );

  const dollarRisk = recommendedLots * meta.contractSize * stopDistanceUSD;

  // ─── TP price ───
  let takeProfitPrice: number;
  let rewardRatio: number;
  if (input.takeProfitPrice !== undefined) {
    takeProfitPrice = input.takeProfitPrice;
    rewardRatio = stopDistanceUSD > 0
      ? Math.abs(takeProfitPrice - input.entryPrice) / stopDistanceUSD
      : 0;
  } else {
    rewardRatio = input.rewardRatio ?? 0;
    const tpDistance = rewardRatio * stopDistanceUSD;
    takeProfitPrice = isLong
      ? input.entryPrice + tpDistance
      : input.entryPrice - tpDistance;
  }

  // TP direction validation
  if (isLong && takeProfitPrice < input.entryPrice) {
    warnings.push("TP is below entry for a long trade — rewardRatio/takeProfitPrice may be inverted");
  }
  if (!isLong && takeProfitPrice > input.entryPrice) {
    warnings.push("TP is above entry for a short trade — rewardRatio/takeProfitPrice may be inverted");
  }

  // ─── Margin ───
  const marginUsed = (input.entryPrice * meta.contractSize * recommendedLots) / input.leverage;

  let freeMarginPost: number | null = null;
  if (input.freeMargin !== undefined) {
    freeMarginPost = input.freeMargin - marginUsed;
    if (freeMarginPost < FREE_MARGIN_BUFFER_MULTIPLIER * dollarRisk) {
      warnings.push(
        `Free margin post-trade ($${freeMarginPost.toFixed(2)}) is below ${FREE_MARGIN_BUFFER_MULTIPLIER}× dollar risk ($${(FREE_MARGIN_BUFFER_MULTIPLIER * dollarRisk).toFixed(2)}). Reduce size or add margin.`
      );
    }
  }

  // ─── Lot sizing overshoot guard ───
  if (rawLots < meta.minLot) {
    warnings.push(
      `Raw lot size (${rawLots.toFixed(4)}) is below minimum ${meta.minLot}. ` +
      `Forced to ${meta.minLot} lots — dollar risk will be $${dollarRisk.toFixed(2)} ` +
      `(requested $${riskAmount.toFixed(2)}). Verify this is acceptable before trading.`
    );
  }

  // ─── Cost adjustments ───
  // Spread and slippage are in PRICE units (e.g., $0.30 spread = $0.30 price gap).
  // Must multiply by position size (lots × contractSize) to get actual dollar impact.
  const halfSpread = costs.spread / 2;
  const costAdjustedEntry = isLong
    ? input.entryPrice + halfSpread + costs.slippage
    : input.entryPrice - halfSpread - costs.slippage;
  const costAdjustedExit = isLong
    ? input.stopPrice - halfSpread - costs.slippage
    : input.stopPrice + halfSpread + costs.slippage;

  // Total dollar cost = (spread + 2×slippage) × positionSize + commission
  const positionSizeOz = recommendedLots * meta.contractSize;
  const spreadSlippageCostUsd = (costs.spread + 2 * costs.slippage) * positionSizeOz;
  const commissionCostUsd = recommendedLots * costs.commissionPerLot;
  const totalCostUsd = spreadSlippageCostUsd + commissionCostUsd;

  // Breakeven: nominal entry ± price move needed to cover total costs (single accounting)
  const breakevenPrice = isLong
    ? input.entryPrice + totalCostUsd / positionSizeOz
    : input.entryPrice - totalCostUsd / positionSizeOz;

  // ─── P/L curve (plot) ±$100 around entry ───
  // Computed from nominal entry to avoid double-counting with totalCostUsd.
  const plot: Array<{ price: number; pnl: number }> = [];
  const step = 1.0; // $1 increments
  const range = 100;
  for (let p = input.entryPrice - range; p <= input.entryPrice + range + 0.001; p += step) {
    const roundedP = Math.round(p * 100) / 100;
    // Gross P&L from nominal entry, then subtract total round-trip cost once
    const grossPnL = isLong
      ? (roundedP - input.entryPrice) * positionSizeOz
      : (input.entryPrice - roundedP) * positionSizeOz;
    const pnl = grossPnL - totalCostUsd;
    plot.push({ price: roundedP, pnl: Math.round(pnl * 100) / 100 });
  }

  // ─── R-multiples ───
  const rMultipleAtTP = stopDistanceUSD > 0
    ? Math.abs(takeProfitPrice - input.entryPrice) / stopDistanceUSD
    : 0;

  // ─── Daily guardrail warnings ───
  if (input.dailyRealizedPnl !== undefined) {
    const profitLockThreshold = input.balance * (DAILY_PROFIT_LOCK_PCT / 100);
    const dailyStopThreshold = -input.balance * (DAILY_STOP_PCT / 100);
    if (input.dailyRealizedPnl >= profitLockThreshold) {
      warnings.push(
        `Daily realized P&L ($${input.dailyRealizedPnl.toFixed(2)}) has reached the profit-lock threshold (+${DAILY_PROFIT_LOCK_PCT}%). Consider stopping for the day.`
      );
    }
    if (input.dailyRealizedPnl <= dailyStopThreshold) {
      warnings.push(
        `Daily realized P&L ($${input.dailyRealizedPnl.toFixed(2)}) has hit the daily stop limit (-${DAILY_STOP_PCT}%). Trading should halt.`
      );
    }
  }

  // ─── Additional sanity checks ───
  if (recommendedLots > 10) {
    warnings.push(`Lot size (${recommendedLots.toFixed(2)}) is unusually large. Double-check your inputs.`);
  }
  if (rewardRatio < 2.0) {
    warnings.push(`Reward ratio (${rewardRatio.toFixed(1)}:1) is below the recommended 2:1 minimum.`);
  }

  return {
    recommendedLots,
    dollarRisk,
    stopDistanceUSD,
    marginUsed,
    freeMarginPost,
    entryPrice: input.entryPrice,
    stopPrice: input.stopPrice,
    takeProfitPrice,
    rewardRatio,
    pipValue: meta.contractSize, // $100 per $1 move on 1.00 lot
    tickValue: meta.contractSize * 0.01, // $1 per $0.01 move on 1.00 lot
    pricePrecision: meta.pricePrecision,
    lotStep: meta.lotStep,
    costAdjustedEntry,
    costAdjustedExit,
    breakevenPrice,
    rMultipleAtTP,
    plot,
    warnings,
    errors,
    calcId: makeCalcId(),
    costs,
  };
}

/**
 * In-memory ring buffer for audit logging (last 100 entries).
 */
const MAX_AUDIT_ENTRIES = 100;
let auditLog: Array<{
  timestamp: number;
  calcId: string;
  input: XauCalcInput;
  output: XauCalcOutput;
}> = [];

export function logCalcRequest(input: XauCalcInput, output: XauCalcOutput): void {
  auditLog.push({ timestamp: Date.now(), calcId: output.calcId, input, output });
  if (auditLog.length > MAX_AUDIT_ENTRIES) {
    auditLog = auditLog.slice(-MAX_AUDIT_ENTRIES);
  }
}

export function getCalcAuditLog(limit = 100): typeof auditLog {
  return auditLog.slice(-limit);
}

/**
 * Try to fetch live cTrader metadata if connected.
 * Returns enriched defaults; falls back to hardcoded values.
 */
export async function getXauCalcLiveMeta(
  ctraderApi: any
): Promise<{
  bid: number | null;
  ask: number | null;
  spread: number | null;
  balance: number | null;
  accountId: number | null;
  connected: boolean;
}> {
  if (!ctraderApi || !ctraderApi.isConnected) {
    return { bid: null, ask: null, spread: null, balance: null, accountId: null, connected: false };
  }
  try {
    const status = ctraderApi.getStatus();
    const bid = status.lastSpot?.bid ?? null;
    const ask = status.lastSpot?.ask ?? null;
    const spread = bid !== null && ask !== null ? Math.abs(ask - bid) : null;
    const balance = ctraderApi._balance ?? null;
    return {
      bid,
      ask,
      spread,
      balance,
      accountId: ctraderApi.configAccountId ?? null,
      connected: true,
    };
  } catch {
    return { bid: null, ask: null, spread: null, balance: null, accountId: null, connected: false };
  }
}
