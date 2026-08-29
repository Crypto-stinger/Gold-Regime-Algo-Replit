import { randomUUID } from "crypto";
import type {
  BacktestConfig, BacktestResult, BacktestStats, BacktestDiagnostics,
  Candle, EquityPoint, Trade,
  HourlyPerformance, DayOfWeekPerformance, UploadedData,
} from "../shared/schema";
import { calcATR } from "./regime-engine";
import { updateRunnerExtreme, computeTrailStop } from "./runner-trail";
import { scoreAuctionConfirmation } from "./auction-confirmation";
import { isXauMarketClosed } from "./filters";

// ---------------------------------------------------------------------------
// S/R Bounce-or-Breakout engine
//
// Philosophy (per the Chairman): strong support/resistance levels form and
// matter regardless of the time of day. When price reaches a strong level we
// ask one question — does it BOUNCE off the level or PLOUGH through it? —
// and we trade the answer with a small fixed target (default 5 points).
// A daily profit target (default $500) banks the day and stops trading.
//
// No session windows. No regime dead-zone. Hard risk rails still apply:
// per-trade risk %, daily loss halt, max drawdown, max trades per day.
// ---------------------------------------------------------------------------

export type SRLevel = {
  price: number;
  touches: number;
};

export type SRSignalKind = "bounce" | "breakout" | "reversal" | "displacement";

export type SRSignal = {
  side: "buy" | "sell";
  level: SRLevel;
  kind: SRSignalKind;
  stopAnchor?: number;
  structureBreak?: number;
};

/**
 * Deliberately opt-in hook for offline research comparisons. It is not part of
 * BacktestConfig and no production caller supplies it, so experimental context
 * (such as external gamma levels) cannot change the V16 strategy by accident.
 */
export type SRResearchEntryContext = {
  timestamp: string;
  candle: Candle;
  previousCandle: Candle;
  twoBarsAgo: Candle;
  atr: number;
  signal: SRSignal;
  auction?: ReturnType<typeof scoreAuctionConfirmation>;
  auctionRiskMultiplier?: number;
  entryPrice?: number;
};

export type SRBacktestResearchOptions = {
  /**
   * Return a human-readable reason to skip this otherwise-valid entry. The
   * hook is intentionally available only to standalone research callers.
   */
  entryBlocker?: (context: SRResearchEntryContext) => string | null | undefined;
  /** Observability for a research report; never used by the live trader. */
  onEntryBlocked?: (context: SRResearchEntryContext, reason: string) => void;
};

// Build S/R levels from daily candles STRICTLY BEFORE `beforeDayKey`
// (no lookahead). Pivot highs/lows (2-bar fractals) clustered within
// tolerancePoints; strength = touch count.
// Exported so the LIVE trader uses the EXACT same level logic as the backtest.
export function buildLevels(
  daily: Candle[],
  beforeDayKey: string,
  lookbackDays: number,
  tolerancePoints: number,
  minTouches: number,
): SRLevel[] {
  const past = daily.filter(d => d.timestamp.substring(0, 10) < beforeDayKey);
  const window = past.slice(-lookbackDays);
  if (window.length < 5) return [];

  const pivots: number[] = [];
  for (let i = 2; i < window.length - 2; i++) {
    const h = window[i].high;
    if (h >= window[i - 1].high && h >= window[i - 2].high && h >= window[i + 1].high && h >= window[i + 2].high) {
      pivots.push(h);
    }
    const l = window[i].low;
    if (l <= window[i - 1].low && l <= window[i - 2].low && l <= window[i + 1].low && l <= window[i + 2].low) {
      pivots.push(l);
    }
  }
  // Recent extremes always count as levels even without full fractal shape.
  const recent = window.slice(-20);
  pivots.push(Math.max(...recent.map(c => c.high)));
  pivots.push(Math.min(...recent.map(c => c.low)));

  pivots.sort((a, b) => a - b);
  const clusters: { sum: number; count: number }[] = [];
  for (const p of pivots) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(p - last.sum / last.count) <= tolerancePoints) {
      last.sum += p;
      last.count++;
    } else {
      clusters.push({ sum: p, count: 1 });
    }
  }

  return clusters
    .map(c => ({ price: +(c.sum / c.count).toFixed(2), touches: c.count }))
    .filter(l => l.touches >= minTouches);
}

export function detectStructureReversalSignal(
  completedBars: Candle[],
  level: SRLevel,
  zonePoints: number,
  breakoutBufferPoints: number,
  lookbackBars = 8,
): SRSignal | null {
  const bars = completedBars.slice(-lookbackBars);
  if (bars.length < 5) return null;

  const signalBar = bars[bars.length - 1];
  const prior = bars.slice(0, -1);
  const recent = prior.slice(-3);
  const early = prior.slice(0, Math.max(1, prior.length - 3));
  const L = level.price;

  const lowestPrior = Math.min(...prior.map(b => b.low));
  const highestPrior = Math.max(...prior.map(b => b.high));
  const lowIndex = prior.findIndex(b => b.low === lowestPrior);
  const highIndex = prior.findIndex(b => b.high === highestPrior);
  const afterLow = prior.slice(lowIndex + 1);
  const afterHigh = prior.slice(highIndex + 1);
  const recentLow = Math.min(...recent.map(b => b.low));
  const recentHigh = Math.max(...recent.map(b => b.high));
  const earlyLow = Math.min(...early.map(b => b.low));
  const earlyHigh = Math.max(...early.map(b => b.high));
  const recentStructureHigh = afterLow.length > 0 ? Math.max(...afterLow.map(b => b.high)) : Math.max(...recent.map(b => b.high));
  const recentStructureLow = afterHigh.length > 0 ? Math.min(...afterHigh.map(b => b.low)) : Math.min(...recent.map(b => b.low));

  const sweptSupport = lowestPrior <= L + zonePoints;
  const downPressure = recentLow <= earlyLow + breakoutBufferPoints;
  const higherLowFormed = recent.slice(-2).some(b => b.low > lowestPrior + breakoutBufferPoints * 0.25);
  const bullishBreak = signalBar.close > recentStructureHigh + breakoutBufferPoints;
  const bullishAcceptance = signalBar.close > L + Math.min(zonePoints, breakoutBufferPoints);
  if (sweptSupport && downPressure && higherLowFormed && bullishBreak && bullishAcceptance) {
    return {
      side: "buy",
      level,
      kind: "reversal",
      stopAnchor: lowestPrior,
      structureBreak: recentStructureHigh,
    };
  }

  const sweptResistance = highestPrior >= L - zonePoints;
  const upPressure = recentHigh >= earlyHigh - breakoutBufferPoints;
  const lowerHighFormed = recent.slice(-2).some(b => b.high < highestPrior - breakoutBufferPoints * 0.25);
  const bearishBreak = signalBar.close < recentStructureLow - breakoutBufferPoints;
  const bearishAcceptance = signalBar.close < L - Math.min(zonePoints, breakoutBufferPoints);
  if (sweptResistance && upPressure && lowerHighFormed && bearishBreak && bearishAcceptance) {
    return {
      side: "sell",
      level,
      kind: "reversal",
      stopAnchor: highestPrior,
      structureBreak: recentStructureLow,
    };
  }

  return null;
}

export function detectRapidDisplacementSignal(
  completedBars: Candle[],
  level: SRLevel,
  atr: number,
  breakoutBufferPoints: number,
  thresholdAtr = 2,
  lookbackBars = 6,
): SRSignal | null {
  const bars = completedBars.slice(-lookbackBars);
  if (bars.length < 4 || !Number.isFinite(atr) || atr <= 0) return null;

  const first = bars[0];
  const signalBar = bars[bars.length - 1];
  const prior = bars.slice(0, -1);
  const L = level.price;
  const move = signalBar.close - first.close;
  const threshold = atr * thresholdAtr;
  const priorHigh = Math.max(...prior.map(b => b.high));
  const priorLow = Math.min(...prior.map(b => b.low));
  const recent = bars.slice(-3);

  if (
    move <= -threshold &&
    first.close > L &&
    signalBar.close < L - breakoutBufferPoints &&
    signalBar.close < priorLow - breakoutBufferPoints
  ) {
    return {
      side: "sell",
      level,
      kind: "displacement",
      stopAnchor: Math.max(...recent.map(b => b.high)),
      structureBreak: priorLow,
    };
  }

  if (
    move >= threshold &&
    first.close < L &&
    signalBar.close > L + breakoutBufferPoints &&
    signalBar.close > priorHigh + breakoutBufferPoints
  ) {
    return {
      side: "buy",
      level,
      kind: "displacement",
      stopAnchor: Math.min(...recent.map(b => b.low)),
      structureBreak: priorHigh,
    };
  }

  return null;
}

const yieldEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));
const YIELD_CHECK_EVERY_N_BARS = 2000;
const YIELD_BUDGET_MS = 40;

export async function runSRBacktest(
  config: BacktestConfig,
  uploadedData?: UploadedData,
  researchOptions?: SRBacktestResearchOptions,
): Promise<BacktestResult> {
  if (!uploadedData || uploadedData.daily.length === 0) {
    throw new Error("No market data available. Fetch live data or upload CSV files before running a backtest.");
  }

  let daily = uploadedData.daily;
  let m15 = uploadedData.m15 ?? [];
  let m1 = uploadedData.m1 ?? [];
  let h1 = uploadedData.h1;

  // Keep FULL daily history for level building (levels need lookback before
  // the start date); only the execution candles are date-filtered.
  const startMs = config.startDate ? new Date(config.startDate).getTime() : 0;
  const endMs = config.endDate ? new Date(config.endDate + "T23:59:59Z").getTime() : Infinity;
  const inRange = (c: Candle) => {
    const t = new Date(c.timestamp).getTime();
    return t >= startMs && t <= endMs;
  };
  m15 = m15.filter(inRange);
  m1 = m1.filter(inRange);
  h1 = h1.filter(inRange);
  daily = daily.filter(c => new Date(c.timestamp).getTime() <= endMs);

  const execTF = config.executionTimeframe ?? "15min";
  let candles: Candle[];
  if (execTF === "1min" && m1.length > 0) candles = m1;
  else if (execTF === "15min" && m15.length > 0) candles = m15;
  else candles = h1;
  if (candles.length < 50) {
    throw new Error(`Not enough ${execTF} candles in the selected date range (${candles.length}).`);
  }

  const targetPoints = config.srTargetPoints ?? 5;
  const lookbackDays = config.srLevelLookbackDays ?? 90;
  const tolerancePoints = config.srLevelTolerancePoints ?? 4;
  const minTouches = config.srMinTouches ?? 2;
  const zonePoints = config.srZonePoints ?? 3;
  const stopBufferPoints = config.srStopBufferPoints ?? 3;
  const breakoutBufferPoints = config.srBreakoutBufferPoints ?? 2;
  const reversalEnabled = config.srReversalEnabled ?? true;
  const displacementEnabled = config.srDisplacementEnabled ?? true;
  const displacementThresholdAtr = config.srDisplacementThresholdAtr ?? 2;
  const dailyProfitTargetUSD = config.srDailyProfitTargetUSD ?? 500;
  const levelCooldownBars = config.srLevelCooldownBars ?? 16;
  const adaptiveTarget = config.srAdaptiveTarget ?? false;
  const breakEvenTriggerPoints = config.srBreakEvenTriggerPoints ?? 0;
  const tp1Points = config.srTp1Points ?? 0;
  const tp1ClosePct = config.srTp1ClosePct ?? 50;
  const beAfterTp1Points = config.srBeAfterTp1Points ?? 0;
  const runnerTrailAtrMult = config.srRunnerTrailAtrMult ?? 0;
  const runnerIgnoreTarget = config.srRunnerIgnoreTarget ?? false;
  const lossLockoutBars = config.srLossLockoutBars ?? 0;
  const overnightBlackoutEnabled = config.srOvernightBlackoutEnabled ?? false;
  const blackoutStartHour = config.srOvernightBlackoutStartHourUTC ?? 21;
  const blackoutEndHour = config.srOvernightBlackoutEndHourUTC ?? 2;
  // Wrap-around aware: start 21 / end 2 blocks hours 21,22,23,0,1.
  const inOvernightBlackout = (utcHour: number): boolean => {
    if (!overnightBlackoutEnabled) return false;
    if (blackoutStartHour === blackoutEndHour) return false;
    return blackoutStartHour < blackoutEndHour
      ? utcHour >= blackoutStartHour && utcHour < blackoutEndHour
      : utcHour >= blackoutStartHour || utcHour < blackoutEndHour;
  };

  const maxDailyLossUSD = config.maxDailyLossUSD ?? 500;
  const riskPerTradePct = config.riskPerTradePct ?? 0.5;
  const leverageMultiplier = config.leverage ?? 100;
  const spread = config.spreadPoints ?? 0.3;
  const slippage = config.slippagePoints ?? 0.1;
  // Cash round-trip cost per unit: debited from realized P&L proportionally
  // at partials and the final exit (sums to exactly cost × full size per
  // trade). Unlike the entry-price offset, this reduces NET P&L directly.
  const costPerUnitRT = config.costPerUnitRT ?? 0;

  const atrValues = calcATR(candles, config.atrPeriod ?? 14);

  let balance = config.startingBalance;
  let peak = config.startingBalance;

  let openTrade: {
    entryTime: string;
    side: "buy" | "sell";
    entry: number;
    stop: number;
    target: number;
    entryReason: string;
    atrAtEntry: number;
    lotSize: number; // OUNCES (engine-internal unit, same as other engines)
    initialRiskDollars: number; // risk at entry (full size × initial stop distance)
    beMoved: boolean; // stop pulled to break-even after traction
    tp1Done: boolean; // partial profit already banked
    partialPnl: number; // banked P&L from the TP1 partial close
    levelPrice: number; // the S/R level this trade was taken at
    runnerExtreme: number; // best price seen since TP1 (trail anchor); 0 = unset
  } | null = null;

  const trades: Trade[] = [];
  const dailyPnlTracker: Record<string, number> = {};
  const dailyLossTracker: Record<string, number> = {};
  const dailyTradeCounter: Record<string, number> = {};
  let consecutiveLosses = 0;
  let lastTradeWasLoss = false;
  let cooldownBarsRemaining = 0;

  const diagnostics: BacktestDiagnostics = {
    blockedBySession: 0, blockedByNews: 0, blockedByGap: 0,
    blockedByMidpointBand: 0, blockedByRetestDistance: 0, blockedByWickRatio: 0,
    blockedByCompression: 0, blockedByExpansion: 0, blockedByEntryWindow: 0,
    blockedByMaxTradesPerDay: 0, blockedByMaxDrawdown: 0, blockedByDailyLossLimit: 0,
    blockedByConsecutiveLossLimit: 0, reducedSizeAfterLossCount: 0,
    atrScaledRiskCount: 0, secondTradeReducedRiskCount: 0,
    buyCandidates: 0, sellCandidates: 0,
    acceptedBuyTrades: 0, acceptedSellTrades: 0,
    blockedByNarrowRange: 0, blockedByExtremeATR: 0,
    blockedByPeakHours: 0, blockedByAvoidHours: 0, blockedByVolumeProfile: 0,
    srProfitTargetHalts: 0,
    srLevelCooldownSkips: 0,
    blockedByAuctionConfirmation: 0,
    auctionReducedRiskCount: 0,
    auctionFullRiskCount: 0,
  };
  let auctionScoreTotal = 0;
  let auctionScoreCount = 0;

  const regimeCounts = { range: 0, trend: 0, no_trade: 0 };

  let currentDayKey = "";
  let levels: SRLevel[] = [];
  const levelCooldown = new Map<string, number>(); // "price:side" -> bar index when tradable again
  const levelLossLockout = new Map<number, number>(); // level price -> bar index when tradable again (both sides)

  let lastYieldAt = Date.now();

  for (let i = 2; i < candles.length; i++) {
    if (i % YIELD_CHECK_EVERY_N_BARS === 0 && Date.now() - lastYieldAt >= YIELD_BUDGET_MS) {
      await yieldEventLoop();
      lastYieldAt = Date.now();
    }

    const candle = candles[i];
    const prev = candles[i - 1];
    const prev2 = candles[i - 2];
    const ts = candle.timestamp;
    const dayKey = ts.substring(0, 10);
    const atr = atrValues[i];

    if (dayKey !== currentDayKey) {
      currentDayKey = dayKey;
      levels = buildLevels(daily, dayKey, lookbackDays, tolerancePoints, minTouches);
      levelCooldown.clear();
      levelLossLockout.clear();
    }

    // ---- manage open trade ----
    if (openTrade) {
      let exitPrice: number | null = null;
      let reason: "stop" | "target" | "breakeven" | null = null;
      const stopHit = openTrade.side === "buy"
        ? candle.low <= openTrade.stop
        : candle.high >= openTrade.stop;
      if (stopHit) {
        exitPrice = openTrade.stop;
        reason = openTrade.beMoved || openTrade.tp1Done ? "breakeven" : "stop";
      } else {
        // TP1 partial: bank a slice at the first target, pull stop to entry,
        // leave the runner heading for the (adaptive) final target.
        if (tp1Points > 0 && !openTrade.tp1Done) {
          const tp1Price = openTrade.side === "buy"
            ? openTrade.entry + tp1Points
            : openTrade.entry - tp1Points;
          const tp1Hit = openTrade.side === "buy"
            ? candle.high >= tp1Price
            : candle.low <= tp1Price;
          if (tp1Hit) {
            const closeOz = +(openTrade.lotSize * (tp1ClosePct / 100)).toFixed(2);
            let pPnl = (tp1Price - openTrade.entry) * closeOz;
            if (openTrade.side === "sell") pPnl *= -1;
            pPnl -= slippage * closeOz * 0.5;
            pPnl -= costPerUnitRT * closeOz;
            openTrade.partialPnl += pPnl;
            openTrade.lotSize = +(openTrade.lotSize - closeOz).toFixed(2);
            openTrade.tp1Done = true;
            openTrade.runnerExtreme = tp1Price; // conservative trail anchor
            if (beAfterTp1Points <= 0) {
              openTrade.stop = openTrade.entry; // legacy: runner risk-free immediately
            }
          }
        }
        const targetActive = !(runnerIgnoreTarget && openTrade.tp1Done);
        const targetHit = targetActive && (openTrade.side === "buy"
          ? candle.high >= openTrade.target
          : candle.low <= openTrade.target);
        if (targetHit) { exitPrice = openTrade.target; reason = "target"; }
      }

      // Break-even move: if this candle reached the trigger distance in our
      // favor (and we did NOT get stopped/targeted this candle), pull the stop
      // to entry FOR SUBSEQUENT candles. Conservative: never applied same-bar,
      // so no intrabar lookahead optimism.
      if (exitPrice === null && breakEvenTriggerPoints > 0 && openTrade && !openTrade.beMoved) {
        const reached = openTrade.side === "buy"
          ? candle.high >= openTrade.entry + breakEvenTriggerPoints
          : candle.low <= openTrade.entry - breakEvenTriggerPoints;
        if (reached) {
          openTrade.stop = openTrade.entry;
          openTrade.beMoved = true;
        }
      }

      // Delayed break-even after TP1: only pull the runner's stop to entry
      // once profit reached +beAfterTp1Points from entry (never same-bar-exit).
      if (exitPrice === null && openTrade && openTrade.tp1Done && beAfterTp1Points > 0 && !openTrade.beMoved) {
        const reached = openTrade.side === "buy"
          ? candle.high >= openTrade.entry + beAfterTp1Points
          : candle.low <= openTrade.entry - beAfterTp1Points;
        if (reached) {
          const improves = openTrade.side === "buy"
            ? openTrade.entry > openTrade.stop
            : openTrade.entry < openTrade.stop;
          if (improves) openTrade.stop = openTrade.entry;
          openTrade.beMoved = true;
        }
      }

      // ATR trail on the runner: tighten-only, anchored to the best price
      // since TP1, applied for SUBSEQUENT bars (no same-bar lookahead).
      if (exitPrice === null && openTrade && openTrade.tp1Done && runnerTrailAtrMult > 0 && !isNaN(atr) && atr > 0) {
        openTrade.runnerExtreme = updateRunnerExtreme(openTrade.side, openTrade.runnerExtreme, candle.high, candle.low);
        const trailStop = computeTrailStop(openTrade.side, openTrade.runnerExtreme, atr, runnerTrailAtrMult);
        const improves = openTrade.side === "buy"
          ? trailStop > openTrade.stop
          : trailStop < openTrade.stop;
        const safe = openTrade.side === "buy" ? trailStop < candle.close : trailStop > candle.close;
        if (improves && safe) openTrade.stop = trailStop;
      }

      if (exitPrice !== null && reason !== null) {
        let pnl = (exitPrice - openTrade.entry) * openTrade.lotSize;
        if (openTrade.side === "sell") pnl *= -1;
        pnl -= slippage * openTrade.lotSize * 0.5;
        pnl -= costPerUnitRT * openTrade.lotSize;
        pnl += openTrade.partialPnl; // include the banked TP1 slice
        balance += pnl;
        if (balance > peak) peak = balance;

        dailyPnlTracker[dayKey] = (dailyPnlTracker[dayKey] ?? 0) + pnl;
        const riskDollars = openTrade.initialRiskDollars;
        const resultR = riskDollars > 0 ? pnl / riskDollars : 0;

        if (pnl < 0) {
          if (lossLockoutBars > 0) {
            // This level burned us — lock it out (both directions).
            levelLossLockout.set(openTrade.levelPrice, i + lossLockoutBars);
          }
          dailyLossTracker[dayKey] = (dailyLossTracker[dayKey] ?? 0) + Math.abs(pnl);
          consecutiveLosses++;
          lastTradeWasLoss = true;
          if (consecutiveLosses >= config.maxConsecutiveLosses) {
            cooldownBarsRemaining = config.postLossCooldownBars;
          }
        } else {
          consecutiveLosses = 0;
          lastTradeWasLoss = false;
        }

        trades.push({
          id: randomUUID(),
          entryTime: openTrade.entryTime,
          exitTime: ts,
          side: openTrade.side,
          regime: "range",
          entryReason: openTrade.entryReason,
          exitReason: reason,
          entryPrice: +openTrade.entry.toFixed(2),
          exitPrice: +exitPrice.toFixed(2),
          stopLoss: +openTrade.stop.toFixed(2),
          takeProfit: +openTrade.target.toFixed(2),
          pnl: +pnl.toFixed(2),
          resultR: +resultR.toFixed(2),
          balance: +balance.toFixed(2),
          atrAtEntry: +openTrade.atrAtEntry.toFixed(2),
          signalType: openTrade.entryReason,
        });
        openTrade = null;
      }
    }

    if (openTrade) continue;
    if (isXauMarketClosed(ts)) {
      diagnostics.blockedBySession++;
      regimeCounts.no_trade++;
      continue;
    }
    if (levels.length === 0) { regimeCounts.no_trade++; continue; }
    if (isNaN(atr) || atr <= 0) { regimeCounts.no_trade++; continue; }

    // ---- daily halts ----
    if (dailyProfitTargetUSD > 0 && (dailyPnlTracker[dayKey] ?? 0) >= dailyProfitTargetUSD) {
      diagnostics.srProfitTargetHalts!++; // daily profit target hit — banked the day
      continue;
    }
    if ((dailyLossTracker[dayKey] ?? 0) >= maxDailyLossUSD) {
      diagnostics.blockedByDailyLossLimit++;
      continue;
    }
    if ((dailyTradeCounter[dayKey] ?? 0) >= config.maxTradesPerDay) {
      diagnostics.blockedByMaxTradesPerDay++;
      continue;
    }
    const currentDDPct = peak > 0 ? ((peak - balance) / peak) * 100 : 0;
    if (currentDDPct >= config.maxDrawdownPct) {
      diagnostics.blockedByMaxDrawdown++;
      continue;
    }
    if (cooldownBarsRemaining > 0) {
      cooldownBarsRemaining--;
      diagnostics.blockedByConsecutiveLossLimit++;
      continue;
    }

    // ---- signal detection at the nearest relevant level ----
    let signal: SRSignal | null = null;

    for (const level of levels) {
      const L = level.price;
      const lockedUntil = levelLossLockout.get(L) ?? 0;
      if (i < lockedUntil) continue; // level burned us recently — leave it alone

      // BOUNCE off support: prev bar dipped into the zone below/at the level
      // and closed back ABOVE it (rejection) → buy the bounce.
      if (prev.low <= L + zonePoints && prev.low >= L - zonePoints && prev.close > L && prev2.close > L) {
        signal = { side: "buy", level, kind: "bounce" };
      }
      // BOUNCE off resistance: prev bar poked into the zone and closed back BELOW → sell.
      else if (prev.high >= L - zonePoints && prev.high <= L + zonePoints && prev.close < L && prev2.close < L) {
        signal = { side: "sell", level, kind: "bounce" };
      }
      // PLOUGH THROUGH resistance: prev2 closed below the level, prev closed
      // decisively above it → buy the breakout.
      else if (prev2.close < L && prev.close > L + breakoutBufferPoints) {
        signal = { side: "buy", level, kind: "breakout" };
      }
      // PLOUGH THROUGH support: mirror → sell the breakdown.
      else if (prev2.close > L && prev.close < L - breakoutBufferPoints) {
        signal = { side: "sell", level, kind: "breakout" };
      }
      // STRUCTURE SHIFT / REVERSAL: price probes a strong level, fails to
      // continue the old direction, forms a higher low/lower high, then breaks
      // the latest minor structure the other way.
      else if (reversalEnabled) {
        signal = detectStructureReversalSignal(
          candles.slice(Math.max(0, i - 8), i),
          level,
          zonePoints,
          breakoutBufferPoints,
        );
      }
      if (!signal && displacementEnabled) {
        signal = detectRapidDisplacementSignal(
          candles.slice(Math.max(0, i - 6), i),
          level,
          atr,
          breakoutBufferPoints,
          displacementThresholdAtr,
        );
      }

      if (signal) {
        const cdKey = `${L}:${signal.side}`;
        const readyAt = levelCooldown.get(cdKey) ?? 0;
        if (i < readyAt) {
          diagnostics.srLevelCooldownSkips!++; // level on cooldown
          signal = null;
          continue;
        }
        break;
      }
    }

    if (!signal) { regimeCounts.no_trade++; continue; }

    // Overnight entry blackout: a valid signal fired but we're in the dead
    // low-liquidity window — skip the NEW entry (open trades above are still
    // managed every bar regardless of the hour).
    if (inOvernightBlackout(new Date(ts).getUTCHours())) {
      diagnostics.blockedBySession++;
      regimeCounts.no_trade++;
      continue;
    }

    if (signal.side === "buy") diagnostics.buyCandidates++;
    else diagnostics.sellCandidates++;

    const L = signal.level.price;
    const entry = candle.open + (signal.side === "buy" ? spread + slippage : -(spread + slippage));

    let auctionRiskMultiplier = 1;
    const auctionLookback = config.auctionConfirmVolumeLookback ?? 20;
    const auction = scoreAuctionConfirmation({
      config,
      signal,
      signalCandle: prev,
      recentCandles: candles.slice(Math.max(0, i - 1 - auctionLookback), i - 1),
      entryPrice: entry,
      targetPoints,
      zonePoints,
      breakoutBufferPoints,
    });
    if (auction.enabled) {
      auctionScoreTotal += auction.score;
      auctionScoreCount++;
      if (auction.action === "block") {
        diagnostics.blockedByAuctionConfirmation!++;
        regimeCounts.no_trade++;
        continue;
      }
      if (auction.action === "reduce") {
        auctionRiskMultiplier = auction.riskMultiplier;
        diagnostics.auctionReducedRiskCount!++;
      } else {
        diagnostics.auctionFullRiskCount!++;
      }
    }

    // Research-only context filters run after normal signal + auction scoring
    // and before an order would be opened. This lets offline studies compare
    // context policies (news, gamma, etc.) without wiring them into V16/live.
    const researchContext: SRResearchEntryContext = {
      timestamp: ts,
      candle,
      previousCandle: prev,
      twoBarsAgo: prev2,
      atr,
      signal,
      auction,
      auctionRiskMultiplier,
      entryPrice: entry,
    };
    const researchBlockReason = researchOptions?.entryBlocker?.(researchContext);
    if (researchBlockReason) {
      if (researchBlockReason.startsWith("news")) diagnostics.blockedByNews++;
      researchOptions?.onEntryBlocked?.(researchContext, researchBlockReason);
      regimeCounts.no_trade++;
      continue;
    }

    let stop: number;
    if (signal.kind === "bounce") {
      stop = signal.side === "buy" ? L - zonePoints - stopBufferPoints : L + zonePoints + stopBufferPoints;
    } else if ((signal.kind === "reversal" || signal.kind === "displacement") && signal.stopAnchor !== undefined) {
      stop = signal.side === "buy" ? signal.stopAnchor - stopBufferPoints : signal.stopAnchor + stopBufferPoints;
    } else {
      // breakout: stop back on the wrong side of the level
      stop = signal.side === "buy" ? L - stopBufferPoints : L + stopBufferPoints;
    }
    const stopDistance = Math.abs(entry - stop);
    if (stopDistance <= 0.5 || stopDistance > targetPoints * 6) { regimeCounts.no_trade++; continue; }

    // Target: fixed points, or adaptive — aim just in front of the NEXT S/R
    // level in the trade direction (that's where price naturally stalls).
    let effectiveTargetPoints = targetPoints;
    if (adaptiveTarget) {
      let nextLevelDist: number | null = null;
      for (const other of levels) {
        const d = signal.side === "buy" ? other.price - entry : entry - other.price;
        if (d > zonePoints && (nextLevelDist === null || d < nextLevelDist)) nextLevelDist = d;
      }
      if (nextLevelDist !== null) {
        // stop just short of the next level; clamp to sane bounds
        const room = nextLevelDist - zonePoints;
        effectiveTargetPoints = Math.min(Math.max(room, targetPoints), targetPoints * 4);
      }
    }
    const target = signal.side === "buy" ? entry + effectiveTargetPoints : entry - effectiveTargetPoints;

    let effectiveRiskPct = riskPerTradePct;
    if (config.reduceSizeAfterLoss && lastTradeWasLoss) {
      effectiveRiskPct = config.reducedRiskPerTradePct;
      diagnostics.reducedSizeAfterLossCount++;
    }
    effectiveRiskPct = Math.max(0.1, effectiveRiskPct * auctionRiskMultiplier);
    const riskDollarsPerTrade = balance * (effectiveRiskPct / 100);
    let oz = Math.max(1, +(riskDollarsPerTrade / stopDistance).toFixed(2));
    const maxOz = (balance * leverageMultiplier) / candle.open;
    if (oz > maxOz) oz = Math.max(1, +maxOz.toFixed(2));

    openTrade = {
      entryTime: ts,
      side: signal.side,
      entry,
      stop,
      target,
      entryReason: `sr_${signal.kind}_${signal.side}_L${L}_t${signal.level.touches}`,
      atrAtEntry: atr,
      lotSize: oz,
      initialRiskDollars: stopDistance * oz,
      beMoved: false,
      tp1Done: false,
      partialPnl: 0,
      levelPrice: L,
      runnerExtreme: 0,
    };
    if (signal.side === "buy") diagnostics.acceptedBuyTrades++;
    else diagnostics.acceptedSellTrades++;
    dailyTradeCounter[dayKey] = (dailyTradeCounter[dayKey] ?? 0) + 1;
    levelCooldown.set(`${L}:${signal.side}`, i + levelCooldownBars);
    regimeCounts.range++;
  }

  if (auctionScoreCount > 0) {
    diagnostics.auctionAverageScore = +(auctionScoreTotal / auctionScoreCount).toFixed(1);
  }

  // ---- stats (same shape as the other engines) ----
  const equityCurve: EquityPoint[] = [];
  let runBal = config.startingBalance;
  let eqPeak = config.startingBalance;
  let maxDD = 0;
  let maxDDPct = 0;
  equityCurve.push({ time: candles[0]?.timestamp?.substring(0, 10) ?? "", balance: runBal, drawdown: 0, drawdownPct: 0, tradeIndex: 0 });
  for (let t = 0; t < trades.length; t++) {
    runBal = trades[t].balance;
    if (runBal > eqPeak) eqPeak = runBal;
    const dd = eqPeak - runBal;
    const ddPct = eqPeak > 0 ? (dd / eqPeak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
    if (ddPct > maxDDPct) maxDDPct = ddPct;
    equityCurve.push({
      time: trades[t].exitTime.substring(0, 10),
      balance: +runBal.toFixed(2),
      drawdown: +dd.toFixed(2),
      drawdownPct: +ddPct.toFixed(2),
      tradeIndex: t + 1,
    });
  }

  const wins = trades.filter(t => t.pnl > 0);
  const losses = trades.filter(t => t.pnl <= 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const profitFactor = grossLoss > 0 ? +(grossWin / grossLoss).toFixed(2) : grossWin > 0 ? 999 : 0;
  const netPnl = trades.reduce((s, t) => s + t.pnl, 0);
  const avgR = trades.length > 0 ? +(trades.reduce((s, t) => s + t.resultR, 0) / trades.length).toFixed(2) : 0;

  let maxConsecW = 0, maxConsecL = 0, cw = 0, cl = 0;
  for (const t of trades) {
    if (t.pnl > 0) { cw++; cl = 0; maxConsecW = Math.max(maxConsecW, cw); }
    else { cl++; cw = 0; maxConsecL = Math.max(maxConsecL, cl); }
  }

  const monthMap = new Map<string, { pnl: number; trades: number }>();
  for (const t of trades) {
    const month = t.exitTime.substring(0, 7);
    const ex = monthMap.get(month) ?? { pnl: 0, trades: 0 };
    monthMap.set(month, { pnl: ex.pnl + t.pnl, trades: ex.trades + 1 });
  }
  const monthlyReturns = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, d]) => ({
      month,
      return: +((d.pnl / config.startingBalance) * 100).toFixed(2),
      trades: d.trades,
    }));

  const stats: BacktestStats = {
    totalTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length > 0 ? +(wins.length / trades.length * 100).toFixed(1) : 0,
    netPnl: +netPnl.toFixed(2),
    returnPct: +((netPnl / config.startingBalance) * 100).toFixed(2),
    profitFactor,
    maxDrawdown: +maxDD.toFixed(2),
    maxDrawdownPct: +maxDDPct.toFixed(2),
    avgR,
    rangeTrades: trades.length,
    trendTrades: 0,
    noTradeBarCount: regimeCounts.no_trade,
    rangeWins: wins.length,
    rangeLosses: losses.length,
    trendWins: 0,
    trendLosses: 0,
    rangePnl: +netPnl.toFixed(2),
    trendPnl: 0,
    rangeWinRate: trades.length > 0 ? +(wins.length / trades.length * 100).toFixed(1) : 0,
    trendWinRate: 0,
    finalBalance: +balance.toFixed(2),
    avgHoldingBars: trades.length > 0
      ? Math.round(trades.reduce((sum, t) => {
          const entry = new Date(t.entryTime).getTime();
          const exit = new Date(t.exitTime).getTime();
          return sum + (exit - entry) / (60 * 60 * 1000);
        }, 0) / trades.length)
      : 0,
    consecutiveWins: maxConsecW,
    consecutiveLosses: maxConsecL,
  };

  const hourlyMap = new Map<number, { trades: number; wins: number; losses: number; pnl: number; totalR: number; rangeTrades: number; trendTrades: number }>();
  for (let h = 0; h < 24; h++) hourlyMap.set(h, { trades: 0, wins: 0, losses: 0, pnl: 0, totalR: 0, rangeTrades: 0, trendTrades: 0 });
  for (const t of trades) {
    const entryHour = new Date(t.entryTime).getUTCHours();
    const bucket = hourlyMap.get(entryHour)!;
    bucket.trades++;
    if (t.pnl > 0) bucket.wins++; else bucket.losses++;
    bucket.pnl += t.pnl;
    bucket.totalR += t.resultR;
    bucket.rangeTrades++;
  }
  const hourlyPerformance: HourlyPerformance[] = Array.from(hourlyMap.entries())
    .filter(([_, d]) => d.trades > 0)
    .map(([hour, d]) => ({
      hour,
      trades: d.trades,
      wins: d.wins,
      losses: d.losses,
      winRate: +(d.wins / d.trades * 100).toFixed(1),
      pnl: +d.pnl.toFixed(2),
      avgR: +(d.totalR / d.trades).toFixed(2),
      rangeTrades: d.rangeTrades,
      trendTrades: 0,
    }))
    .sort((a, b) => a.hour - b.hour);

  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const dowMap = new Map<number, { trades: number; wins: number; losses: number; pnl: number; totalR: number }>();
  for (let d = 0; d < 7; d++) dowMap.set(d, { trades: 0, wins: 0, losses: 0, pnl: 0, totalR: 0 });
  for (const t of trades) {
    const dow = new Date(t.entryTime).getUTCDay();
    const bucket = dowMap.get(dow)!;
    bucket.trades++;
    if (t.pnl > 0) bucket.wins++; else bucket.losses++;
    bucket.pnl += t.pnl;
    bucket.totalR += t.resultR;
  }
  const dayOfWeekPerformance: DayOfWeekPerformance[] = Array.from(dowMap.entries())
    .filter(([_, d]) => d.trades > 0)
    .map(([day, d]) => ({
      day,
      dayName: dayNames[day],
      trades: d.trades,
      wins: d.wins,
      losses: d.losses,
      winRate: +(d.wins / d.trades * 100).toFixed(1),
      pnl: +d.pnl.toFixed(2),
      avgR: +(d.totalR / d.trades).toFixed(2),
    }))
    .sort((a, b) => a.day - b.day);

  return {
    id: randomUUID(),
    config,
    trades,
    stats,
    equityCurve,
    regimeCounts,
    monthlyReturns,
    hourlyPerformance,
    dayOfWeekPerformance,
    diagnostics,
    dataSource: "real",
    createdAt: new Date().toISOString(),
  };
}
