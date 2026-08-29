import type { Candle } from "../shared/schema";
import type { SRLevel, SRSignalKind } from "./sr-backtest";

export type AuctionSignal = {
  side: "buy" | "sell";
  kind: SRSignalKind;
  level: SRLevel;
};

export type AuctionConfirmationInput = {
  config: Record<string, any>;
  signal: AuctionSignal;
  signalCandle: Candle;
  recentCandles: Candle[];
  entryPrice: number;
  targetPoints: number;
  zonePoints: number;
  breakoutBufferPoints: number;
};

export type AuctionConfirmationResult = {
  enabled: boolean;
  score: number;
  action: "full" | "reduce" | "block";
  riskMultiplier: number;
  label: string;
  notes: string[];
  features: {
    volumeRatio: number | null;
    rangeRatio: number | null;
    bodyEfficiency: number;
    closePosition: number;
    entryDistance: number;
  };
};

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function avg(values: number[]): number | null {
  const clean = values.filter(v => Number.isFinite(v) && v > 0);
  if (clean.length === 0) return null;
  return clean.reduce((sum, value) => sum + value, 0) / clean.length;
}

export function scoreAuctionConfirmation(input: AuctionConfirmationInput): AuctionConfirmationResult {
  const enabled = bool(input.config.auctionConfirmEnabled, false);
  const blockScore = num(input.config.auctionConfirmBlockScore, 32);
  const fullRiskScore = num(input.config.auctionConfirmFullRiskScore, 55);
  const reducedRiskFactor = clamp(num(input.config.auctionConfirmReducedRiskFactor, 0.5), 0.1, 1);
  const highVolumeRatio = num(input.config.auctionConfirmHighVolumeRatio, 1.15);
  const lowVolumeRatio = num(input.config.auctionConfirmLowVolumeRatio, 0.7);
  const expansionRangeRatio = num(input.config.auctionConfirmExpansionRangeRatio, 1.1);

  const c = input.signalCandle;
  const range = Math.max(0, c.high - c.low);
  const body = Math.abs(c.close - c.open);
  const bodyEfficiency = range > 0 ? body / range : 0;
  const closePosition = range > 0 ? (c.close - c.low) / range : 0.5;
  const avgRange = avg(input.recentCandles.map(bar => bar.high - bar.low));
  const rangeRatio = avgRange ? range / avgRange : null;
  const avgVolume = avg(input.recentCandles.map(bar => Number(bar.volume ?? 0)));
  const candleVolume = Number(c.volume ?? 0);
  const volumeRatio = avgVolume && candleVolume > 0 ? candleVolume / avgVolume : null;
  const level = input.signal.level.price;
  const entryDistance = Math.abs(input.entryPrice - level);

  let score = 50;
  const notes: string[] = [];

  if (volumeRatio !== null) {
    if (volumeRatio >= highVolumeRatio) {
      score += input.signal.kind === "breakout" ? 10 : 7;
      notes.push(`volume ${volumeRatio.toFixed(2)}x`);
    } else if (volumeRatio < lowVolumeRatio) {
      score -= 5;
      notes.push(`quiet volume ${volumeRatio.toFixed(2)}x`);
    }
  } else {
    notes.push("volume neutral");
  }

  if (rangeRatio !== null) {
    if (input.signal.kind === "breakout") {
      if (rangeRatio >= expansionRangeRatio) {
        score += 12;
        notes.push(`range expansion ${rangeRatio.toFixed(2)}x`);
      } else if (rangeRatio < 0.8) {
        score -= 8;
        notes.push(`thin breakout range ${rangeRatio.toFixed(2)}x`);
      }
    } else {
      if (rangeRatio > 2.2) {
        score -= 12;
        notes.push(`violent probe ${rangeRatio.toFixed(2)}x`);
      } else if (rangeRatio >= 0.6 && rangeRatio <= 1.7) {
        score += 5;
        notes.push(`controlled probe ${rangeRatio.toFixed(2)}x`);
      }
    }
  } else {
    notes.push("range neutral");
  }

  if (input.signal.kind === "bounce") {
    const sideSign = input.signal.side === "buy" ? 1 : -1;
    const reclaim = sideSign * (c.close - level);
    const wickBeyond = input.signal.side === "buy" ? level - c.low : c.high - level;
    const rejectionWick = input.signal.side === "buy"
      ? Math.min(c.open, c.close) - c.low
      : c.high - Math.max(c.open, c.close);
    const correctCloseSide = reclaim > 0;

    if (correctCloseSide) {
      score += clamp((reclaim / Math.max(input.zonePoints, 0.01)) * 10, 0, 12);
      notes.push("level reclaimed");
    } else {
      score -= 25;
      notes.push("failed reclaim");
    }

    if (wickBeyond >= input.zonePoints * 0.35 && rejectionWick >= Math.max(body * 0.6, input.zonePoints * 0.25)) {
      score += 10;
      notes.push("absorption wick");
    }

    if (input.signal.side === "buy") {
      if (closePosition >= 0.6) score += 6;
      else if (closePosition < 0.45) score -= 8;
    } else {
      if (closePosition <= 0.4) score += 6;
      else if (closePosition > 0.55) score -= 8;
    }
  } else {
    const breakDistance = input.signal.side === "buy" ? c.close - level : level - c.close;
    score += clamp((breakDistance / Math.max(input.breakoutBufferPoints, 0.01)) * 8, 0, 12);
    if (breakDistance > 0) notes.push("accepted beyond level");
    else {
      score -= 25;
      notes.push("no acceptance beyond level");
    }

    if (input.signal.side === "buy") {
      if (closePosition >= 0.65) score += 8;
      else if (closePosition < 0.5) score -= 8;
      if (input.entryPrice < level) {
        score -= 20;
        notes.push("entry reclaimed below level");
      }
    } else {
      if (closePosition <= 0.35) score += 8;
      else if (closePosition > 0.5) score -= 8;
      if (input.entryPrice > level) {
        score -= 20;
        notes.push("entry reclaimed above level");
      }
    }

    if (bodyEfficiency >= 0.55) score += 5;
    else if (bodyEfficiency < 0.25) score -= 6;
  }

  const chaseLimit = Math.max(input.targetPoints * 0.8, input.zonePoints * 2);
  if (entryDistance > chaseLimit) {
    score -= entryDistance > input.targetPoints * 1.2 ? 15 : 8;
    notes.push(`entry stretched ${entryDistance.toFixed(2)} pts`);
  }

  score = Math.round(clamp(score, 0, 100));
  const action = !enabled || score >= fullRiskScore ? "full" : score < blockScore ? "block" : "reduce";
  const label = action === "full"
    ? "auction_full_risk"
    : action === "reduce"
      ? "auction_reduced_risk"
      : "auction_block";

  return {
    enabled,
    score,
    action,
    riskMultiplier: action === "reduce" ? reducedRiskFactor : 1,
    label,
    notes,
    features: {
      volumeRatio,
      rangeRatio,
      bodyEfficiency: +bodyEfficiency.toFixed(3),
      closePosition: +closePosition.toFixed(3),
      entryDistance: +entryDistance.toFixed(2),
    },
  };
}
