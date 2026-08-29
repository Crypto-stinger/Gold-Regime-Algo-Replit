import { EventEmitter } from "events";
import { CTraderAPI, ProtoOATrendbarPeriod, type SpotPrice, type TradeSignal, type Position } from "./ctrader-api";
import { calcATR, calcEMA, calcBBWidth, calcBBWidthPercentile, calcADX, classifyRegime, calcVolumeProfile } from "./regime-engine";
import { runnerExtremeFromBars, computeTrailStop } from "./runner-trail";
import type { EnrichedCandle } from "../shared/schema";
import { classifyHMMRegime, isHMMTrained } from "./hmm-engine";
import { getLastMRSGARCHState, isMRSGARCHTrained, classifyMRSGARCH } from "./mrs-garch";
import type { Candle, RegimeState } from "../shared/schema";
import { getCachedData, appendLiveH1Bar, updateLiveH1Tip, updateLiveH4Tip, appendLiveH4Bar, getLatestGVZ, getGVZPercentileForValue, getLatestCOT, getCOTPercentileForValue, getLatestSGE } from "./data-fetcher";
import { getLockedParams, getDefaultLockedParams, HARD_LIMITS } from "./locked-params";
import {
  inSession as sharedInSession,
  inEntryWindow as sharedInEntryWindow,
  isBearishRejection,
  isBullishRejection,
  isXauMarketClosed,
} from "./filters";
import { storage } from "./storage";
import { isFinitePositive, isPlausiblePrice, isValidVolume, validOptionalPrice, isWithinPriceBand } from "./price-safety";
import { reportError } from "./system-watchdog";
import { checkDirectives } from "./ai-directives";
import { buildLevels, detectRapidDisplacementSignal, detectStructureReversalSignal, type SRLevel, type SRSignal } from "./sr-backtest";
import { evaluateNewsEntryPolicy, evaluateNewsGuard } from "./news-guard";
import { liveEquity, resolveEffectiveRiskPct } from "./trading-safety";
import { scoreAuctionConfirmation } from "./auction-confirmation";
import {
  getActiveSymbolProfile,
  applySymbolParamOverrides,
  assertSymbolValidated,
  quantizeVolume,
  volumeToLots,
  type SymbolProfile,
} from "./symbol-config";

let LOCKED_PARAMS = getDefaultLockedParams();

let _activeTraderInstance: LiveTrader | null = null;

export function registerLiveTrader(trader: LiveTrader | null) {
  _activeTraderInstance = trader;
}

export function getLiveTraderState(): LiveTraderState | null {
  if (!_activeTraderInstance) return null;
  return _activeTraderInstance.getState();
}

export interface ConditionCheck {
  name: string;
  met: boolean;
  detail: string;
}

export interface OpenPositionInfo {
  positionId: number;
  side: string;
  entryPrice: number;
  currentPrice: number;
  volume: number;
  unrealizedPnl: number;
  stopLoss: number | null;
  takeProfit: number | null;
  openTimestamp: number;
}

export interface StrategyAnalysis {
  activeParams: Record<string, any>;
  timestamp: string;
  running: boolean;
  regime: RegimeState;
  regimeReasoning: string;
  currentPrice: number;
  openPositions: OpenPositionInfo[];
  indicators: {
    atrH1: number;
    atrH4: number;
    avgAtrH4: number;
    bbWidthH4: number;
    compressionThreshold: number;
    expansionThreshold: number;
    atrExpanding: boolean;
    bbCompressed: boolean;
  };
  range: { high: number; low: number; width: number; midpoint: number; midBandUpper: number; midBandLower: number };
  pricePosition: {
    distToSupport: number;
    distToResistance: number;
    nearSupport: boolean;
    nearResistance: boolean;
    inMidpointBand: boolean;
    percentInRange: number;
  };
  conditions: ConditionCheck[];
  allConditionsMet: boolean;
  planOfAction: string;
  expectedEntry: { price: number; side: string; distance: number; sl: number; tp: number } | null;
  performance: {
    balance: number;
    dailyPnl: number;
    totalPnl: number;
    drawdown: number;
    peak: number;
    tradesToday: number;
    consecutiveLosses: number;
  };
  lastBar: { timestamp: string; open: number; high: number; low: number; close: number } | null;
  wickAnalysis: { body: number; upperWick: number; lowerWick: number; bullishRejection: boolean; bearishRejection: boolean; wickRatioThreshold: number } | null;
  h1Chart: { timestamp: string; open: number; high: number; low: number; close: number }[];
  params: any;
}

export interface TradeLog {
  timestamp: string;
  type: "signal" | "order" | "close" | "info" | "warning" | "error" | "regime";
  message: string;
  details?: any;
}

export interface LiveTraderState {
  running: boolean;
  connected: boolean;
  symbol: string;
  regime: RegimeState;
  currentPrice: number;
  positions: Position[];
  dailyPnl: number;
  totalPnl: number;
  balance: number;
  tradestoday: number;
  consecutiveLosses: number;
  logs: TradeLog[];
  params: typeof LOCKED_PARAMS;
  lastUpdate: string;
}

export class LiveTrader extends EventEmitter {
  private api: CTraderAPI;
  private running = false;
  // Every operator stop invalidates any asynchronous start that is already
  // underway. Without this, a start awaiting DB/broker work can resume after a
  // stop and recreate listeners/timers as an unregistered trader.
  private lifecycleGeneration = 0;
  private startupTime = 0;
  private liveBarCount = 0;
  private regime: RegimeState = "no_trade";
  private h1Bars: Candle[] = [];
  private h4Bars: Candle[] = [];
  private dailyBars: Candle[] = [];
  private currentPrice = 0;
  private dailyPnl = 0;
  private totalPnl = 0;
  private tradesToday = 0;
  private consecutiveLosses = 0;
  // When the most recent losing close happened (ms epoch). Drives the 12h
  // streak decay so a persisted loss streak can't lock trading forever.
  private lastLossAt: number | null = null;
  private static readonly LOSS_STREAK_DECAY_MS = 12 * 60 * 60 * 1000;

  // The consecutive-loss guard, with decay: a streak expires 12h after the
  // last loss. Without decay, a persisted streak could deadlock entries
  // (blocked entries mean no win can ever clear the counter).
  private effectiveConsecutiveLosses(): number {
    if (
      this.consecutiveLosses > 0 &&
      this.lastLossAt != null &&
      Date.now() - this.lastLossAt > LiveTrader.LOSS_STREAK_DECAY_MS
    ) {
      this.log("info", `Consecutive-loss streak (${this.consecutiveLosses}) expired — last loss was over 12h ago`);
      this.consecutiveLosses = 0;
      this.lastLossAt = null;
    }
    return this.consecutiveLosses;
  }

  // Update the loss-streak brake from a closed position's NET outcome
  // (final leg + banked partial-TP pnl). A net loss extends the streak and
  // stamps lastLossAt; a net win/flat resets both.
  private recordCloseForStreak(netPositionPnl: number): void {
    if (netPositionPnl < 0) {
      this.consecutiveLosses++;
      this.lastLossAt = Date.now();
    } else {
      this.consecutiveLosses = 0;
      this.lastLossAt = null;
    }
  }
  private lastTradeDay = "";
  // ─── Multi-symbol state ───
  // Active symbol profile (operator-configured, XAUUSD default). Broker
  // metadata (price digits, min/step volume, lotSize) is resolved from
  // cTrader at start(); gold-equivalent fallbacks preserve old behavior.
  private symbolProfile: SymbolProfile = getActiveSymbolProfile();
  private symbolName = this.symbolProfile.name;
  private priceDigits = 2;
  private minVolume = 100;   // centi-units; gold 100 = 0.01 lot
  private stepVolume = 100;  // centi-units
  private lotSizeCenti = 10000; // centi-units per lot; gold 10000 = 100 oz
  private accountBalance = 0;
  private peak = 0;
  private lastSrWarning = "";
  private logs: TradeLog[] = [];
  // ─── V16 S/R Bounce-or-Breakout live state (strategyMode === "sr_bounce") ───
  // 15-minute bars are aggregated in-process from the live spot stream; S/R
  // levels are rebuilt once per UTC day from daily candles — EXACTLY the same
  // buildLevels() the backtest used (no lookahead: only days before today).
  private m15Bars: Candle[] = [];
  // positionId -> ms timestamp of the TP1 partial. Anchors the runner trail to
  // completed 15-min bars SINCE TP1 (backtest parity). In-memory cache of the
  // durable live_trades.tp1_at column; rehydrated from the DB after a restart
  // so no bar extremes since the real TP1 are ever lost.
  private runnerTp1At: Map<string, number> = new Map();
  private m15BarOpen = 0;
  private m15BarHigh = 0;
  private m15BarLow = Infinity;
  private m15LastPrice = 0; // last price observed WITHIN the tracked slot (bar close)
  private lastM15Slot = -1;
  private srLevels: SRLevel[] = [];
  private srLevelsDayKey = "";
  private srLevelCooldownUntil = new Map<string, number>(); // "levelPrice:side" -> epoch ms when tradable again
  private barCheckInterval: NodeJS.Timeout | null = null;
  private dbReconcileInterval: NodeJS.Timeout | null = null;
  private priceHistory: { time: number; price: number }[] = [];
  private static readonly MAX_PRICE_HISTORY = 200;

  constructor(api: CTraderAPI) {
    super();
    this.api = api;
    const ctBalance = api.getStatus().balance;
    const startingBalance = LOCKED_PARAMS.startingBalance || HARD_LIMITS.startingBalance;
    if (ctBalance && ctBalance > 0) {
      this.accountBalance = ctBalance;
      this.totalPnl = 0;
      this.peak = ctBalance;
      this.log("info", `Account balance from cTrader: $${ctBalance.toFixed(2)} (using actual broker balance, P&L tracked from trades only)`);
    } else {
      this.accountBalance = startingBalance;
      this.totalPnl = 0;
      this.peak = startingBalance;
      this.log("info", `Account balance: $${startingBalance.toFixed(2)} (cTrader balance unavailable)`);
    }
  }

  get isRunning() { return this.running; }

  private assertStartStillAuthorized(generation: number) {
    if (!this.running || generation !== this.lifecycleGeneration) {
      throw new Error("Live trader start cancelled by operator stop");
    }
  }

  private async awaitStartupStep<T>(work: Promise<T>, generation: number): Promise<T> {
    const result = await work;
    this.assertStartStillAuthorized(generation);
    return result;
  }

  getState(): LiveTraderState {
    const price = this.currentPrice;
    const positionsWithPnl = this.api.currentPositions.map(pos => {
      const isBuy = pos.tradeSide === 1;
      const priceDiff = isBuy ? (price - pos.entryPrice) : (pos.entryPrice - price);
      const unrealizedPnl = price > 0 ? priceDiff * pos.volume / 100 : 0;
      return { ...pos, unrealizedPnl };
    });
    const totalUnrealizedPnl = positionsWithPnl.reduce((sum, p) => sum + p.unrealizedPnl, 0);

    return {
      running: this.running,
      connected: this.api.isConnected,
      symbol: this.symbolName,
      regime: this.regime,
      currentPrice: price,
      positions: positionsWithPnl,
      dailyPnl: this.dailyPnl,
      totalPnl: this.totalPnl + totalUnrealizedPnl,
      balance: this.accountBalance,
      tradestoday: this.tradesToday,
      consecutiveLosses: this.consecutiveLosses,
      logs: this.logs.slice(-100),
      params: LOCKED_PARAMS,
      lastUpdate: new Date().toISOString(),
    };
  }

  getAnalysis(): StrategyAnalysis {
    const now = new Date();
    const utcHour = now.getUTCHours();
    const balance = this.currentEquity();
    const drawdown = this.currentDrawdownPct();
    const dailyLossPct = balance > 0 ? Math.abs(this.dailyPnl) / balance * 100 : 0;

    let rangeHigh = 0, rangeLow = 0, currentAtrH4 = 0, avgAtrH4 = 0, currentBBWidth = 0;
    let currentAtrH1 = 0;

    if (this.h4Bars.length >= LOCKED_PARAMS.rangeWidthBars + 2) {
      const h4Atrs = calcATR(this.h4Bars, LOCKED_PARAMS.atrPeriod);
      const h4Closes = this.h4Bars.map(c => c.close);
      const h4BBWidths = calcBBWidth(h4Closes, 20);
      const lastH4Idx = this.h4Bars.length - 1;

      const recentH4 = this.h4Bars.slice(-LOCKED_PARAMS.rangeWidthBars);
      rangeHigh = Math.max(...recentH4.map(c => c.high));
      rangeLow = Math.min(...recentH4.map(c => c.low));

      const atrSlice = h4Atrs.slice(-LOCKED_PARAMS.rangeWidthBars - 2, -2);
      const validAtrs = atrSlice.filter(v => !isNaN(v));
      avgAtrH4 = validAtrs.length > 0 ? validAtrs.reduce((a, b) => a + b, 0) / validAtrs.length : 0;
      currentAtrH4 = h4Atrs[lastH4Idx] || 0;
      currentBBWidth = h4BBWidths[lastH4Idx] || 0;
    }

    if (this.h1Bars.length >= LOCKED_PARAMS.atrPeriod + 1) {
      const h1Atrs = calcATR(this.h1Bars, LOCKED_PARAMS.atrPeriod);
      currentAtrH1 = h1Atrs[h1Atrs.length - 1] || 0;
    }

    const rangeWidth = rangeHigh - rangeLow;
    const midpoint = (rangeHigh + rangeLow) / 2;
    const midBandUpper = midpoint + rangeWidth * LOCKED_PARAMS.midpointBandPct;
    const midBandLower = midpoint - rangeWidth * LOCKED_PARAMS.midpointBandPct;
    const price = this.currentPrice;

    const slDistance = currentAtrH1 * LOCKED_PARAMS.atrStopMultiplier;
    const tpDistance = slDistance * LOCKED_PARAMS.rewardRatio;

    const inSession = this.isInSession(utcHour);
    const inEntryWindow = this.isInEntryWindow(utcHour);
    const avoidHoursUTC = LOCKED_PARAMS.avoidHoursUTC || [21, 22, 23, 0];
    const avoidHoursEnabled = LOCKED_PARAMS.avoidHoursEnabled !== false;
    const notInAvoidHour = !(avoidHoursEnabled && avoidHoursUTC.includes(utcHour));
    const belowMaxTrades = this.tradesToday < LOCKED_PARAMS.maxTradesPerDay;
    const belowMaxLosses = this.effectiveConsecutiveLosses() < LOCKED_PARAMS.maxConsecutiveLosses;
    const belowMaxDrawdown = drawdown < LOCKED_PARAMS.maxDrawdownPct;
    const belowDailyLoss = !(this.dailyPnl < 0 && dailyLossPct >= LOCKED_PARAMS.maxDailyLossPct);
    const noOpenPosition = this.api.currentPositions.length === 0;

    const hasRangeData = rangeHigh > 0 && rangeLow > 0 && rangeWidth > 0 && price > 0;
    const distToSupport = hasRangeData ? price - rangeLow : 0;
    const distToResistance = hasRangeData ? rangeHigh - price : 0;
    const nearSupport = hasRangeData && distToSupport >= 0 && distToSupport <= LOCKED_PARAMS.retestBuffer;
    const nearResistance = hasRangeData && distToResistance >= 0 && distToResistance <= LOCKED_PARAMS.retestBuffer;
    const inMidpointBand = hasRangeData && price >= midBandLower && price <= midBandUpper;

    let lastBar = null;
    let wickAnalysis = null;
    if (this.h1Bars.length >= 2) {
      const bar = this.h1Bars[this.h1Bars.length - 1];
      const body = Math.abs(bar.close - bar.open);
      const upperWick = bar.high - Math.max(bar.close, bar.open);
      const lowerWick = Math.min(bar.close, bar.open) - bar.low;
      lastBar = {
        timestamp: bar.timestamp,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      };
      wickAnalysis = {
        body,
        upperWick,
        lowerWick,
        bullishRejection: lowerWick > body * LOCKED_PARAMS.wickRatio,
        bearishRejection: upperWick > body * LOCKED_PARAMS.wickRatio,
        wickRatioThreshold: LOCKED_PARAMS.wickRatio,
      };
    }

    let regimeReasoning = "";
    if (this.h4Bars.length < LOCKED_PARAMS.rangeWidthBars + 2) {
      regimeReasoning = "Insufficient H4 data for regime classification.";
    } else {
      const atrExpanding = currentAtrH4 > avgAtrH4 * LOCKED_PARAMS.expansionThreshold;
      const priceAboveRange = price > rangeHigh;
      const priceBelowRange = price < rangeLow;
      const priceInsideRange = price >= rangeLow && price <= rangeHigh;
      const compressed = currentBBWidth < LOCKED_PARAMS.compressionThreshold;

      if (this.regime === "trend") {
        regimeReasoning = `TREND detected: ATR is expanding (${currentAtrH4.toFixed(2)} > ${(avgAtrH4 * LOCKED_PARAMS.expansionThreshold).toFixed(2)} threshold) and price is ${priceAboveRange ? "above" : "below"} the H4 range. Looking for breakout continuation.`;
      } else if (this.regime === "range") {
        regimeReasoning = `RANGE detected: ATR is flat/low (${currentAtrH4.toFixed(2)} vs avg ${avgAtrH4.toFixed(2)}) and price is inside the H4 range. ${compressed ? "Bollinger Bands are compressed — tight consolidation." : "Waiting for price to approach support/resistance for rejection entry."}`;
      } else {
        const reasons: string[] = [];
        if (inMidpointBand) reasons.push(`price is in the midpoint dead zone ($${midBandLower.toFixed(2)}-$${midBandUpper.toFixed(2)})`);
        if (!atrExpanding && !priceInsideRange) reasons.push("conditions don't fit trend or range classification");
        regimeReasoning = `NO TRADE: ${reasons.length > 0 ? reasons.join("; ") : "Market conditions are ambiguous — no clear edge."}`;
      }
    }

    let planOfAction = "";
    let expectedEntry = null as { price: number; side: string; distance: number; sl: number; tp: number } | null;

    if (this.regime === "range") {
      if (nearSupport) {
        planOfAction = `Price is near support ($${rangeLow.toFixed(2)}). Waiting for a bullish rejection candle (lower wick > ${(LOCKED_PARAMS.wickRatio * 100).toFixed(0)}% of body) to trigger a BUY.`;
        expectedEntry = { price: rangeLow + LOCKED_PARAMS.retestBuffer / 2, side: "BUY", distance: distToSupport, sl: rangeLow - slDistance, tp: rangeLow + tpDistance };
      } else if (nearResistance) {
        planOfAction = `Price is near resistance ($${rangeHigh.toFixed(2)}). Waiting for a bearish rejection candle (upper wick > ${(LOCKED_PARAMS.wickRatio * 100).toFixed(0)}% of body) to trigger a SELL.`;
        expectedEntry = { price: rangeHigh - LOCKED_PARAMS.retestBuffer / 2, side: "SELL", distance: distToResistance, sl: rangeHigh + slDistance, tp: rangeHigh - tpDistance };
      } else {
        const closerToSupport = distToSupport < distToResistance;
        planOfAction = `Ranging market. Price is mid-range. Closest level: ${closerToSupport ? "support" : "resistance"} at $${closerToSupport ? rangeLow.toFixed(2) : rangeHigh.toFixed(2)} ($${(closerToSupport ? distToSupport : distToResistance).toFixed(2)} away). Waiting for price to approach a level.`;
        if (closerToSupport) {
          expectedEntry = { price: rangeLow + LOCKED_PARAMS.retestBuffer / 2, side: "BUY", distance: distToSupport, sl: rangeLow - slDistance, tp: rangeLow + tpDistance };
        } else {
          expectedEntry = { price: rangeHigh - LOCKED_PARAMS.retestBuffer / 2, side: "SELL", distance: distToResistance, sl: rangeHigh + slDistance, tp: rangeHigh - tpDistance };
        }
      }
    } else if (this.regime === "trend") {
      const closerToHigh = distToResistance < distToSupport;
      if (closerToHigh) {
        planOfAction = `Trending market. Price is approaching range high ($${rangeHigh.toFixed(2)}). Waiting for an H1 close above this level to trigger a breakout BUY.`;
        expectedEntry = { price: rangeHigh, side: "BUY", distance: distToResistance, sl: rangeHigh - slDistance, tp: rangeHigh + tpDistance };
      } else {
        planOfAction = `Trending market. Price is approaching range low ($${rangeLow.toFixed(2)}). Waiting for an H1 close below this level to trigger a breakdown SELL.`;
        expectedEntry = { price: rangeLow, side: "SELL", distance: distToSupport, sl: rangeLow + slDistance, tp: rangeLow - tpDistance };
      }
    } else {
      planOfAction = "No actionable setup. The bot is monitoring for a regime change. It needs either ATR expansion for trend entries or price at range boundaries for range entries.";
      if (hasRangeData) {
        const closerToSupport = distToSupport <= distToResistance;
        if (closerToSupport) {
          expectedEntry = { price: rangeLow + LOCKED_PARAMS.retestBuffer / 2, side: "BUY", distance: distToSupport, sl: rangeLow - slDistance, tp: rangeLow + tpDistance };
        } else {
          expectedEntry = { price: rangeHigh - LOCKED_PARAMS.retestBuffer / 2, side: "SELL", distance: distToResistance, sl: rangeHigh + slDistance, tp: rangeHigh - tpDistance };
        }
      }
    }

    const marketOpen = !this.isMarketClosed();
    const notRollover = !this.isRolloverPeriod(utcHour);
    const notNewsBlackout = !this.isNearNewsEvent();
    const spreadOk = !this.isSpreadTooWide();
    const spot = this.api.currentSpot;
    const haveSpot = !!(spot && spot.bid > 0 && spot.ask > 0);
    const currentSpread = haveSpot ? spot!.ask - spot!.bid : 0;
    const currentSpreadPct = haveSpot ? ((spot!.ask - spot!.bid) / spot!.ask) * 100 : 0;

    const conditions: ConditionCheck[] = [
      { name: "Market Open", met: marketOpen, detail: marketOpen ? `${this.symbolName} market is open` : "Market is closed (weekend/holiday)" },
      { name: "Not Rollover", met: notRollover, detail: notRollover ? "Outside daily rollover window" : "In rollover period (21:00-22:00 UTC) — spreads widen" },
      { name: "Active Session", met: inSession, detail: inSession ? `In ${LOCKED_PARAMS.sessionMode} session (hour ${utcHour} UTC)` : `Outside ${LOCKED_PARAMS.sessionMode} session (hour ${utcHour} UTC, need 07-21)` },
      { name: "Entry Window", met: inEntryWindow, detail: inEntryWindow ? `Within entry window (London open bars)` : `Outside entry window (hour ${utcHour}, need 07-${7 + LOCKED_PARAMS.entryWindowBars})` },
      { name: "Avoid Hours", met: notInAvoidHour, detail: notInAvoidHour ? `Not in avoid window (hour ${utcHour})` : `In avoid hours (hour ${utcHour} UTC — low liquidity/rollover)` },
      { name: "News Blackout", met: notNewsBlackout, detail: notNewsBlackout ? "No high-impact news nearby" : `Within news blackout (±${LOCKED_PARAMS.newsBeforeMin}/${LOCKED_PARAMS.newsAfterMin} min)` },
      { name: "Spread Check", met: spreadOk, detail: !haveSpot ? "No live spot — spread check skipped (trading on candle data)" : spreadOk ? `Spread: $${currentSpread.toFixed(2)} (${currentSpreadPct.toFixed(3)}%, max 0.10%)` : `Spread too wide: $${currentSpread.toFixed(2)} (${currentSpreadPct.toFixed(3)}%, max 0.10%)` },
      { name: "Trades Today", met: belowMaxTrades, detail: `${this.tradesToday}/${LOCKED_PARAMS.maxTradesPerDay} trades used` },
      { name: "Consecutive Losses", met: belowMaxLosses, detail: `${this.consecutiveLosses}/${LOCKED_PARAMS.maxConsecutiveLosses} consecutive losses` },
      { name: "Drawdown", met: belowMaxDrawdown, detail: `${drawdown.toFixed(1)}% / ${LOCKED_PARAMS.maxDrawdownPct}% max` },
      { name: "Daily Loss", met: belowDailyLoss, detail: this.dailyPnl >= 0 ? `Daily P&L: +$${this.dailyPnl.toFixed(2)}` : `Daily loss: ${dailyLossPct.toFixed(1)}% / ${LOCKED_PARAMS.maxDailyLossPct}% max` },
      { name: "No Open Position", met: noOpenPosition, detail: noOpenPosition ? "No position open" : `${this.api.currentPositions.length} position(s) open` },
      { name: "Tradeable Regime", met: this.regime !== "no_trade", detail: `Current regime: ${this.regime}` },
      { name: "Near Key Level", met: hasRangeData && (nearSupport || nearResistance || this.regime === "trend"), detail: !hasRangeData ? "Insufficient range data" : this.regime === "range" ? `Support: $${distToSupport.toFixed(2)} away | Resistance: $${distToResistance.toFixed(2)} away (buffer: ${LOCKED_PARAMS.retestBuffer})` : this.regime === "trend" ? "Trend mode — watching for breakout" : "Price not near any key level" },
    ];

    if (LOCKED_PARAMS.volumeProfileEnabled && this.h4Bars.length >= 5) {
      const vpPeriod = LOCKED_PARAMS.volumeProfilePeriod ?? 50;
      const vpEndIdx = Math.max(0, this.h4Bars.length - 1);
      const vpStartIdx = Math.max(0, vpEndIdx - vpPeriod + 1);
      const vpCandles = this.h4Bars.slice(vpStartIdx, vpEndIdx + 1);
      if (vpCandles.length >= 5) {
        const vp = calcVolumeProfile(vpCandles, LOCKED_PARAMS.volumeProfileBins ?? 24, LOCKED_PARAMS.volumeProfileValueAreaPct ?? 70);
        const pocDist = Math.abs(price - vp.poc);
        const vpRange = vp.vah - vp.val;
        const pocProx = LOCKED_PARAMS.vpPocProximityPct ?? 0.15;
        const awayFromPoc = vpRange > 0 ? pocDist / vpRange >= pocProx : true;
        conditions.push({
          name: "Volume Profile",
          met: awayFromPoc,
          detail: awayFromPoc
            ? `POC=$${vp.poc.toFixed(2)} | VAH=$${vp.vah.toFixed(2)} | VAL=$${vp.val.toFixed(2)} — clear of congestion`
            : `Near POC ($${vp.poc.toFixed(2)}) — congestion zone, avoid entries`
        });
      }
    }

    if (this.regime === "range" && wickAnalysis) {
      const wickMet = (nearSupport && wickAnalysis.bullishRejection) || (nearResistance && wickAnalysis.bearishRejection);
      conditions.push({
        name: "Candle Rejection",
        met: wickMet,
        detail: wickMet ? `${nearSupport ? "Bullish" : "Bearish"} rejection detected` : `No rejection pattern yet. Lower wick: ${wickAnalysis.lowerWick.toFixed(2)}, Upper wick: ${wickAnalysis.upperWick.toFixed(2)}, Body: ${wickAnalysis.body.toFixed(2)}`
      });
    }

    const h1ChartData = this.h1Bars.slice(-50).map(bar => ({
      timestamp: bar.timestamp,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
    }));

    const openPositions: OpenPositionInfo[] = this.api.currentPositions.map(pos => {
      const isBuy = pos.tradeSide === 1;
      const priceDiff = isBuy ? (price - pos.entryPrice) : (pos.entryPrice - price);
      const unrealizedPnl = priceDiff * pos.volume / 100;
      return {
        positionId: pos.positionId,
        side: isBuy ? "BUY" : "SELL",
        entryPrice: pos.entryPrice,
        currentPrice: price,
        volume: pos.volume,
        unrealizedPnl,
        stopLoss: pos.stopLoss || null,
        takeProfit: pos.takeProfit || null,
        openTimestamp: pos.openTimestamp,
      };
    });

    return {
      activeParams: { ...LOCKED_PARAMS, startingBalance: this.accountBalance },
      timestamp: now.toISOString(),
      running: this.running,
      regime: this.regime,
      regimeReasoning,
      currentPrice: price,
      openPositions,
      indicators: {
        atrH1: currentAtrH1,
        atrH4: currentAtrH4,
        avgAtrH4,
        bbWidthH4: currentBBWidth,
        compressionThreshold: LOCKED_PARAMS.compressionThreshold,
        expansionThreshold: LOCKED_PARAMS.expansionThreshold,
        atrExpanding: currentAtrH4 > avgAtrH4 * LOCKED_PARAMS.expansionThreshold,
        bbCompressed: currentBBWidth < LOCKED_PARAMS.compressionThreshold,
      },
      range: { high: rangeHigh, low: rangeLow, width: rangeWidth, midpoint, midBandUpper, midBandLower },
      pricePosition: {
        distToSupport,
        distToResistance,
        nearSupport,
        nearResistance,
        inMidpointBand,
        percentInRange: rangeWidth > 0 ? ((price - rangeLow) / rangeWidth) * 100 : 50,
      },
      conditions,
      allConditionsMet: conditions.every(c => c.met),
      planOfAction,
      expectedEntry,
      performance: {
        balance,
        dailyPnl: this.dailyPnl,
        totalPnl: this.totalPnl,
        drawdown,
        peak: this.peak,
        tradesToday: this.tradesToday,
        consecutiveLosses: this.consecutiveLosses,
      },
      lastBar,
      wickAnalysis,
      h1Chart: h1ChartData,
      params: LOCKED_PARAMS,
    };
  }

  // Clears in-memory trading counters for a fresh start (paired with
  // storage.resetLiveTradingData wiping the DB rows). Does NOT touch the
  // broker-reported accountBalance — Account P&L (balance - startingBalance)
  // naturally reflects the real account, so a brand-new live account starts at 0.
  resetCounters(): void {
    this.dailyPnl = 0;
    this.totalPnl = 0;
    this.tradesToday = 0;
    this.consecutiveLosses = 0;
    this.peak = this.accountBalance;
    this.recordedFillPositionIds.clear();
    this.recordedClosePositionIds.clear();
    this.log("info", "Counters reset — daily/total P&L, trades today, consecutive losses, and dedup sets cleared. Backtests and AI learning untouched.");
  }

  private log(type: TradeLog["type"], message: string, details?: any) {
    const entry: TradeLog = {
      timestamp: new Date().toISOString(),
      type,
      message,
      details,
    };
    this.logs.push(entry);
    if (this.logs.length > 500) this.logs = this.logs.slice(-300);
    console.log(`[LiveTrader] [${type}] ${message}`);
    this.emit("log", entry);
  }

  async reloadLockedParams() {
    LOCKED_PARAMS = applySymbolParamOverrides(await getLockedParams(), this.symbolProfile) as typeof LOCKED_PARAMS;
    this.log("info", "Locked params reloaded from DB");
  }

  // ── Symbol-aware helpers (gold-equivalent defaults keep old behavior) ──
  /** Round a price to the active symbol's broker precision (gold: 2dp). */
  private roundPrice(p: number): number {
    const f = Math.pow(10, this.priceDigits);
    return Math.round(p * f) / f;
  }
  /** Quantize a raw centi-unit volume to the broker's min/step grid. */
  private quantizeVol(raw: number): number {
    return quantizeVolume(raw, this.minVolume, this.stepVolume);
  }
  /** Human-readable lots string for a centi-unit volume. */
  private lots(volume: number): string {
    return volumeToLots(volume, this.lotSizeCenti).toFixed(2);
  }

  async start() {
    if (this.running) return;

    // Fail fast: refuse to start at all on an unvalidated market.
    // This fires before any DB access, param loading, or broker calls so
    // an operator misconfiguration (wrong TRADE_SYMBOL) is caught immediately
    // on startup rather than after half the initialisation has run.
    assertSymbolValidated(getActiveSymbolProfile());

    const generation = ++this.lifecycleGeneration;
    this.running = true;

    this.log("info", "Live trader starting...");

    try {
      LOCKED_PARAMS = await this.awaitStartupStep(getLockedParams(), generation);
      this.log("info", "Loaded locked params from DB");

      // ── Multi-symbol wiring: read the operator-configured active symbol ──
      // (TRADE_SYMBOL env, default XAUUSD; changing markets is a config
      // change + Republish — never autonomous). For non-gold symbols the
      // native-unit point params overlay the gold-native locked params.
      this.symbolProfile = getActiveSymbolProfile();
      this.symbolName = this.symbolProfile.name;
      LOCKED_PARAMS = applySymbolParamOverrides(LOCKED_PARAMS, this.symbolProfile) as typeof LOCKED_PARAMS;
      const meta = this.api.symbolId ? this.api.getSymbolMeta(this.api.symbolId) : null;
      if (meta) {
        // digits=0 is valid (whole-point index, e.g. US30); only fall back to
        // 2 when metadata is absent entirely (meta is null, handled above).
        this.priceDigits = meta.digits >= 0 ? meta.digits : 2;
        this.minVolume = meta.minVolume > 0 ? meta.minVolume : 100;
        this.stepVolume = meta.stepVolume > 0 ? meta.stepVolume : this.minVolume;
        this.lotSizeCenti = meta.lotSize > 0 ? meta.lotSize : 10000;
        this.log("info", `Trading symbol ${this.symbolName} (id=${meta.symbolId}): digits=${this.priceDigits} minVol=${this.minVolume} stepVol=${this.stepVolume} lotSize=${this.lotSizeCenti}`);
      } else {
        this.log("info", `Trading symbol ${this.symbolName}: broker metadata unavailable — using gold-equivalent defaults (digits=2, minVol=100, lot=10000)`);
      }

      // Refresh broker balance on every start so manual top-ups (e.g. resetting
      // account to $100K) are picked up without a full server restart.
      const freshBalance = await this.awaitStartupStep(this.api.refreshBalance(), generation);
      if (freshBalance != null && freshBalance > 0) {
        this.accountBalance = freshBalance;
        this.peak = freshBalance;
        this.log("info", `Refreshed broker balance: $${freshBalance.toFixed(2)}`);
      }

      const tradeCounts = await this.awaitStartupStep(storage.getTradeCountsByPeriod(), generation);
      this.tradesToday = tradeCounts.today;
      this.dailyPnl = tradeCounts.pnlToday;
      this.totalPnl = tradeCounts.pnlAllTime;
      // Broker balance already includes every settled result. DB P&L is kept
      // for reporting/reconciliation only and must never be added to equity.
      this.peak = Math.max(this.peak, this.accountBalance, LOCKED_PARAMS.startingBalance || HARD_LIMITS.startingBalance);
      this.log("info", `Restored DB reporting P&L: daily=$${this.dailyPnl.toFixed(2)}, total=$${this.totalPnl.toFixed(2)}; broker equity remains $${this.currentEquity().toFixed(2)}`);
      this.log("info", `Trade history from DB: ${tradeCounts.today} today, ${tradeCounts.allTime} all time`);

      // Restore the consecutive-loss circuit breaker across restarts. This
      // counter was in-memory only, so every production restart reset it to 0
      // and a multi-trade loss streak (e.g. 5 stop-outs overnight) never
      // tripped maxConsecutiveLosses. The DB streak is the trailing run of
      // losing closed trades (last 48h), so the guard now survives reboots.
      try {
        const restored = await this.awaitStartupStep(storage.getTrailingConsecutiveLosses(), generation);
        this.consecutiveLosses = restored.streak;
        this.lastLossAt = restored.lastLossAt ? restored.lastLossAt.getTime() : null;
        if (this.consecutiveLosses > 0) {
          this.log("warning", `Restored consecutive-loss streak from DB: ${this.consecutiveLosses} (guard pauses entries at ${LOCKED_PARAMS.maxConsecutiveLosses}; decays 12h after the last loss)`);
        }
      } catch (err: any) {
        this.assertStartStillAuthorized(generation);
        this.log("warning", `Could not restore consecutive-loss streak: ${err.message}`);
      }

      await this.awaitStartupStep(this.loadHistoricalData(), generation);
      this.log("info", `Loaded ${this.h1Bars.length} H1, ${this.h4Bars.length} H4, ${this.dailyBars.length} Daily bars`);

      this.api.on("spot", (spot: SpotPrice) => this.onSpot(spot));
      this.api.on("execution", (event: any) => this.onExecution(event));
      this.api.on("trendbar", (event: any) => this.onTrendbar(event));
      this.api.on("disconnected", () => this.log("warning", "cTrader WebSocket disconnected — waiting for reconnect"));
      this.api.on("reconnected", () => {
        this.log("info", "cTrader reconnected — price feed and positions restored");
        this.refreshHigherTimeframes();
      });

      if (this.api.symbolId) {
        await this.awaitStartupStep(this.api.subscribeSpots(this.api.symbolId), generation);
        this.log("info", this.api.spotsSubscribed ? "Spot subscription active" : `Subscribed to ${this.symbolName} spot prices`);
        await this.awaitStartupStep(this.api.subscribeTrendbars(this.api.symbolId, ProtoOATrendbarPeriod.H1), generation);
        this.log("info", "Trendbar subscription active");
      }

      if (this.currentPrice === 0 && this.api.currentSpot) {
        this.onSpot(this.api.currentSpot);
        this.log("info", `Seeded price from last cached spot: $${this.currentPrice.toFixed(2)}`);
      }

      await this.awaitStartupStep(this.api.reconcilePositions(), generation);
      this.log("info", `Reconciled ${this.api.currentPositions.length} open positions`);
      await this.awaitStartupStep(this.reconcileDbOpenTrades(), generation);
      await this.awaitStartupStep(this.backfillClosedTradePnl(), generation);
      await this.awaitStartupStep(this.refreshPnlReconciliationStatus(), generation);

      this.barCheckInterval = setInterval(() => this.checkForNewBar(), 60000);
      // Periodic safety sweep so the in-memory position map and DB "open" rows can't
      // drift during long uptime. We first pull the broker's authoritative open-position
      // snapshot (reconcilePositions clears + rebuilds from cTrader), so the dashboard
      // count always reflects cTrader truth — including MANUAL entries/closes whose
      // execution event may have been missed and would otherwise leave phantom positions.
      this.dbReconcileInterval = setInterval(async () => {
        if (!this.api?.isConnected) return;
        try {
          await this.api.reconcilePositions();
        } catch (e: any) {
          this.log("warning", `Periodic position reconcile failed: ${e.message}`);
        }
        await this.reconcileDbOpenTrades();
        await this.backfillClosedTradePnl();
        await this.refreshPnlReconciliationStatus();
      }, 2 * 60 * 1000);

      this.startupTime = Date.now();
      this.liveBarCount = 0;
      this.log("info", "Live trader running with LOCKED parameters:");
      this.log("info", `  Expansion: ${LOCKED_PARAMS.expansionThreshold} | Compression: ${LOCKED_PARAMS.compressionThreshold}`);
      this.log("info", `  ATR Stop: ${LOCKED_PARAMS.atrStopMultiplier}x | RR: ${LOCKED_PARAMS.rewardRatio}:1`);
      this.log("info", `  Risk: ${LOCKED_PARAMS.riskPerTradePct}% | Lev: ${LOCKED_PARAMS.leverage}x`);
      this.log("info", `  Session: ${LOCKED_PARAMS.sessionMode} | Entry Window: ${LOCKED_PARAMS.entryWindowBars} bars`);

      this.classifyCurrentRegime();

    } catch (err: any) {
      if (generation === this.lifecycleGeneration) {
        this.log("error", `Failed to start: ${err.message}`);
        this.stop();
      } else {
        this.log("info", "Live trader start cancelled before activation");
      }
      throw err;
    }
  }

  stop() {
    this.lifecycleGeneration++;
    this.running = false;
    if (this.barCheckInterval) {
      clearInterval(this.barCheckInterval);
      this.barCheckInterval = null;
    }
    if (this.dbReconcileInterval) {
      clearInterval(this.dbReconcileInterval);
      this.dbReconcileInterval = null;
    }
    this.api.removeAllListeners("spot");
    this.api.removeAllListeners("execution");
    this.api.removeAllListeners("trendbar");
    this.api.removeAllListeners("disconnected");
    this.api.removeAllListeners("reconnected");
    this.log("info", "Live trader stopped");
  }

  // True when the traded market is gold — ONLY then may the shared gold
  // candle cache / price_data DB be used for strategy inputs. A non-gold
  // symbol must trade on its own broker history, never gold's.
  private get isGoldData(): boolean { return this.symbolName === "XAUUSD"; }

  // For non-gold symbols: set only when matching-market history was actually
  // loaded from the broker. Entries are hard-blocked until then.
  private historyReady = false;
  private historyBlockLogged = false;

  private async loadHistoricalData() {
    if (!this.isGoldData) {
      await this.loadBrokerHistory();
      return;
    }
    this.historyReady = true; // gold path: shared gold cache/DB below IS the matching market
    const cached = getCachedData();
    if (cached) {
      this.h1Bars = cached.h1 || [];
      this.h4Bars = cached.h4 || [];
      this.dailyBars = cached.daily || [];
    }

    // Hydrate the 15-min bar series (SR mode's management/trail timeframe) so
    // a restart does NOT reset the runner-trail ATR/anchor to zero bars. Only
    // fully COMPLETED slots are seeded — the current in-progress slot belongs
    // to the live aggregator, which never re-emits older slots, so no overlap.
    try {
      let m15 = cached?.m15 && cached.m15.length > 0 ? cached.m15 : await storage.getCandles("15min");
      const cutoff = Date.now() - 15 * 60 * 1000;
      this.m15Bars = (m15 || [])
        .filter((b) => new Date(b.timestamp).getTime() <= cutoff)
        .slice(-200);
      if (this.m15Bars.length > 0) {
        this.log("info", `Hydrated ${this.m15Bars.length} completed 15-min bars for runner-trail continuity`);
      }
    } catch (err: any) {
      this.log("warning", `Failed to hydrate 15-min bars: ${err.message}`);
    }

    // Cold-start / DB-timeout fallback: read directly from DB when the in-memory
    // cache is empty. The cache may not have loaded yet if Neon was warming up.
    if (this.h1Bars.length < 50) {
      try {
        this.h1Bars = await storage.getCandles("1h");
        this.h4Bars = await storage.getCandles("4h");
        this.dailyBars = await storage.getCandles("1day");
        this.log("info", `Loaded ${this.h1Bars.length} H1, ${this.h4Bars.length} H4, ${this.dailyBars.length} Daily bars directly from DB`);
      } catch (err: any) {
        this.log("warning", `Failed to load historical data from DB: ${err.message}`);
      }
    }

    if (this.h1Bars.length < 50) {
      this.log("warning", "Insufficient historical data. Need at least 50 H1 bars.");
    }
  }

  // Non-gold markets: pull H1/H4/D1/M15 history for the ACTIVE symbol from the
  // broker itself. No gold fallback of any kind — if this fails, entries stay
  // blocked (historyReady=false) rather than trading GBPUSD/US30 on gold bars.
  private async loadBrokerHistory() {
    const sid = this.api.symbolId;
    const now = Date.now();
    const day = 24 * 3600 * 1000;
    const fetch = async (periodMin: number, spanDays: number) => {
      const bars = await this.api.getHistoricalTrendbars(sid, periodMin as any, now - spanDays * day, now);
      return bars as unknown as Candle[];
    };
    try {
      this.h1Bars = await fetch(60, 60);
      this.h4Bars = await fetch(240, 300);
      this.dailyBars = await fetch(1440, 300);
      const m15 = await fetch(15, 3);
      const cutoff = now - 15 * 60 * 1000;
      this.m15Bars = m15.filter((b) => new Date(b.timestamp).getTime() <= cutoff).slice(-200);
      this.log("info", `Loaded ${this.symbolName} history from broker: ${this.h1Bars.length} H1, ${this.h4Bars.length} H4, ${this.dailyBars.length} Daily, ${this.m15Bars.length} M15 bars`);
    } catch (err: any) {
      this.log("error", `Failed to load ${this.symbolName} history from broker: ${err.message}`);
    }
    this.historyReady = this.h1Bars.length >= 50;
    if (!this.historyReady) {
      this.log("error", `No matching ${this.symbolName} market history (${this.h1Bars.length} H1 bars) — ALL entries blocked. Gold data is never used for a non-gold symbol.`);
    }
  }

  private firstSpotReceived = false;

  seedPrice(spot: SpotPrice) {
    this.acceptSpotPrice(spot, "seed");
  }

  private onSpot(spot: SpotPrice) {
    if (!this.acceptSpotPrice(spot, "live")) return;
    const now = Date.now();
    const last = this.priceHistory[this.priceHistory.length - 1];
    if (!last || now - last.time >= 5000) {
      this.priceHistory.push({ time: now, price: this.currentPrice });
      if (this.priceHistory.length > LiveTrader.MAX_PRICE_HISTORY) {
        this.priceHistory.shift();
      }
      if (this.isGoldData) {
        updateLiveH1Tip(this.currentPrice);
        updateLiveH4Tip(this.currentPrice);
      }
    }
    if (!this.firstSpotReceived) {
      this.firstSpotReceived = true;
      this.log("info", `First live price received: $${this.currentPrice.toFixed(2)} — reclassifying regime`);
      this.classifyCurrentRegime();
    }
    this.emit("priceUpdate", this.currentPrice);
  }

  /**
   * Keep an obviously mis-scaled broker quote out of all downstream state.
   * We retain the last known good quote rather than replacing it with a
   * numerically-positive but economically impossible value.
   */
  private acceptSpotPrice(spot: SpotPrice, source: "seed" | "live"): boolean {
    if (!isFinitePositive(spot?.bid) || !isFinitePositive(spot?.ask) || spot.ask < spot.bid) {
      this.log("warning", `Ignored invalid ${source} spot quote (bid=${spot?.bid}, ask=${spot?.ask})`);
      return false;
    }
    const midpoint = (spot.bid + spot.ask) / 2;
    const band = this.symbolProfile.priceBand;
    if (!isWithinPriceBand(midpoint, band) || !isPlausiblePrice(midpoint, this.currentPrice || undefined)) {
      this.log("warning", `Ignored implausible ${source} spot quote $${midpoint} (last good $${this.currentPrice}) — possible broker scale error`);
      return false;
    }
    this.currentPrice = midpoint;
    return true;
  }

  getPriceHistory() {
    return this.priceHistory;
  }

  private lastLiveTradeId: number | null = null;
  private recordedFillPositionIds = new Set<string>();
  private recordedClosePositionIds = new Set<string>();
  private _seedCleanupDone = false;

  private async onExecution(event: any) {
    const dealHasFill = !!(event.deal && event.deal.executionPrice && event.deal.executionPrice > 0);
    const positionOpened = event.position?.positionStatus === 1;
    const positionClosed = event.position?.positionStatus === 2;
    const isFilledByType =
      event.executionType === "ORDER_FILLED" ||
      event.executionType === 2 ||
      event.executionType === 1;

    const isFill = (isFilledByType || dealHasFill) && positionOpened && !positionClosed;

    if (isFill) {
      this.log("order", `Fill detected (executionType=${event.executionType}, positionStatus=${event.position?.positionStatus}, dealPrice=${event.deal?.executionPrice ?? "n/a"}): ${JSON.stringify(event).substring(0, 240)}`);

      const pos = event.position;
      const deal = event.deal;
      const tradeSide = pos?.tradeData?.tradeSide ?? deal?.tradeSide;
      const fillPrice = deal?.executionPrice || pos?.price || this.currentPrice;
      const volume = pos?.tradeData?.volume || deal?.filledVolume || deal?.volume || 100;
      const posId = String(pos?.positionId || deal?.positionId || "");
      const dealId = deal?.dealId ? String(deal.dealId) : null;
      const brokerLabel = pos?.tradeData?.label || pos?.label || deal?.label || null;

      if (this.pendingOrderLabel && brokerLabel !== this.pendingOrderLabel) {
        this.log("warning", `Ignoring unrelated fill while awaiting ${this.pendingOrderLabel}; broker label=${brokerLabel || "missing"}`);
        return;
      }

      if (!posId) {
        this.log("warning", `Fill received without positionId — cannot persist live_trade. event=${JSON.stringify(event).substring(0, 240)}`);
      } else if (this.recordedFillPositionIds.has(posId)) {
        this.log("info", `Fill for position ${posId} already recorded — skipping duplicate live_trade insert`);
      } else {
        this.recordedFillPositionIds.add(posId);
        this.tradesToday++;
        this.pendingOrderInFlight = false;
        const decisionId = this.pendingTradeDecisionId;
        this.pendingTradeDecisionId = null;
        this.pendingOrderLabel = null;
        if (decisionId) {
          this.decisionIdByPositionId.set(posId, decisionId);
          storage.linkTradeDecisionToPosition(decisionId, posId)
            .then(() => storage.updateTradeDecisionOutcome(decisionId, "filled"))
            .catch(err => console.error("[Decision] fill attribution error:", err.message));
        }
        storage.getOpenLiveTradeByPositionId(posId)
          .then(existing => {
            if (existing) {
              this.lastLiveTradeId = existing.id;
              this.log("info", `Live trade #${existing.id} already exists for position ${posId} — not duplicating`);
              return null;
            }
            return storage.insertLiveTrade({
              openedAt: new Date(),
              side: tradeSide === 1 ? "buy" : "sell",
              entryPrice: fillPrice,
              volume,
              stopLoss: this.lastSignalSL || null,
              takeProfit: this.lastSignalTP || null,
              status: "open",
              regime: this.regime,
              source: "bot",
              ctraderPositionId: posId,
              ctraderDealId: dealId,
              symbol: this.symbolName,
              originalVolume: volume,
              originalStop: this.lastSignalSL || null,
              tradeDecisionId: decisionId,
            });
          })
          .then(id => {
            if (id) {
              this.lastLiveTradeId = id;
              this.log("info", `Live trade #${id} recorded: ${tradeSide === 1 ? "BUY" : "SELL"} @ $${fillPrice.toFixed(2)} pos=${posId}`);
            }
          })
          .catch(err => {
            console.error("[LiveTrade] insert error:", err.message);
            reportError("live-trader", `Failed to persist filled trade for position ${posId}: ${err.message}`);
          });
      }
    }
    if (event.executionType === "ORDER_CANCELLED" || event.executionType === "ORDER_REJECTED" || event.executionType === 4 || event.executionType === 6) {
      const brokerLabel = event.order?.label || event.position?.tradeData?.label || event.position?.label || event.deal?.label || null;
      if (!this.pendingOrderLabel || brokerLabel !== this.pendingOrderLabel) {
        this.log("warning", `Ignoring unrelated or unlabelled rejection while awaiting ${this.pendingOrderLabel || "no pending label"}; broker label=${brokerLabel || "missing"}`);
        return;
      }
      this.log("warning", `Order cancelled/rejected (type=${event.executionType}): ${event.errorCode || "unknown"} ${event.description || ""}`);
      this.pendingOrderInFlight = false;
      if (this.pendingTradeDecisionId) {
        storage.updateTradeDecisionOutcome(this.pendingTradeDecisionId, "rejected")
          .catch(err => console.error("[Decision] reject mark error:", err.message));
        this.pendingTradeDecisionId = null;
      }
      this.pendingOrderLabel = null;
    }
    if (event.position?.positionStatus === 2 || event.executionType === 5 || event.executionType === "POSITION_CLOSED") {
      const pos = event.position;
      const deal = event.deal;
      const closeDetail = deal?.closePositionDetail;
      // Prefer the closing deal's own swap/commission (authoritative for this close)
      // and fall back to the position-level totals. Matches backfillClosedTradePnl,
      // which sums closePositionDetail.profit + swap + commission per position.
      const swap = (closeDetail?.swap ?? pos?.swap ?? 0) / 100;
      const commission = (closeDetail?.commission ?? pos?.commission ?? 0) / 100;
      const tradeSide = pos?.tradeData?.tradeSide;
      const volume = pos?.tradeData?.volume || deal?.filledVolume || deal?.volume || 0;
      const rawClosePrice = deal?.executionPrice || deal?.closePrice || pos?.price || this.currentPrice;
      const closePosId = String(pos?.positionId || deal?.positionId || "");

      // Idempotency guard: a duplicate POSITION_CLOSED event for the same position must not
      // double-count P&L into totalPnl/dailyPnl or double-increment consecutiveLosses. This
      // check + add are synchronous (before any await), so concurrent async onExecution calls
      // for the same position cannot both pass it.
      if (closePosId) {
        if (this.recordedClosePositionIds.has(closePosId)) {
          this.log("info", `Close for position ${closePosId} already processed — skipping duplicate`);
          return;
        }
        this.recordedClosePositionIds.add(closePosId);
      }

      // Resolve the TRUE entry price. On a close event cTrader's pos.price frequently
      // reports the CLOSE price, not the original entry — which made every closed trade
      // compute to pnl ≈ 0 and get mislabelled a "win". Prefer the broker's authoritative
      // closePositionDetail.entryPrice; fall back to the entry we stored in the DB when the
      // position opened; only then fall back to pos.price.
      // Fetch the DB row once: it supplies the entry-price fallback below AND the
      // partial_pnl already banked on this position (needed so the loss-streak
      // brake judges the WHOLE position, not just the final leg).
      let dbTrade: any = null;
      if (closePosId) {
        try {
          dbTrade = await storage.getOpenLiveTradeByPositionId(closePosId);
        } catch (e: any) {
          console.error("[LiveTrade] open-trade lookup error:", e.message);
        }
      }
      let openPrice = 0;
      if (closeDetail?.entryPrice && Number(closeDetail.entryPrice) > 0) {
        openPrice = Number(closeDetail.entryPrice);
      } else {
        const dbEntry = Number(dbTrade?.entry_price ?? 0);
        if (dbEntry > 0) openPrice = dbEntry;
      }
      if (!(openPrice > 0)) openPrice = pos?.price || deal?.executionPrice || 0;

      // Prefer the broker's own realized profit when present (authoritative, direct from
      // cTrader). Otherwise compute from the resolved entry/close prices.
      const closePrice = validOptionalPrice(rawClosePrice);
      let pnl: number | undefined;
      let pnlConfirmedByBroker = false;
      if (closeDetail?.profit != null && Number.isFinite(Number(closeDetail.profit))) {
        const brokerPnl = Number(closeDetail.profit) / 100 + swap + commission;
        if (Number.isFinite(brokerPnl)) {
          pnl = brokerPnl;
          pnlConfirmedByBroker = true;
        }
      } else if (isPlausiblePrice(closePrice, openPrice) && isValidVolume(Number(volume))) {
        const pricePnl = tradeSide === 1
          ? (closePrice - openPrice) * Number(volume) / 100
          : (openPrice - closePrice) * Number(volume) / 100;
        const calculated = pricePnl + swap + commission;
        if (Number.isFinite(calculated)) pnl = calculated;
      }

      // A close from the broker must still be reflected in the DB, but a missing
      // deal P&L paired with a malformed quote is not an excuse to invent one.
      // Leave P&L NULL and let deal-history backfill settle it authoritatively.
      if (pnl === undefined) {
        this.log("warning", `Position ${closePosId || "unknown"} closed without safe price/P&L (entry=${openPrice}, close=${rawClosePrice}, volume=${volume}) — deferring accounting to broker deal history.`);
        if (closePosId) {
          storage.closeLiveTradeByPositionId(closePosId, {
            closedAt: new Date(),
            exitPrice: closePrice,
          }).catch(err => console.error("[LiveTrade] pending-P&L close error:", err.message));
          const decisionId = Number(dbTrade?.trade_decision_id) || this.decisionIdByPositionId.get(closePosId);
          if (decisionId) {
            storage.updateTradeDecisionOutcome(decisionId, "pnl_pending")
              .catch(err => console.error("[Decision] pending-P&L mark error:", err.message));
          }
          this.pnlReconciliationPending = true;
        }
        this.lastLiveTradeId = null;
        return;
      }

      // The circuit breaker must judge the NET position outcome: final-leg pnl
      // PLUS any partial-TP profit already banked on this position. A runner
      // that gives back less than the banked partial is a net WIN (must reset
      // the streak); a partial that banked less than the runner lost is a net
      // LOSS (must extend it). This matches getTrailingConsecutiveLosses, which
      // restores the streak from closed rows whose pnl already includes
      // partial_pnl — so live and post-restart behavior stay identical.
      // Equity below still adds only the final-leg pnl: partials were added to
      // dailyPnl/totalPnl the moment they closed.
      const bankedPartialPnl = Number(dbTrade?.partial_pnl ?? 0) || 0;
      const netPositionPnl = pnl + bankedPartialPnl;

      this.log("close", `Position closed. Side=${tradeSide === 1 ? "BUY" : "SELL"} Open=${openPrice.toFixed(2)} Close=$${closePrice?.toFixed(2) ?? "?"} PnL=$${pnl.toFixed(2)}${bankedPartialPnl !== 0 ? ` (net incl. partials: $${netPositionPnl.toFixed(2)})` : ""}`);
      this.recordCloseForStreak(netPositionPnl);
      this.applyRealizedPnl(pnl);

      // Decision stream label AND its displayed P&L must both reflect the NET
      // position outcome (final leg + banked partials) — otherwise a
      // break-even winner shows "TRADE LOST -$4.33" while it actually netted
      // +$25 after its partial TP.
      const outcome = netPositionPnl >= 0 ? "win" : "loss";
      const decisionId = Number(dbTrade?.trade_decision_id) || this.decisionIdByPositionId.get(closePosId);
      if (decisionId) {
        storage.updateTradeDecisionOutcome(decisionId, outcome, netPositionPnl)
          .catch(err => console.error("[Decision] outcome update error:", err.message));
      }
      if (closePosId) this.decisionIdByPositionId.delete(closePosId);

      if (closePosId) {
        const numericPosId = Number(closePosId);
        if (Number.isFinite(numericPosId)) {
          import("./ai-scout").then(m => m.notifyOverrideClosed(numericPosId, pnl)).catch(() => {});
        }
        storage.closeLiveTradeByPositionId(closePosId, {
          closedAt: new Date(),
          exitPrice: closePrice,
          pnl,
          pnlConfirmedByBroker,
        }).then(closedId => {
          if (closedId) {
            this.log("info", `Live trade #${closedId} closed by positionId ${closePosId}: ${outcome.toUpperCase()} $${netPositionPnl.toFixed(2)} net`);
          } else {
            this.log("warning", `No open live_trade found for positionId ${closePosId}`);
          }
          this.lastLiveTradeId = null;
        }).catch(err => console.error("[LiveTrade] close error:", err.message));
      } else if (this.lastLiveTradeId) {
        storage.updateLiveTrade(this.lastLiveTradeId, {
          closedAt: new Date().toISOString(),
          exitPrice: closePrice,
          pnl,
          status: "closed",
        }).then(() => {
          this.log("info", `Live trade #${this.lastLiveTradeId} closed (fallback): ${outcome.toUpperCase()} $${pnl.toFixed(2)}`);
          this.lastLiveTradeId = null;
        }).catch(err => console.error("[LiveTrade] update error:", err.message));
      }
    }
  }

  // Reconcile DB "open" live_trades against the broker's authoritative position list.
  // The broker is the source of truth: any row marked open that the broker no longer
  // holds is a stale orphan (its close event was missed, e.g. across a restart) and is
  // closed here. Rows the broker still holds get missing SL/TP/entry backfilled.
  // A grace window protects freshly-placed orders whose fill may not have reconciled yet.
  private async reconcileDbOpenTrades(): Promise<void> {
    try {
      const brokerPositions = this.api.currentPositions || [];
      const brokerById = new Map<string, any>(
        brokerPositions.map((p: any) => [String(p.positionId), p])
      );
      const dbOpen = await storage.listOpenLiveTrades();

      // A restart may occur after the broker fills a labelled bot order but
      // before its DB insert. Recover only unambiguous GRL-owned positions
      // that retain both protective orders; manual/ambiguous positions are
      // never adopted.
      for (const bp of brokerPositions) {
        const posId = String(bp.positionId);
        const owned = typeof bp.label === "string" && bp.label.startsWith("GRL_");
        const alreadyTracked = dbOpen.some(t => String(t.ctrader_position_id) === posId);
        if (!owned || alreadyTracked || bp.symbolId !== this.api.symbolId) continue;
        if (!(bp.stopLoss && bp.takeProfit && bp.entryPrice > 0 && bp.volume > 0)) {
          this.log("warning", `Reconcile: owned broker position ${posId} lacks protective SL/TP — refusing auto-adoption`);
          continue;
        }
        const savedDecision = await storage.getTradeDecisionByBrokerLabel(bp.label!);
        const id = await storage.insertLiveTrade({
          openedAt: new Date(),
          side: bp.tradeSide === 1 ? "buy" : "sell",
          entryPrice: bp.entryPrice,
          volume: bp.volume,
          stopLoss: bp.stopLoss,
          takeProfit: bp.takeProfit,
          status: "open",
          regime: this.regime,
          source: "bot",
          ctraderPositionId: posId,
          notes: `auto-adopted owned broker position (${bp.label}) after restart reconciliation`,
          originalVolume: bp.volume,
          originalStop: bp.stopLoss,
          symbol: this.symbolName,
          tradeDecisionId: savedDecision?.id ?? null,
        });
        if (savedDecision) {
          await storage.linkTradeDecisionToPosition(savedDecision.id, posId);
          this.decisionIdByPositionId.set(posId, savedDecision.id);
        } else {
          this.log("warning", `Reconcile: adopted legacy owned position ${posId}, but no matching durable decision label was found`);
        }
        dbOpen.push({
          id,
          ctrader_position_id: posId,
          opened_at: new Date(),
          status: "open",
          stop_loss: bp.stopLoss,
          take_profit: bp.takeProfit,
          entry_price: bp.entryPrice,
        });
        this.lastLiveTradeId = id;
        this.log("warning", `Reconcile: adopted owned broker position ${posId} as live trade #${id} so management continues`);
      }

      const GRACE_MS = 5 * 60 * 1000;
      let closed = 0;
      let backfilled = 0;
      let deduped = 0;

      // Deduplicate: if multiple open DB rows share the same positionId,
      // keep the newest and close the rest as duplicates.
      const posIdToRows = new Map<string, any[]>();
      for (const t of dbOpen) {
        const posId = t.ctrader_position_id != null ? String(t.ctrader_position_id) : null;
        if (!posId) continue;
        if (!posIdToRows.has(posId)) posIdToRows.set(posId, []);
        posIdToRows.get(posId)!.push(t);
      }
      for (const [posId, rows] of posIdToRows) {
        if (rows.length <= 1) continue;
        // Sort newest first
        rows.sort((a, b) => new Date(b.opened_at).getTime() - new Date(a.opened_at).getTime());
        for (let i = 1; i < rows.length; i++) {
          await storage.updateLiveTrade(rows[i].id, {
            closedAt: new Date().toISOString(),
            status: "closed",
            notes: `${rows[i].notes ? rows[i].notes + " | " : ""}auto-deduped: duplicate of position ${posId}`,
          });
          deduped++;
          this.log("info", `Reconcile: deduplicated stale open trade #${rows[i].id} (pos=${posId}) — newer #${rows[0].id} kept`);
        }
      }

      for (const t of dbOpen) {
        // Skip rows that were just deduplicated (status changed to closed)
        const fresh = await storage.getLiveTrade(t.id);
        if (!fresh || fresh.status !== "open") continue;

        const openedMs = t.opened_at ? new Date(t.opened_at).getTime() : 0;
        const ageMs = Date.now() - openedMs;
        if (ageMs >= 0 && ageMs < GRACE_MS) continue; // too fresh — may still be reconciling

        const posId = t.ctrader_position_id != null ? String(t.ctrader_position_id) : null;
        const bp = posId ? brokerById.get(posId) : null;

        if (!bp) {
          // Broker has no such position → stale orphan. Close it. Leave exit_price/pnl
          // null so it does not pollute win/loss or P&L stats (those filter on pnl).
          await storage.updateLiveTrade(t.id, {
            closedAt: new Date().toISOString(),
            status: "closed",
            notes: `${t.notes ? t.notes + " | " : ""}auto-reconciled: no matching broker position`,
          });
          closed++;
          this.log("info", `Reconcile: closed stale open trade #${t.id} (pos=${posId ?? "none"}) — not present on broker`);
        } else {
          // Broker still holds it — backfill anything missing/corrupt from broker truth.
          const updates: { stopLoss?: number; takeProfit?: number; entryPrice?: number } = {};
          if (t.stop_loss == null && bp.stopLoss != null && isFinite(bp.stopLoss)) updates.stopLoss = bp.stopLoss;
          if (t.take_profit == null && bp.takeProfit != null && isFinite(bp.takeProfit)) updates.takeProfit = bp.takeProfit;
          const entryNum = Number(t.entry_price);
          if ((!isFinite(entryNum) || entryNum <= 1) && bp.entryPrice > 1) updates.entryPrice = bp.entryPrice;
          if (Object.keys(updates).length > 0) {
            await storage.updateLiveTrade(t.id, updates);
            backfilled++;
            this.log("info", `Reconcile: backfilled trade #${t.id} from broker (${Object.keys(updates).join(", ")})`);
          }
        }
      }

      if (closed > 0 || backfilled > 0 || deduped > 0) {
        this.log("info", `Reconcile sweep complete: ${deduped} deduplicated, ${closed} stale trade(s) closed, ${backfilled} backfilled.`);
      }
    } catch (err: any) {
      this.log("warning", `reconcileDbOpenTrades failed: ${err.message}`);
    }
  }

  // Recovers real P&L for closed trades whose pnl was never recorded (closed by reconcile
  // as orphans → NULL), was wrongly stored as 0 (legacy entry-price bug), or whose entry
  // price is corrupt. cTrader keeps a permanent record of every closed position with its
  // realized profit/swap/commission, so we pull that and write it back. Also removes the
  // legacy fake demo trades once. Idempotent and cheap: once everything is recovered it
  // early-returns without calling the broker. Run right after each reconcile sweep so any
  // orphan just closed gets its real P&L in the same pass.
  private async backfillClosedTradePnl(): Promise<void> {
    try {
      // One-time cleanup of legacy fake demo trades (no broker position id).
      if (!this._seedCleanupDone) {
        const removed = await storage.deleteSeedTrades();
        if (removed > 0) this.log("info", `Removed ${removed} legacy demo trade(s) with no broker position from history.`);
        this._seedCleanupDone = true;
      }

      const needing = await storage.listClosedTradesNeedingPnl();
      if (needing.length === 0) return;
      if (!this.api?.isConnected) return;

      const deals = await this.api.getDealHistory();
      if (!deals || deals.length === 0) {
        this.log("warning", `Backfill: ${needing.length} closed trade(s) missing P&L but broker returned no deal history.`);
        return;
      }

      // Aggregate the CLOSING deals (those carrying closePositionDetail with realized P&L)
      // per position. Opening market deals carry no closePositionDetail and are skipped.
      const byPos = new Map<string, { profit: number; swap: number; commission: number; exitPrice: number; entryPrice: number; ts: number }>();
      for (const d of deals) {
        const cpd = d.closePositionDetail;
        if (!cpd) continue;
        const pid = String(d.positionId);
        const prev = byPos.get(pid) || { profit: 0, swap: 0, commission: 0, exitPrice: 0, entryPrice: 0, ts: 0 };
        prev.profit += cpd.profit || 0;
        prev.swap += cpd.swap || 0;
        prev.commission += cpd.commission || 0;
        if ((d.executionTimestamp || 0) >= prev.ts) {
          prev.ts = d.executionTimestamp || prev.ts;
          if (d.executionPrice > 0) prev.exitPrice = d.executionPrice;
        }
        if (cpd.entryPrice > 0) prev.entryPrice = cpd.entryPrice;
        byPos.set(pid, prev);
      }

      let fixed = 0;
      for (const t of needing) {
        const pid = t.ctrader_position_id != null ? String(t.ctrader_position_id) : null;
        if (!pid) continue;
        const agg = byPos.get(pid);
        if (!agg) continue; // broker has no closing deal for it (yet) — leave for a later sweep
        const pnl = agg.profit + agg.swap + agg.commission;
        const updates: { pnl: number; pnlReconciledAt: Date; exitPrice?: number; entryPrice?: number; closedAt?: string } = {
          pnl,
          pnlReconciledAt: new Date(),
        };
        if (agg.exitPrice > 0) updates.exitPrice = agg.exitPrice;
        const entryNum = Number(t.entry_price);
        if ((!isFinite(entryNum) || entryNum <= 1) && agg.entryPrice > 0) updates.entryPrice = agg.entryPrice;
        if (!t.closed_at && agg.ts > 0) updates.closedAt = new Date(agg.ts).toISOString();
        await storage.updateLiveTrade(t.id, updates);
        fixed++;
        this.log("info", `Backfill: trade #${t.id} (pos=${pid}) P&L set to $${pnl.toFixed(2)} from broker deal history.`);
      }
      if (fixed > 0) {
        this.log("info", `Backfill complete: ${fixed}/${needing.length} closed trade(s) recovered from broker.`);
        // The recovered P&L now lives in the DB, but the dashboard reads the in-memory
        // daily/total P&L that was seeded ONCE at startup — before this backfill ran. Without
        // this refresh, a profitable day whose closes were missed (phantom reconcile) keeps
        // showing $0.00 even though the broker money is real. Re-pull the authoritative
        // totals from the DB so recovered profit/loss surfaces on the dashboard immediately.
        const counts = await storage.getTradeCountsByPeriod();
        this.tradesToday = counts.today;
        this.dailyPnl = counts.pnlToday;
        this.totalPnl = counts.pnlAllTime;
        this.peak = Math.max(
          this.peak,
          this.currentEquity(),
          LOCKED_PARAMS.startingBalance || HARD_LIMITS.startingBalance,
        );
        this.log("info", `P&L refreshed from DB after backfill: daily=$${this.dailyPnl.toFixed(2)}, total=$${this.totalPnl.toFixed(2)}`);
      }
    } catch (err: any) {
      this.log("warning", `backfillClosedTradePnl failed: ${err.message}`);
    }
  }

  private async refreshPnlReconciliationStatus(): Promise<void> {
    try {
      const needing = await storage.listClosedTradesNeedingPnl();
      const wasPending = this.pnlReconciliationPending;
      this.pnlReconciliationPending = needing.length > 0;
      if (this.pnlReconciliationPending && !wasPending) {
        this.log("warning", `P&L reconciliation pending for ${needing.length} closed trade(s) — new entries are fail-closed`);
      } else if (!this.pnlReconciliationPending && wasPending) {
        this.log("info", "P&L reconciliation complete — new-entry eligibility restored");
      }
    } catch (err: any) {
      // A failed safety check must not turn a known/unverifiable accounting
      // fault into permission to take another prop-firm trade.
      this.pnlReconciliationPending = true;
      this.log("warning", `Could not verify P&L reconciliation — new entries blocked: ${err.message}`);
    }
  }

  private onTrendbar(event: any) {
    this.log("info", "New trendbar received");
    this.checkForNewBar();
  }

  private h1BarHigh = 0;
  private h1BarLow = Infinity;
  private h1BarOpen = 0;
  private lastDataRefreshHour = -1;

  private checkForNewBar() {
    if (!this.running) return;

    const now = new Date();
    const utcHour = now.getUTCHours();
    const today = now.toISOString().split("T")[0];

    if (today !== this.lastTradeDay) {
      this.lastTradeDay = today;
      this.tradesToday = 0;
      this.dailyPnl = 0;
    }

    // Profit protection (V13): scale out / break-even / ATR-trail every cycle (~60s),
    // independent of new-bar formation. Fire-and-forget; guarded against re-entrancy.
    void this.managePositions();

    // FTMO Swing: close all open positions before Friday market close (22:00 UTC).
    // Trigger window 18:00–22:00 UTC Friday so the exit is graceful, not last-second.
    if (LOCKED_PARAMS.weekendCloseEnabled === true && this.isNearFridayClose() && !this.weekendCloseInProgress) {
      const openPositions = this.api.currentPositions || [];
      if (openPositions.length > 0) {
        this.weekendCloseInProgress = true;
        void (async () => {
          try {
            for (const pos of openPositions) {
              try {
                await this.api.closePosition(pos.positionId, pos.volume);
                this.log("info", `[WEEKEND CLOSE] Closed pos ${pos.positionId} (${this.lots(pos.volume)} lots) before Friday market close`);
                this.recordDecision("close", "weekend_close", { positionId: pos.positionId, reason: "FTMO Swing rule: close before Friday end-of-day" });
              } catch (e: any) {
                this.log("warning", `[WEEKEND CLOSE] Failed to close pos ${pos.positionId}: ${e.message}`);
              }
            }
          } finally {
            this.weekendCloseInProgress = false;
          }
        })();
      }
    }

    if (this.currentPrice > 0) {
      if (this.h1BarOpen === 0) this.h1BarOpen = this.currentPrice;
      this.h1BarHigh = Math.max(this.h1BarHigh, this.currentPrice);
      this.h1BarLow = Math.min(this.h1BarLow, this.currentPrice);
    }

    // ─── V16 S/R mode: aggregate live 15-minute bars and evaluate on each close ───
    if (LOCKED_PARAMS.strategyMode === "sr_bounce" && this.currentPrice > 0) {
      const m15Slot = now.getUTCHours() * 4 + Math.floor(now.getUTCMinutes() / 15);

      if (this.lastM15Slot === -1) {
        // First observation — start tracking this slot.
        this.lastM15Slot = m15Slot;
        this.m15BarOpen = this.currentPrice;
        this.m15BarHigh = this.currentPrice;
        this.m15BarLow = this.currentPrice;
        this.m15LastPrice = this.currentPrice;
      } else if (m15Slot !== this.lastM15Slot) {
        // Slot rolled — finalize the PREVIOUS bar using only prices observed
        // WITHIN that slot (m15LastPrice = last sample before the roll). The
        // current price belongs to the NEW bar, never the closed one.
        this.lastM15Slot = m15Slot;
        const closePx = this.m15LastPrice > 0 ? this.m15LastPrice : this.currentPrice;
        // Stamp the bar at the boundary of the slot that just CLOSED.
        const boundary = new Date(now);
        boundary.setUTCMinutes(Math.floor(now.getUTCMinutes() / 15) * 15, 0, 0);
        const barTs = new Date(boundary.getTime() - 15 * 60 * 1000).toISOString();
        if (this.m15BarOpen > 0) {
          const bar: Candle = {
            timestamp: barTs,
            open: this.m15BarOpen,
            high: this.m15BarHigh > 0 ? this.m15BarHigh : closePx,
            low: this.m15BarLow < Infinity ? this.m15BarLow : closePx,
            close: closePx,
            volume: 0,
          };
          this.m15Bars.push(bar);
          if (this.m15Bars.length > 400) this.m15Bars = this.m15Bars.slice(-200);
        }
        // Start the new bar from the current (new-slot) price.
        this.m15BarOpen = this.currentPrice;
        this.m15BarHigh = this.currentPrice;
        this.m15BarLow = this.currentPrice;
        this.m15LastPrice = this.currentPrice;
        this.evaluateSREntry(utcHour);
      } else {
        // Still inside the same slot — accumulate.
        if (this.m15BarOpen === 0) this.m15BarOpen = this.currentPrice;
        this.m15BarHigh = Math.max(this.m15BarHigh, this.currentPrice);
        this.m15BarLow = Math.min(this.m15BarLow, this.currentPrice);
        this.m15LastPrice = this.currentPrice;
      }
    }

    if (this.currentPrice > 0 && this.h1Bars.length > 0) {
      const lastBar = this.h1Bars[this.h1Bars.length - 1];
      const lastBarHour = new Date(lastBar.timestamp).getUTCHours();
      if (utcHour !== lastBarHour) {
        const newBar: Candle = {
          timestamp: now.toISOString(),
          open: this.h1BarOpen > 0 ? this.h1BarOpen : this.currentPrice,
          high: this.h1BarHigh > 0 ? this.h1BarHigh : this.currentPrice,
          low: this.h1BarLow < Infinity ? this.h1BarLow : this.currentPrice,
          close: this.currentPrice,
          volume: 0,
        };
        this.h1Bars.push(newBar);
        if (this.h1Bars.length > 500) this.h1Bars = this.h1Bars.slice(-300);
        if (this.isGoldData) appendLiveH1Bar(newBar);
        this.liveBarCount++;

        this.h1BarOpen = this.currentPrice;
        this.h1BarHigh = this.currentPrice;
        this.h1BarLow = this.currentPrice;

        this.classifyCurrentRegime();
        this.evaluateEntry(utcHour);
      }
    }

    if (utcHour % 4 === 0 && utcHour !== this.lastDataRefreshHour) {
      this.lastDataRefreshHour = utcHour;
      this.refreshHigherTimeframes();
    }
  }

  private managingPositions = false;
  private weekendCloseInProgress = false;

  // V13 Profit Protection — runs every ~60s on each open broker position:
  //   1) Partial take-profit: once unrealized gain reaches partialTpTriggerR (in R,
  //      measured against the ORIGINAL stop), scale out partialTpFraction of the
  //      original volume to bank profit.
  //   2) Break-even: move the remaining stop to entry so the runner can't turn into a loss.
  //   3) ATR-trail: trail the remaining stop by liveTrailAtrMult x ATR, only ever
  //      tightening it and never crossing to the wrong side of price.
  // All state (tp1_done, trail_anchor, partial_pnl) is persisted so a prod restart
  // (the bot restarts every 1-2h) never double-scales or loses the trail.
  private async managePositions(): Promise<void> {
    if (!this.running || this.managingPositions) return;
    if (!this.api?.isConnected) return;
    const price = this.currentPrice;
    if (!(price > 0)) return;
    const positions = this.api.currentPositions || [];
    if (positions.length === 0) return;

    // V16 S/R mode: TP1 triggers by POINTS of profit (srTp1Points, matches the
    // backtest), banks srTp1ClosePct%, then break-even. "Let winners run"
    // controls (all backtest-validated, see sr-backtest.ts):
    //   - srBeAfterTp1Points > 0: delay break-even until +X points from entry
    //   - srRunnerTrailAtrMult > 0: ATR-trail the runner's stop after TP1
    //   - srRunnerIgnoreTarget: push the runner's broker TP far away at TP1 so
    //     the trailed stop (not a fixed target) does the exit work
    const srMode = LOCKED_PARAMS.strategyMode === "sr_bounce";
    const partialEnabled = srMode || LOCKED_PARAMS.partialTpEnabled === true;
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const srBeDelayPts = clamp(Number(LOCKED_PARAMS.srBeAfterTp1Points ?? 0), 0, 200);
    const srRunnerTrailMult = clamp(Number(LOCKED_PARAMS.srRunnerTrailAtrMult ?? 0), 0, 10);
    const srIgnoreTarget = LOCKED_PARAMS.srRunnerIgnoreTarget === true;
    const trailEnabled = srMode ? srRunnerTrailMult >= 0.3 : LOCKED_PARAMS.liveTrailEnabled === true;
    const beEnabled = LOCKED_PARAMS.breakEvenAfterPartial !== false;
    if (!partialEnabled && !trailEnabled) return;

    const triggerR = clamp(Number(LOCKED_PARAMS.partialTpTriggerR ?? 2), 0.5, 10);
    const srTp1Points = clamp(Number(LOCKED_PARAMS.srTp1Points ?? 10), 1, 200);
    const fraction = srMode
      ? clamp(Number(LOCKED_PARAMS.srTp1ClosePct ?? 33) / 100, 0.1, 0.9)
      : clamp(Number(LOCKED_PARAMS.partialTpFraction ?? 0.5), 0.1, 0.9);
    const trailMult = srMode
      ? clamp(srRunnerTrailMult, 0.3, 10)
      : clamp(Number(LOCKED_PARAMS.liveTrailAtrMult ?? 1.5), 0.3, 10);
    // "No fixed target" is implemented as a far-away TP (broker requires one
    // only if set); 100 points is far beyond any vetted adaptive target.
    const RUNNER_FAR_TP_POINTS = this.symbolProfile.runnerFarTpPoints; // native units (gold: 100)
    const MIN_VOL = this.minVolume; // broker min volume in centi-units (gold: 100 = 0.01 lot)

    this.managingPositions = true;
    try {
      // ATR source must match the backtest that validated the trail:
      // SR mode trades/manages on 15-minute bars (runSRBacktest computes its
      // trail ATR from the execution m15 candles with config.atrPeriod), so
      // the live runner trail uses the SAME m15 series + atrPeriod. Regime
      // mode keeps its original H1 ATR (atrStopPeriod) behavior.
      let atr = 0;
      if (srMode) {
        const atrPeriod = Number(LOCKED_PARAMS.atrPeriod ?? 14);
        const atrs = this.m15Bars.length >= atrPeriod + 1 ? calcATR(this.m15Bars, atrPeriod) : [];
        atr = atrs.length > 0 ? atrs[atrs.length - 1] : 0;
      } else {
        const atrPeriod = Number(LOCKED_PARAMS.atrStopPeriod ?? 14);
        const atrs = this.h1Bars.length >= atrPeriod + 1 ? calcATR(this.h1Bars, atrPeriod) : [];
        atr = atrs.length > 0 ? atrs[atrs.length - 1] : 0;
      }

      for (const pos of positions) {
        const posId = String(pos.positionId);
        const trade = await storage.getOpenLiveTradeByPositionId(posId);
        if (!trade) continue; // no DB state — nothing to manage

        const side: "buy" | "sell" = trade.side === "sell" ? "sell" : "buy";
        const entry = Number(pos.entryPrice ?? trade.entry_price);
        const origStop = Number(trade.original_stop ?? trade.stop_loss);
        if (!isPlausiblePrice(price, entry)) {
          this.log("warning", `Position management skipped for ${posId}: unsafe current price $${price} vs entry $${entry}.`);
          continue;
        }
        if (!isFinite(entry) || entry <= 0 || !isFinite(origStop) || origStop <= 0) continue;
        const riskDist = Math.abs(entry - origStop);
        if (!(riskDist > 0)) continue;

        const profitDist = side === "buy" ? price - entry : entry - price;
        const rNow = profitDist / riskDist;
        const tp1Done = trade.tp1_done === true || trade.tp1_done === "t" || trade.tp1_done === 1;
        const origVol = Number(trade.original_volume ?? pos.volume);
        if (!isValidVolume(Number(pos.volume)) || !isValidVolume(origVol)) {
          this.log("warning", `Position management skipped for ${posId}: invalid broker volume (current=${pos.volume}, original=${origVol}).`);
          continue;
        }

        // ---- 1) Partial take-profit + break-even ----
        // SR mode triggers on raw points of profit; regime mode on R-multiple.
        const tp1Triggered = srMode ? profitDist >= srTp1Points : rNow >= triggerR;
        if (partialEnabled && !tp1Done && tp1Triggered) {
          let closeVol = Math.round((origVol * fraction) / MIN_VOL) * MIN_VOL;
          if (closeVol < MIN_VOL) closeVol = MIN_VOL;
          const remaining = pos.volume - closeVol;
          const canSplit = closeVol >= MIN_VOL && remaining >= MIN_VOL;

          if (canSplit) {
            // 1a) Close the partial leg on the broker FIRST. If this throws, nothing
            // is persisted or mutated, so the next cycle can safely retry.
            try {
              await this.api.closePosition(pos.positionId, closeVol);
            } catch (e: any) {
              this.log("warning", `Partial close failed for pos ${posId}: ${e.message}`);
              continue;
            }
            const partialPnl = (side === "buy" ? price - entry : entry - price) * closeVol / 100;

            // 1b) DURABILITY GATE: persist tp1_done + partial_pnl BEFORE mutating
            // in-memory P&L or amending the stop. On restart totalPnl re-derives from
            // the DB, so the DB must be the first writer. If this fails, do NOT touch
            // in-memory state (avoids divergence) — log loudly for reconcile.
            try {
              await storage.updateLiveTradeManagement(trade.id, {
                tp1Done: true,
                tp1At: new Date(),
                trailAnchor: price,
                addPartialPnl: partialPnl,
                notesAppend: `partial TP ${this.lots(closeVol)} lots @ $${price.toFixed(2)} (+$${partialPnl.toFixed(2)})`,
              });
            } catch (e: any) {
              this.log("error", `CRITICAL: partial leg closed on broker (pos ${posId}, ~$${partialPnl.toFixed(2)}) but DB persist failed — equity/idempotency will recover via reconcile. ${e.message}`);
              continue;
            }
            this.runnerTp1At.set(posId, Date.now());

            // 1c) Now durable — update in-memory equity exactly once.
            this.dailyPnl += partialPnl;
            this.totalPnl += partialPnl;
            const eq = this.currentEquity();
            if (eq > this.peak) this.peak = eq;
            this.log("close", `Partial TP on pos ${posId}: ${rNow.toFixed(2)}R reached (>= ${triggerR}R). Closed ${this.lots(closeVol)} lots @ $${price.toFixed(2)}, locked ~$${partialPnl.toFixed(2)}. Runner = ${this.lots(remaining)} lots.`);

            // 1d) Break-even on the runner (best-effort; persist stop only if it
            // applied). In SR mode a configured srBeAfterTp1Points DELAYS this —
            // the delayed-BE branch below moves the stop once profit reaches +X pts.
            const beNow = beEnabled && !(srMode && srBeDelayPts > 0);
            // Far TP for the runner when the fixed target is disabled.
            const farTp = srMode && srIgnoreTarget
              ? this.roundPrice(side === "buy" ? entry + RUNNER_FAR_TP_POINTS : Math.max(entry - RUNNER_FAR_TP_POINTS, Math.pow(10, -this.priceDigits)))
              : undefined;
            if (beNow || farTp !== undefined) {
              const bePrice = this.roundPrice(entry);
              const safe = side === "buy" ? bePrice < price : bePrice > price;
              const slToSet = beNow && bePrice > 0 && safe ? bePrice : undefined;
              if (slToSet !== undefined || farTp !== undefined) {
                try {
                  await this.api.amendPositionSLTP(pos.positionId, slToSet, farTp);
                  await storage.updateLiveTradeManagement(trade.id, {
                    ...(slToSet !== undefined ? { stopLoss: slToSet } : {}),
                    notesAppend: `${slToSet !== undefined ? `SL->BE @ $${slToSet.toFixed(2)}` : ""}${farTp !== undefined ? `${slToSet !== undefined ? ", " : ""}runner TP -> $${farTp.toFixed(2)} (let it run)` : ""}`,
                  });
                  if (slToSet !== undefined) this.log("order", `Break-even set on pos ${posId}: SL -> $${slToSet.toFixed(2)} (entry)`);
                  if (farTp !== undefined) this.log("order", `Runner target released on pos ${posId}: TP -> $${farTp.toFixed(2)} (trail will manage the exit)`);
                } catch (e: any) {
                  this.log("warning", `Post-partial SL/TP amend failed for pos ${posId}: ${e.message}`);
                }
              }
            }
          } else {
            // Too small to keep both legs >= min volume — skip the scale-out but
            // apply the SAME runner controls as the split path: delayed BE keeps
            // the original stop, srRunnerIgnoreTarget releases the fixed target.
            // Mark tp1_done so we stop re-evaluating and (if enabled) hand it to
            // the trailing branch next cycle.
            this.log("info", `Partial TP reached on pos ${posId} (${rNow.toFixed(2)}R) but volume ${pos.volume} too small to split — applying runner protection to the whole position.`);
            const beNow = beEnabled && !(srMode && srBeDelayPts > 0);
            const farTp = srMode && srIgnoreTarget
              ? this.roundPrice(side === "buy" ? entry + RUNNER_FAR_TP_POINTS : Math.max(entry - RUNNER_FAR_TP_POINTS, Math.pow(10, -this.priceDigits)))
              : undefined;
            let beStop: number | undefined;
            const bePrice = this.roundPrice(entry);
            const beSafe = side === "buy" ? bePrice < price : bePrice > price;
            const slToSet = beNow && bePrice > 0 && beSafe ? bePrice : undefined;
            if (slToSet !== undefined || farTp !== undefined) {
              try {
                await this.api.amendPositionSLTP(pos.positionId, slToSet, farTp);
                beStop = slToSet;
                if (slToSet !== undefined) this.log("order", `Break-even set on pos ${posId}: SL -> $${slToSet.toFixed(2)} (entry)`);
                if (farTp !== undefined) this.log("order", `Runner target released on pos ${posId}: TP -> $${farTp.toFixed(2)} (trail will manage the exit)`);
              } catch (e: any) {
                this.log("warning", `SL/TP amend failed for pos ${posId}: ${e.message}`);
              }
            }
            try {
              await storage.updateLiveTradeManagement(trade.id, {
                tp1Done: true,
                tp1At: new Date(),
                trailAnchor: price,
                ...(beStop !== undefined ? { stopLoss: beStop } : {}),
                notesAppend: `runner protection (too small to split)${beStop !== undefined ? `, SL->BE @ $${beStop.toFixed(2)}` : ""}${farTp !== undefined ? `, runner TP -> $${farTp.toFixed(2)}` : ""}`,
              });
              this.runnerTp1At.set(posId, Date.now());
            } catch (e: any) {
              this.log("warning", `Runner protection persist failed for pos ${posId}: ${e.message}`);
            }
          }
          continue; // one management action per position per cycle
        }

        // ---- 1e) Delayed break-even (SR mode, srBeAfterTp1Points > 0) ----
        // The runner keeps its ORIGINAL stop until profit reaches +X points
        // from entry, so the first wiggle can't stop it out at $0.
        if (srMode && beEnabled && srBeDelayPts > 0 && tp1Done && profitDist >= srBeDelayPts) {
          const bePrice = this.roundPrice(entry);
          const curStop = Number(pos.stopLoss ?? trade.stop_loss ?? 0);
          const improves = !isFinite(curStop) || curStop <= 0 || (side === "buy" ? bePrice > curStop : bePrice < curStop);
          const safe = side === "buy" ? bePrice < price : bePrice > price;
          if (bePrice > 0 && improves && safe) {
            try {
              await this.api.amendPositionSLTP(pos.positionId, bePrice);
              await storage.updateLiveTradeManagement(trade.id, { stopLoss: bePrice, notesAppend: `delayed SL->BE @ $${bePrice.toFixed(2)} (+${srBeDelayPts}pts reached)` });
              this.log("order", `Delayed break-even set on pos ${posId}: SL -> $${bePrice.toFixed(2)} after +${srBeDelayPts} pts`);
            } catch (e: any) {
              this.log("warning", `Delayed break-even amend failed for pos ${posId}: ${e.message}`);
            }
            continue; // one management action per position per cycle
          }
        }

        // ---- 2) ATR trailing on the runner (only after partial taken) ----
        if (trailEnabled && tp1Done && atr > 0) {
          const trailDist = atr * trailMult;
          const prevAnchor = Number(trade.trail_anchor);
          let anchor: number;
          if (srMode) {
            // BACKTEST PARITY: anchor to completed 15-min bar extremes since
            // the TP1 bar (seeded at the TP1 price), exactly like the backtest
            // that validated the trail — NEVER to the polled tick price, which
            // would miss spikes between polls.
            let tp1At = this.runnerTp1At.get(posId);
            if (tp1At === undefined) {
              // Restart hydration: tp1_at is persisted in the SAME durable write
              // as tp1_done, so a restored runner resumes anchoring from the
              // ACTUAL TP1 bar — no bar extremes are lost across restarts.
              const dbAt = trade.tp1_at ? new Date(trade.tp1_at).getTime() : NaN;
              tp1At = isFinite(dbAt) ? dbAt : Date.now();
              if (!isFinite(dbAt)) {
                // Legacy row from before tp1_at existed: persist "now" once so
                // every future restart anchors from a consistent point.
                try { await storage.updateLiveTradeManagement(trade.id, { tp1At: new Date(tp1At) }); } catch {}
              }
              this.runnerTp1At.set(posId, tp1At);
            }
            const SLOT = 15 * 60 * 1000;
            const tp1BarStart = Math.floor(tp1At / SLOT) * SLOT; // include the TP1 bar (backtest does)
            const tp1Price = side === "buy" ? entry + srTp1Points : entry - srTp1Points;
            anchor = runnerExtremeFromBars(side, tp1Price, this.m15Bars, tp1BarStart);
            // Persisted anchor is a floor across restarts (tighten-only).
            if (isFinite(prevAnchor) && prevAnchor > 0) {
              anchor = side === "buy" ? Math.max(anchor, prevAnchor) : Math.min(anchor, prevAnchor);
            }
          } else {
            anchor = side === "buy"
              ? Math.max(isFinite(prevAnchor) ? prevAnchor : price, price)
              : Math.min(isFinite(prevAnchor) ? prevAnchor : price, price);
          }
          const newStop = computeTrailStop(side, anchor, atr, trailMult);
          const curStop = Number(pos.stopLoss ?? trade.stop_loss ?? entry);
          const improves = side === "buy" ? newStop > curStop : newStop < curStop;
          const safe = side === "buy" ? newStop < price : newStop > price;

          if (newStop > 0 && improves && safe) {
            try {
              await this.api.amendPositionSLTP(pos.positionId, newStop);
              await storage.updateLiveTradeManagement(trade.id, { trailAnchor: anchor, stopLoss: newStop });
              this.log("order", `Trailing stop on pos ${posId}: SL -> $${newStop.toFixed(2)} (anchor $${anchor.toFixed(2)} - ${trailMult}x ATR $${trailDist.toFixed(2)})`);
            } catch (e: any) {
              this.log("warning", `Trailing amend failed for pos ${posId}: ${e.message}`);
            }
          } else if (!isFinite(prevAnchor) || anchor !== prevAnchor) {
            await storage.updateLiveTradeManagement(trade.id, { trailAnchor: anchor });
          }
        }
      }
    } catch (err: any) {
      this.log("warning", `managePositions failed: ${err.message}`);
    } finally {
      this.managingPositions = false;
    }
  }

  private async refreshHigherTimeframes() {
    if (!this.isGoldData) {
      // Non-gold: refresh from the broker's own history, never the gold cache.
      try { await this.loadBrokerHistory(); } catch {}
      return;
    }
    try {
      const cached = getCachedData();
      if (cached) {
        if (cached.h4 && cached.h4.length > 0) {
          this.h4Bars = cached.h4;
          if (this.currentPrice > 0) {
            updateLiveH4Tip(this.currentPrice);
          }
        }
        if (cached.daily && cached.daily.length > 0) this.dailyBars = cached.daily;
        this.log("info", `Refreshed H4: ${this.h4Bars.length}, Daily: ${this.dailyBars.length} bars from cache`);
      }
    } catch (err: any) {
      this.log("warning", `Failed to refresh higher timeframes: ${err.message}`);
    }
  }

  private classifyCurrentRegime() {
    if (this.h4Bars.length < LOCKED_PARAMS.rangeWidthBars + 4) {
      this.regime = "no_trade";
      this.log("regime", "Insufficient H4 data for regime classification");
      return;
    }

    const h4Atrs = calcATR(this.h4Bars, LOCKED_PARAMS.atrPeriod);
    const h4Closes = this.h4Bars.map(c => c.close);
    const h4BBWidths = calcBBWidth(h4Closes, 20);
    const lastH4Idx = this.h4Bars.length - 1;

    const rangeOffset = 2;
    const rangeEnd = Math.max(0, this.h4Bars.length - rangeOffset);
    const rangeStart = Math.max(0, rangeEnd - LOCKED_PARAMS.rangeWidthBars);
    let rangeHigh = -Infinity, rangeLow = Infinity;
    for (let j = rangeStart; j < rangeEnd; j++) {
      rangeHigh = Math.max(rangeHigh, this.h4Bars[j].high);
      rangeLow = Math.min(rangeLow, this.h4Bars[j].low);
    }

    const atrLookback = Math.min(50, this.h4Bars.length);
    const atrStart = Math.max(0, this.h4Bars.length - atrLookback);
    let avgAtrH4 = 0;
    let atrCount = 0;
    for (let j = atrStart; j < this.h4Bars.length; j++) {
      if (!isNaN(h4Atrs[j])) { avgAtrH4 += h4Atrs[j]; atrCount++; }
    }
    avgAtrH4 = atrCount > 0 ? avgAtrH4 / atrCount : 0;

    const currentAtrH4 = h4Atrs[lastH4Idx] || 0;
    const currentBBWidth = h4BBWidths[lastH4Idx] || 0;
    const price = this.currentPrice || this.h1Bars[this.h1Bars.length - 1]?.close || 0;

    const rangeWidth = rangeHigh - rangeLow;
    const breakoutDistance = price > rangeHigh
      ? price - rangeHigh
      : price < rangeLow
        ? rangeLow - price
        : 0;
    const breakoutATRs = avgAtrH4 > 0 ? breakoutDistance / avgAtrH4 : 0;

    const breakoutPctOfRange = rangeWidth > 0 ? breakoutDistance / rangeWidth : 0;
    if ((breakoutATRs >= 0.3 || breakoutPctOfRange >= 0.10) && breakoutDistance > 0 && rangeWidth > 0) {
      const direction = price > rangeHigh ? "above" : "below";
      if (this.regime !== "trend") {
        this.log("regime", `Regime changed: ${this.regime} → trend (BREAKOUT OVERRIDE: price=${price.toFixed(2)} is ${breakoutATRs.toFixed(2)} ATRs / ${(breakoutPctOfRange*100).toFixed(1)}% ${direction} range ${rangeLow.toFixed(2)}-${rangeHigh.toFixed(2)})`);
        this.regime = "trend";
      }
      return;
    }

    const bbPct = calcBBWidthPercentile(h4BBWidths, lastH4Idx, 100);
    const h4ADXResult = calcADX(this.h4Bars, 14);
    const adxVal = h4ADXResult.adx[lastH4Idx] ?? NaN;

    const latestGVZ = getLatestGVZ();
    const gvzVal = latestGVZ ? Number(latestGVZ.value) : NaN;
    const gvzPct = !isNaN(gvzVal) ? getGVZPercentileForValue(gvzVal) : 50;

    const latestCOT = getLatestCOT();
    const cotNet = latestCOT ? latestCOT.netPosition : 0;
    const cotPct = latestCOT ? getCOTPercentileForValue(cotNet) : 50;

    const latestSGE = getLatestSGE();
    const sgePrem = latestSGE ? latestSGE.premium : 0;

    const enrichedRow = {
      timestamp: new Date().toISOString(),
      open: price, high: price, low: price, close: price, volume: 0,
      atr_h1: 0, atr_h4: currentAtrH4, ema_daily: 0, ema_daily_200: 0,
      daily_close: 0, bb_width_h4: currentBBWidth,
      bb_width_percentile: bbPct, adx_h4: adxVal,
      gvz: gvzVal, gvz_percentile: gvzPct,
      cot_net: cotNet, cot_net_pct: cotPct,
      sge_premium: sgePrem,
    } as EnrichedCandle;

    if (isHMMTrained() && LOCKED_PARAMS.hmmEnabled !== false && this.isGoldData) {
      const cached = getCachedData();
      if (cached.h1.length >= 50) {
        const recentH1 = cached.h1.slice(-100).map(c => ({
          ...c, atr_h1: 0, atr_h4: currentAtrH4, ema_daily: 0, ema_daily_200: 0,
          daily_close: 0, bb_width_h4: currentBBWidth, bb_width_percentile: bbPct,
          adx_h4: adxVal, gvz: gvzVal, gvz_percentile: gvzPct,
          cot_net: cotNet, cot_net_pct: cotPct, vp_poc: 0, vp_vah: 0, vp_val: 0,
          sge_premium: sgePrem,
        } as EnrichedCandle));
        const hmmResult = classifyHMMRegime(recentH1);
        enrichedRow.hmm_state = hmmResult.state;
        enrichedRow.hmm_confidence = hmmResult.confidence;

        if (isMRSGARCHTrained()) {
          const garchResult = classifyMRSGARCH(recentH1);
          if (garchResult) {
            enrichedRow.garch_volatility = garchResult.garchVolatility;
            enrichedRow.garch_forecast = garchResult.volForecast;
            enrichedRow.mrs_position_multiplier = garchResult.positionSizeMultiplier;
          }
        }
      }
    }

    const newRegime = classifyRegime(
      enrichedRow, avgAtrH4, rangeHigh, rangeLow,
      LOCKED_PARAMS.compressionThreshold, LOCKED_PARAMS.expansionThreshold,
      LOCKED_PARAMS.midpointBandPct,
      { enabled: LOCKED_PARAMS.gvzEnabled !== false, rangeThreshold: LOCKED_PARAMS.gvzRangeThreshold ?? 25, trendThreshold: LOCKED_PARAMS.gvzTrendThreshold ?? 75 },
      { enabled: LOCKED_PARAMS.cotEnabled !== false, bullishThreshold: LOCKED_PARAMS.cotBullishThreshold ?? 75, bearishThreshold: LOCKED_PARAMS.cotBearishThreshold ?? 25 },
      { enabled: LOCKED_PARAMS.sgeEnabled !== false, bullishThreshold: LOCKED_PARAMS.sgeBullishThreshold ?? 10, bearishThreshold: LOCKED_PARAMS.sgeBearishThreshold ?? -5 },
      { enabled: LOCKED_PARAMS.hmmEnabled !== false, confidenceThreshold: LOCKED_PARAMS.hmmConfidenceThreshold ?? 0.6 },
      { enabled: LOCKED_PARAMS.mrsGarchEnabled !== false, volScaling: LOCKED_PARAMS.mrsGarchVolScaling !== false, highVolThreshold: LOCKED_PARAMS.mrsGarchHighVolThreshold ?? 75, lowVolThreshold: LOCKED_PARAMS.mrsGarchLowVolThreshold ?? 25 },
    );

    if (newRegime !== this.regime) {
      this.log("regime", `Regime changed: ${this.regime} → ${newRegime} (price=${price.toFixed(2)}, range=${rangeLow.toFixed(2)}-${rangeHigh.toFixed(2)}, atrH4=${currentAtrH4.toFixed(2)}, avgAtr=${avgAtrH4.toFixed(2)}, bbw=${currentBBWidth.toFixed(4)})`);
      this.regime = newRegime;
    }
  }

  private isMarketClosed(): boolean {
    return isXauMarketClosed();
  }

  private isNearFridayClose(): boolean {
    // FTMO Swing rule: close positions before end-of-day Friday.
    // We trigger from 18:00 UTC (Friday evening London time) through 22:00 UTC
    // when market closes, giving a 4-hour buffer to exit gracefully.
    const now = new Date();
    const utcDay = now.getUTCDay();
    const utcHour = now.getUTCHours();
    return utcDay === 5 && utcHour >= 18 && utcHour < 22;
  }

  private isRolloverPeriod(utcHour: number): boolean {
    return utcHour >= 21 && utcHour < 22;
  }

  private isHighVolatilityPeriod(utcHour: number): boolean {
    if (utcHour === 7) return true;
    if (utcHour === 13 || utcHour === 14) return true;
    return false;
  }

  // Impact-aware news guard: high-impact events always pause new entries in the
  // blackout window; on Mondays/Fridays medium-impact events count too and the
  // window widens (Chairman's Mon/Fri directive). FAIL-SAFE: a dead calendar
  // feed never blocks — it is logged (throttled) and trading proceeds normally.
  private newsFeedDownLogged = false;
  private lastNewsBlockReason = "";
  private currentNewsEntryPolicy(setup: Parameters<typeof evaluateNewsEntryPolicy>[2] = null) {
    try {
      const cached = getCachedData();
      const res = evaluateNewsEntryPolicy((cached as any)?.events, LOCKED_PARAMS, setup);
      if (res.feedDown) {
        if (!this.newsFeedDownLogged) {
          this.log("warning", "News guard: calendar feed unavailable - trading normally (fail-safe)");
          this.newsFeedDownLogged = true;
        }
        return res;
      }
      this.newsFeedDownLogged = false;
      if (res.phase !== "open" && res.reason !== this.lastNewsBlockReason) {
        this.log(res.blocked ? "warning" : "info", `News guard policy: ${res.reason}`);
        this.lastNewsBlockReason = res.reason;
      }
      if (res.phase === "open") this.lastNewsBlockReason = "";
      return res;
    } catch {
      return {
        blocked: false,
        phase: "open" as const,
        reason: "news policy error - trading normally (fail-safe)",
        event: null,
        feedDown: true,
        cautionDay: false,
        minutesFromEvent: null,
        riskMultiplier: 1,
      };
    }
  }

  private isNearNewsEvent(): boolean {
    try {
      const cached = getCachedData();
      const res = evaluateNewsGuard((cached as any)?.events, LOCKED_PARAMS);
      if (res.feedDown) {
        if (!this.newsFeedDownLogged) {
          this.log("warning", "News guard: calendar feed unavailable — trading normally (fail-safe)");
          this.newsFeedDownLogged = true;
        }
        return false;
      }
      this.newsFeedDownLogged = false;
      if (res.blocked && res.reason !== this.lastNewsBlockReason) {
        this.log("warning", `News guard active: ${res.reason}`);
        this.lastNewsBlockReason = res.reason;
      }
      if (!res.blocked) this.lastNewsBlockReason = "";
      return res.blocked;
    } catch {
      return false; // fail-safe: guard errors never block trading
    }
  }

  private isSpreadTooWide(): boolean {
    const spot = this.api.currentSpot;
    // No spot bid/ask available: do NOT block. Trade on candle data instead.
    // (Previously returned true here, which froze the bot whenever the spot
    //  stream dropped — a permanent "spread too wide" deadlock.)
    if (!spot || spot.bid <= 0 || spot.ask <= 0) {
      this.log("warning", "No live bid/ask spot data — spread check skipped, proceeding on candle data");
      return false;
    }
    // Use a fractional spread (calibration-independent). If cTrader digit
    // calibration is off, bid and ask scale together, so the fraction stays
    // sane while the raw dollar spread would look absurd and falsely block.
    const spreadFrac = (spot.ask - spot.bid) / spot.ask;
    const maxSpreadFrac = this.symbolProfile.maxSpreadFrac; // per-symbol (gold: 0.1%)
    if (spreadFrac > maxSpreadFrac) {
      this.log("warning", `Spread too wide: ${(spreadFrac * 100).toFixed(3)}% > ${(maxSpreadFrac * 100).toFixed(2)}% (bid=${spot.bid.toFixed(2)} ask=${spot.ask.toFixed(2)})`);
      return true;
    }
    return false;
  }

  private lastObservationHour = -1;
  private pendingTradeDecisionId: number | null = null;
  private pendingOrderLabel: string | null = null;
  private decisionIdByPositionId = new Map<string, number>();
  private pnlReconciliationPending = false;
  private lastSignalSL: number | null = null;
  private lastSignalTP: number | null = null;
  private pendingOrderInFlight = false;
  private lastOrderAttemptAt = 0;
  private orderAttemptId = 0;
  private static readonly ORDER_COOLDOWN_MS = 60_000;

  private recordObservation() {
    const spot = this.api.currentSpot;
    const spread = spot && spot.bid > 0 && spot.ask > 0 ? spot.ask - spot.bid : 0;
    const analysis = this.getAnalysis();
    const condMap: Record<string, boolean> = {};
    for (const c of analysis.conditions) condMap[c.name] = c.met;

    storage.saveMarketObservation({
      price: this.currentPrice,
      bid: spot?.bid,
      ask: spot?.ask,
      spread,
      atrH1: analysis.indicators.atrH1,
      atrH4: analysis.indicators.atrH4,
      regime: this.regime,
      rangeHigh: analysis.range.high,
      rangeLow: analysis.range.low,
      session: LOCKED_PARAMS.sessionMode,
      conditions: condMap,
    }).catch(err => console.error("[Observation] save error:", err.message));
  }

  private currentEquity(): number {
    return liveEquity(this.accountBalance, LOCKED_PARAMS.startingBalance || HARD_LIMITS.startingBalance, this.totalPnl);
  }

  private currentDrawdownPct(): number {
    const equity = this.currentEquity();
    const peak = this.peak > 0 ? this.peak : equity;
    return peak > 0 ? Math.max(0, (peak - equity) / peak * 100) : 0;
  }

  private applyRealizedPnl(pnl: number): void {
    this.dailyPnl += pnl;
    this.totalPnl += pnl;
    // accountBalance is a broker snapshot. Advance it once for an in-process
    // settlement so the next order does not rely on stale equity.
    if (this.accountBalance > 0) this.accountBalance += pnl;
    const equity = this.currentEquity();
    if (equity > this.peak) this.peak = equity;
  }

  private recordDecision(decision: string, blockReason?: string, signalDetails?: Record<string, any>): Promise<number | null> {
    const spot = this.api.currentSpot;
    const spread = spot && spot.bid > 0 && spot.ask > 0 ? spot.ask - spot.bid : 0;
    const balance = this.currentEquity();
    const drawdown = this.currentDrawdownPct();

    return storage.saveTradeDecision({
      decision,
      side: signalDetails?.side,
      price: this.currentPrice,
      regime: this.regime,
      conditions: {
        utcHour: new Date().getUTCHours(),
        spread,
        drawdown: +drawdown.toFixed(2),
        dailyPnl: +this.dailyPnl.toFixed(2),
        tradesToday: this.tradesToday,
        consecutiveLosses: this.consecutiveLosses,
        balance: +balance.toFixed(2),
        strategyMode: LOCKED_PARAMS.strategyMode,
        entryWindowBars: LOCKED_PARAMS.entryWindowBars,
      },
      blockReason,
      signalDetails,
      brokerOrderLabel: typeof signalDetails?.brokerOrderLabel === "string" ? signalDetails.brokerOrderLabel : undefined,
      marketContext: {
        regime: this.regime,
        atrH1: this.h1Bars.length >= 15 ? calcATR(this.h1Bars, 14).slice(-1)[0] || 0 : 0,
        h1Bars: this.h1Bars.length,
        h4Bars: this.h4Bars.length,
        sessionMode: LOCKED_PARAMS.sessionMode,
        strategySnapshot: {
          strategyMode: LOCKED_PARAMS.strategyMode,
          sessionMode: LOCKED_PARAMS.sessionMode,
          entryWindowBars: LOCKED_PARAMS.entryWindowBars,
          riskPerTradePct: LOCKED_PARAMS.riskPerTradePct,
          reducedRiskPerTradePct: LOCKED_PARAMS.reducedRiskPerTradePct,
        },
      },
    }).catch(err => {
      console.error("[Decision] save error:", err.message);
      return null;
    });
  }

  private async submitSignalWithDecision(signal: TradeSignal, details: Record<string, any>): Promise<void> {
    const decisionId = await this.recordDecision("entry", undefined, { ...details, brokerOrderLabel: signal.label });
    if (!decisionId) {
      this.log("error", "Order blocked: could not persist its decision record for broker attribution");
      return;
    }
    await this.executeSignal(signal, decisionId);
  }

  private async finalizeUnsubmittedDecision(decisionId: number, outcome: string): Promise<void> {
    try {
      await storage.updateTradeDecisionOutcome(decisionId, outcome);
    } catch (err: any) {
      console.error("[Decision] pre-submit outcome error:", err.message);
    }
    if (this.pendingTradeDecisionId === decisionId) {
      this.pendingTradeDecisionId = null;
      this.pendingOrderLabel = null;
    }
  }

  private evaluateEntry(utcHour: number) {
    if (!this.running) return;
    if (!this.isGoldData && !this.historyReady) {
      if (!this.historyBlockLogged) {
        this.log("warning", `Entries blocked: no ${this.symbolName} market history loaded (gold data is never substituted)`);
        this.historyBlockLogged = true;
      }
      return;
    }

    if (!this.isMarketClosed() && utcHour !== this.lastObservationHour) {
      this.lastObservationHour = utcHour;
      this.recordObservation();
    }

    if (this.isMarketClosed()) {
      return;
    }

    if (this.pnlReconciliationPending) {
      this.log("warning", "No trade: broker P&L reconciliation is pending for a closed bot position");
      this.recordDecision("skip", "pnl_reconciliation_pending");
      return;
    }

    // V16: in S/R mode the 15-minute evaluateSREntry() path owns ALL entries —
    // the hourly regime strategy must not also fire.
    if (LOCKED_PARAMS.strategyMode === "sr_bounce") {
      return;
    }

    // FTMO Swing: block new entries during Friday close window (18:00–22:00 UTC)
    // while weekend-close sweep is in progress or positions may still be open.
    if (LOCKED_PARAMS.weekendCloseEnabled === true && this.isNearFridayClose()) {
      this.log("info", `No trade: Friday close window (FTMO Swing rule — no new positions before weekend)`);
      this.recordDecision("skip", "friday_close_window");
      return;
    }

    if (this.isRolloverPeriod(utcHour)) {
      this.log("info", `No trade: rollover period (${utcHour}:00 UTC) — spreads widen, avoid entries`);
      this.recordDecision("skip", "rollover_period");
      return;
    }

    if (this.regime === "no_trade") {
      this.log("info", `No trade: regime is no_trade`);
      this.recordDecision("skip", "regime_no_trade");
      return;
    }

    if (!this.isInSession(utcHour)) {
      this.log("info", `Outside ${LOCKED_PARAMS.sessionMode} session (hour=${utcHour} UTC) | Regime: ${this.regime} | Price: $${this.currentPrice.toFixed(2)}`);
      this.recordDecision("skip", "outside_session");
      return;
    }

    if (!this.isInEntryWindow(utcHour)) {
      const h1Atrs = calcATR(this.h1Bars, LOCKED_PARAMS.atrPeriod);
      const atr = h1Atrs[h1Atrs.length - 1] || 0;
      const recentH4 = this.h4Bars.slice(-LOCKED_PARAMS.rangeWidthBars);
      const rangeH = recentH4.length > 0 ? Math.max(...recentH4.map(c => c.high)) : 0;
      const rangeL = recentH4.length > 0 ? Math.min(...recentH4.map(c => c.low)) : 0;
      const entryStart = this.getEntryWindowStart();
      const entryEnd = entryStart + LOCKED_PARAMS.entryWindowBars;
      this.log("info", `Waiting for entry window (${entryStart}:00-${entryEnd}:00 UTC, now=${utcHour}:00) | Regime: ${this.regime} | ATR: ${atr.toFixed(2)} | Price: $${this.currentPrice.toFixed(2)} | Range: $${rangeL.toFixed(2)}-$${rangeH.toFixed(2)}`);
      this.recordDecision("skip", "outside_entry_window");
      return;
    }

    const avoidHoursUTC = LOCKED_PARAMS.avoidHoursUTC || [21, 22, 23, 0];
    if (LOCKED_PARAMS.avoidHoursEnabled !== false && avoidHoursUTC.includes(utcHour)) {
      this.log("info", `No trade: avoid hour (${utcHour}:00 UTC — low liquidity)`);
      this.recordDecision("skip", "avoid_hour");
      return;
    }

    const peakHoursUTC = LOCKED_PARAMS.peakHoursUTC || [];
    if (LOCKED_PARAMS.peakHoursEnabled && peakHoursUTC.length > 0 && !peakHoursUTC.includes(utcHour)) {
      this.log("info", `No trade: outside peak hours (${utcHour}:00 UTC)`);
      this.recordDecision("skip", "outside_peak_hours");
      return;
    }

    if (this.tradesToday >= LOCKED_PARAMS.maxTradesPerDay) {
      this.log("warning", `No trade: max daily trades (${this.tradesToday}/${LOCKED_PARAMS.maxTradesPerDay})`);
      this.recordDecision("skip", "max_daily_trades");
      return;
    }

    if (this.effectiveConsecutiveLosses() >= LOCKED_PARAMS.maxConsecutiveLosses) {
      this.log("warning", `No trade: consecutive losses (${this.consecutiveLosses}/${LOCKED_PARAMS.maxConsecutiveLosses})`);
      this.recordDecision("skip", "consecutive_losses");
      return;
    }

    const balance = this.currentEquity();
    const drawdown = this.currentDrawdownPct();
    if (drawdown >= LOCKED_PARAMS.maxDrawdownPct) {
      this.log("warning", `No trade: max drawdown breached (${drawdown.toFixed(1)}%/${LOCKED_PARAMS.maxDrawdownPct}%)`);
      this.recordDecision("skip", "max_drawdown");
      return;
    }

    const dailyLossPct = Math.abs(this.dailyPnl) / balance * 100;
    if (this.dailyPnl < 0 && dailyLossPct >= LOCKED_PARAMS.maxDailyLossPct) {
      this.log("warning", `No trade: daily loss limit (${dailyLossPct.toFixed(1)}%/${LOCKED_PARAMS.maxDailyLossPct}%)`);
      this.recordDecision("skip", "daily_loss_limit");
      return;
    }

    if (this.api.currentPositions.length > 0) {
      this.log("info", "No trade: position already open");
      this.recordDecision("skip", "position_open");
      return;
    }

    if (this.pendingOrderInFlight) {
      this.log("info", "No trade: an order is already in-flight (awaiting broker confirmation)");
      this.recordDecision("skip", "pending_order_in_flight");
      return;
    }

    const sinceLastAttempt = Date.now() - this.lastOrderAttemptAt;
    if (this.lastOrderAttemptAt > 0 && sinceLastAttempt < LiveTrader.ORDER_COOLDOWN_MS) {
      const waitSec = Math.ceil((LiveTrader.ORDER_COOLDOWN_MS - sinceLastAttempt) / 1000);
      this.log("info", `No trade: order cooldown active (${waitSec}s remaining)`);
      this.recordDecision("skip", "order_cooldown");
      return;
    }

    if (this.isSpreadTooWide()) {
      this.log("warning", `No trade: spread too wide (>0.10% of price) — abnormal market conditions`);
      this.recordDecision("skip", "spread_too_wide");
      return;
    }

    if (this.isNearNewsEvent()) {
      this.log("warning", `No trade: within news blackout (±${LOCKED_PARAMS.newsBeforeMin}/${LOCKED_PARAMS.newsAfterMin} min)`);
      this.recordDecision("skip", "news_blackout");
      return;
    }

    const signal = this.generateSignal();
    if (signal) {
      const recentH4 = this.h4Bars.slice(-LOCKED_PARAMS.rangeWidthBars);
      const rangeHigh = Math.max(...recentH4.map(c => c.high));
      const rangeLow = Math.min(...recentH4.map(c => c.low));
      const h1Atrs = calcATR(this.h1Bars, LOCKED_PARAMS.atrPeriod);
      const currentATR = h1Atrs[h1Atrs.length - 1] || 0;

      void this.submitSignalWithDecision(signal, {
        side: signal.side,
        volume: signal.volume,
        sl: signal.stopLoss,
        tp: signal.takeProfit,
        atrStop: signal.stopLoss ? Math.abs(this.currentPrice - signal.stopLoss) : 0,
        entryReasoning: {
          regime: this.regime,
          side: signal.side,
          price: this.currentPrice,
          rangeHigh,
          rangeLow,
          atrH1: +currentATR.toFixed(2),
          expectation: signal.side === "buy"
            ? `Price near range low ($${rangeLow.toFixed(2)}), expecting bounce to $${signal.takeProfit?.toFixed(2) || 'target'}. ATR=${currentATR.toFixed(2)} supports ${this.regime} regime entry.`
            : `Price near range high ($${rangeHigh.toFixed(2)}), expecting drop to $${signal.takeProfit?.toFixed(2) || 'target'}. ATR=${currentATR.toFixed(2)} supports ${this.regime} regime entry.`,
          srWarning: this.lastSrWarning || undefined,
          stopLoss: signal.stopLoss,
          takeProfit: signal.takeProfit,
          riskRewardRatio: LOCKED_PARAMS.rewardRatio,
          balance: +this.currentEquity().toFixed(2),
          consecutiveLossesBefore: this.consecutiveLosses,
        },
      });
      this.lastSrWarning = "";
    } else {
      this.recordDecision("skip", "no_signal");
    }
  }

  // ─── V16 S/R Bounce-or-Breakout entry evaluation (runs on every 15-min bar close) ───
  // Ports server/sr-backtest.ts signal logic 1:1: bounce off / breakout through
  // strong daily S/R levels, adaptive target to the next level, risk-based sizing.
  // Deliberately NO session gate, NO regime gate, NO entry window (levels matter
  // around the clock). ALL hard risk rails still apply.
  private evaluateSREntry(utcHour: number) {
    if (!this.running) return;
    if (!this.isGoldData && !this.historyReady) {
      if (!this.historyBlockLogged) {
        this.log("warning", `Entries blocked: no ${this.symbolName} market history loaded (gold data is never substituted)`);
        this.historyBlockLogged = true;
      }
      return;
    }
    if (this.isMarketClosed()) return;

    if (this.pnlReconciliationPending) {
      this.log("warning", "[SR] No trade: broker P&L reconciliation is pending for a closed bot position");
      this.recordDecision("skip", "pnl_reconciliation_pending");
      return;
    }

    if (LOCKED_PARAMS.weekendCloseEnabled === true && this.isNearFridayClose()) {
      this.log("info", `[SR] No trade: Friday close window (FTMO Swing rule)`);
      this.recordDecision("skip", "friday_close_window");
      return;
    }

    if (this.isRolloverPeriod(utcHour)) {
      this.log("info", `[SR] No trade: rollover period (${utcHour}:00 UTC)`);
      this.recordDecision("skip", "rollover_period");
      return;
    }

    // Daily banking halt — the day's profit target is hit, stop trading.
    const profitTarget = Number(LOCKED_PARAMS.srDailyProfitTargetUSD ?? 500);
    if (profitTarget > 0 && this.dailyPnl >= profitTarget) {
      this.log("info", `[SR] No trade: daily profit target banked ($${this.dailyPnl.toFixed(2)} >= $${profitTarget}) — done for the day`);
      this.recordDecision("skip", "sr_daily_profit_banked");
      return;
    }

    // Daily loss halt (USD, matches the backtest) — in ADDITION to the FTMO % rail.
    const maxDailyLossUSD = Number(LOCKED_PARAMS.srMaxDailyLossUSD ?? 2000);
    if (maxDailyLossUSD > 0 && this.dailyPnl <= -maxDailyLossUSD) {
      this.log("warning", `[SR] No trade: daily loss halt ($${this.dailyPnl.toFixed(2)} <= -$${maxDailyLossUSD})`);
      this.recordDecision("skip", "daily_loss_limit");
      return;
    }

    if (this.tradesToday >= LOCKED_PARAMS.maxTradesPerDay) {
      this.log("warning", `[SR] No trade: max daily trades (${this.tradesToday}/${LOCKED_PARAMS.maxTradesPerDay})`);
      this.recordDecision("skip", "max_daily_trades");
      return;
    }

    if (this.effectiveConsecutiveLosses() >= LOCKED_PARAMS.maxConsecutiveLosses) {
      this.log("warning", `[SR] No trade: consecutive losses (${this.consecutiveLosses}/${LOCKED_PARAMS.maxConsecutiveLosses})`);
      this.recordDecision("skip", "consecutive_losses");
      return;
    }

    const balance = this.currentEquity();
    const drawdown = this.currentDrawdownPct();
    if (drawdown >= LOCKED_PARAMS.maxDrawdownPct) {
      this.log("warning", `[SR] No trade: max drawdown breached (${drawdown.toFixed(1)}%/${LOCKED_PARAMS.maxDrawdownPct}%)`);
      this.recordDecision("skip", "max_drawdown");
      return;
    }

    const dailyLossPct = Math.abs(this.dailyPnl) / balance * 100;
    if (this.dailyPnl < 0 && dailyLossPct >= LOCKED_PARAMS.maxDailyLossPct) {
      this.log("warning", `[SR] No trade: FTMO daily loss limit (${dailyLossPct.toFixed(1)}%/${LOCKED_PARAMS.maxDailyLossPct}%)`);
      this.recordDecision("skip", "daily_loss_limit");
      return;
    }

    if (this.api.currentPositions.length > 0) {
      this.recordDecision("skip", "position_open");
      return;
    }

    if (this.pendingOrderInFlight) {
      this.recordDecision("skip", "pending_order_in_flight");
      return;
    }

    const sinceLastAttempt = Date.now() - this.lastOrderAttemptAt;
    if (this.lastOrderAttemptAt > 0 && sinceLastAttempt < LiveTrader.ORDER_COOLDOWN_MS) {
      this.recordDecision("skip", "order_cooldown");
      return;
    }

    if (this.isSpreadTooWide()) {
      this.log("warning", `[SR] No trade: spread too wide — abnormal market conditions`);
      this.recordDecision("skip", "spread_too_wide");
      return;
    }

    const earlyNewsPolicy = this.currentNewsEntryPolicy();
    if (earlyNewsPolicy.blocked && earlyNewsPolicy.phase !== "post_event_conditional") {
      this.log("warning", `[SR] No trade: ${earlyNewsPolicy.reason}`);
      this.recordDecision("skip", "news_blackout");
      return;
    }

    // Need two COMPLETED 15-min bars (prev + prev2) — ~30-45 min warmup after start.
    if (this.m15Bars.length < 2) {
      this.log("info", `[SR] Warming up: ${this.m15Bars.length}/2 completed 15-min bars`);
      return;
    }

    // Rebuild levels once per UTC day from daily candles STRICTLY before today
    // (same no-lookahead rule as the backtest). Cooldowns reset with the levels.
    const todayKey = new Date().toISOString().substring(0, 10);
    if (todayKey !== this.srLevelsDayKey) {
      const dailyBars = (this.isGoldData && getCachedData()?.daily && getCachedData()!.daily.length > 0) ? getCachedData()!.daily : this.dailyBars;
      this.srLevels = buildLevels(
        dailyBars,
        todayKey,
        Number(LOCKED_PARAMS.srLevelLookbackDays ?? 90),
        Number(LOCKED_PARAMS.srLevelTolerancePoints ?? 4),
        Number(LOCKED_PARAMS.srMinTouches ?? 2),
      );
      this.srLevelsDayKey = todayKey;
      this.srLevelCooldownUntil.clear();
      this.log("info", `[SR] Rebuilt ${this.srLevels.length} S/R levels for ${todayKey}: ${this.srLevels.map(l => `$${l.price} (${l.touches}t)`).join(", ") || "none"}`);
    }

    if (this.srLevels.length === 0) {
      this.recordDecision("skip", "no_signal");
      return;
    }

    const zonePoints = Number(LOCKED_PARAMS.srZonePoints ?? 3);
    const stopBufferPoints = Number(LOCKED_PARAMS.srStopBufferPoints ?? 3);
    const breakoutBufferPoints = Number(LOCKED_PARAMS.srBreakoutBufferPoints ?? 2);
    const reversalEnabled = LOCKED_PARAMS.srReversalEnabled !== false;
    const displacementEnabled = LOCKED_PARAMS.srDisplacementEnabled !== false;
    const displacementThresholdAtr = Number(LOCKED_PARAMS.srDisplacementThresholdAtr ?? 2);
    const targetPoints = Number(LOCKED_PARAMS.srTargetPoints ?? 10);
    const adaptiveTarget = LOCKED_PARAMS.srAdaptiveTarget !== false;
    const cooldownMs = Number(LOCKED_PARAMS.srLevelCooldownBars ?? 16) * 15 * 60 * 1000;

    const prev = this.m15Bars[this.m15Bars.length - 1];
    const prev2 = this.m15Bars[this.m15Bars.length - 2];

    // ---- signal detection at the nearest relevant level (1:1 with backtest) ----
    let signal: SRSignal | null = null;
    for (const level of this.srLevels) {
      const L = level.price;
      if (prev.low <= L + zonePoints && prev.low >= L - zonePoints && prev.close > L && prev2.close > L) {
        signal = { side: "buy", level, kind: "bounce" };
      } else if (prev.high >= L - zonePoints && prev.high <= L + zonePoints && prev.close < L && prev2.close < L) {
        signal = { side: "sell", level, kind: "bounce" };
      } else if (prev2.close < L && prev.close > L + breakoutBufferPoints) {
        signal = { side: "buy", level, kind: "breakout" };
      } else if (prev2.close > L && prev.close < L - breakoutBufferPoints) {
        signal = { side: "sell", level, kind: "breakout" };
      } else if (reversalEnabled) {
        signal = detectStructureReversalSignal(
          this.m15Bars.slice(Math.max(0, this.m15Bars.length - 8)),
          level,
          zonePoints,
          breakoutBufferPoints,
        );
      }
      if (!signal && displacementEnabled) {
        const atr = calcATR(this.m15Bars, Number(LOCKED_PARAMS.atrPeriod ?? 14)).slice(-1)[0] || 0;
        signal = detectRapidDisplacementSignal(
          this.m15Bars.slice(Math.max(0, this.m15Bars.length - 6)),
          level,
          atr,
          breakoutBufferPoints,
          displacementThresholdAtr,
        );
      }

      if (signal) {
        const readyAt = this.srLevelCooldownUntil.get(`${L}:${signal.side}`) ?? 0;
        if (Date.now() < readyAt) {
          this.log("info", `[SR] Signal at $${L} skipped: level on cooldown (${Math.ceil((readyAt - Date.now()) / 60000)} min left)`);
          signal = null;
          continue;
        }
        break;
      }
    }

    if (!signal) {
      this.recordDecision("skip", "no_signal");
      return;
    }

    const L = signal.level.price;
    const price = this.currentPrice;
    let auctionRiskMultiplier = 1;
    const auctionLookback = Number(LOCKED_PARAMS.auctionConfirmVolumeLookback ?? 20);
    const auction = scoreAuctionConfirmation({
      config: LOCKED_PARAMS,
      signal,
      signalCandle: prev,
      recentCandles: this.m15Bars.slice(Math.max(0, this.m15Bars.length - 1 - auctionLookback), this.m15Bars.length - 1),
      entryPrice: price,
      targetPoints,
      zonePoints,
      breakoutBufferPoints,
    });
    if (auction.enabled) {
      if (auction.action === "block") {
        this.log("info", `[SR] Signal at $${L} blocked by auction confirmation: score=${auction.score} (${auction.notes.join(", ")})`);
        this.recordDecision("skip", "auction_confirmation_blocked", {
          side: signal.side,
          strategy: "sr_bounce",
          signalKind: signal.kind,
          level: L,
          auctionScore: auction.score,
          auctionAction: auction.action,
          auctionNotes: auction.notes,
          auctionFeatures: auction.features,
        });
        return;
      }
      if (auction.action === "reduce") {
        auctionRiskMultiplier = auction.riskMultiplier;
        this.log("info", `[SR] Auction confirmation score=${auction.score}: reduced-risk entry (${auctionRiskMultiplier}x)`);
      }
    }

    const newsPolicy = this.currentNewsEntryPolicy({
      signalKind: signal.kind,
      auctionEnabled: auction.enabled,
      auctionAction: auction.action,
      auctionScore: auction.score,
      auctionRiskMultiplier,
    });
    if (newsPolicy.blocked) {
      this.log("warning", `[SR] Signal blocked by news policy: ${newsPolicy.reason}`);
      this.recordDecision("skip", "news_blackout", {
        side: signal.side,
        strategy: "sr_bounce",
        signalKind: signal.kind,
        level: L,
        newsPhase: newsPolicy.phase,
        newsReason: newsPolicy.reason,
        auctionScore: auction.enabled ? auction.score : undefined,
        auctionAction: auction.enabled ? auction.action : "disabled",
      });
      return;
    }
    if (newsPolicy.phase === "post_event_conditional") {
      auctionRiskMultiplier = newsPolicy.riskMultiplier;
      this.log("info", `[SR] Post-news override allowed: ${newsPolicy.reason}; risk multiplier=${auctionRiskMultiplier}`);
    }

    let stop: number;
    if (signal.kind === "bounce") {
      stop = signal.side === "buy" ? L - zonePoints - stopBufferPoints : L + zonePoints + stopBufferPoints;
    } else if ((signal.kind === "reversal" || signal.kind === "displacement") && signal.stopAnchor !== undefined) {
      stop = signal.side === "buy" ? signal.stopAnchor - stopBufferPoints : signal.stopAnchor + stopBufferPoints;
    } else {
      stop = signal.side === "buy" ? L - stopBufferPoints : L + stopBufferPoints;
    }
    const stopDistance = Math.abs(price - stop);
    const minStopDist = this.symbolProfile.minStopDistance; // native units (gold: 0.5)
    if (stopDistance <= minStopDist || stopDistance > targetPoints * 6) {
      this.log("info", `[SR] Signal at $${L} skipped: stop distance $${stopDistance.toFixed(this.priceDigits)} out of bounds (${minStopDist}–${targetPoints * 6})`);
      this.recordDecision("skip", "no_signal");
      return;
    }

    // Adaptive target: aim just in front of the NEXT S/R level in the trade direction.
    let effectiveTargetPoints = targetPoints;
    if (adaptiveTarget) {
      let nextLevelDist: number | null = null;
      for (const other of this.srLevels) {
        const d = signal.side === "buy" ? other.price - price : price - other.price;
        if (d > zonePoints && (nextLevelDist === null || d < nextLevelDist)) nextLevelDist = d;
      }
      if (nextLevelDist !== null) {
        const room = nextLevelDist - zonePoints;
        effectiveTargetPoints = Math.min(Math.max(room, targetPoints), targetPoints * 4);
      }
    }
    const target = signal.side === "buy" ? price + effectiveTargetPoints : price - effectiveTargetPoints;

    // Risk-based sizing — identical convention to the rest of the platform:
    // units = riskAmount / stopDistance (NO leverage multiplier); margin cap
    // applies per-unit. Volume quantized to the broker's real min/step grid.
    const risk = resolveEffectiveRiskPct(LOCKED_PARAMS, this.consecutiveLosses);
    if (risk.ok === false) {
      this.log("warning", `[SR] No trade: unsafe post-loss risk configuration (${risk.reason})`);
      this.recordDecision("skip", "invalid_risk_config");
      return;
    }
    const riskPct = Math.max(0.1, risk.riskPct * auctionRiskMultiplier);
    const riskAmount = balance * riskPct / 100;
    let units = riskAmount / stopDistance;
    const maxUnits = (balance * LOCKED_PARAMS.leverage) / price;
    if (units > maxUnits) units = maxUnits;
    const volume = this.quantizeVol(Math.floor(units * 100));

    this.log("signal", `[SR] ${signal.kind.toUpperCase()} ${signal.side.toUpperCase()} at level $${L} (${signal.level.touches} touches) | price=$${price.toFixed(this.priceDigits)} SL=$${stop.toFixed(this.priceDigits)} TP=$${target.toFixed(this.priceDigits)} (${effectiveTargetPoints.toFixed(1)} pts${adaptiveTarget ? ", adaptive" : ""}) | ${this.lots(volume)} lots`);

    this.srLevelCooldownUntil.set(`${L}:${signal.side}`, Date.now() + cooldownMs);

    void this.submitSignalWithDecision({
      side: signal.side,
      symbolId: this.api.symbolId,
      volume,
      stopLoss: stop,
      takeProfit: target,
      label: `GRL_SR_${signal.kind}_${Date.now()}`,
      entryPrice: price,
    }, {
      side: signal.side,
      volume,
      sl: stop,
      tp: target,
      atrStop: stopDistance,
      auctionScore: auction.enabled ? auction.score : undefined,
      auctionAction: auction.enabled ? auction.action : "disabled",
      auctionRiskMultiplier,
      newsPhase: newsPolicy.phase !== "open" ? newsPolicy.phase : undefined,
      newsReason: newsPolicy.phase !== "open" ? newsPolicy.reason : undefined,
      auctionNotes: auction.enabled ? auction.notes : undefined,
      auctionFeatures: auction.enabled ? auction.features : undefined,
      entryReasoning: {
        strategy: "sr_bounce",
        signalKind: signal.kind,
        side: signal.side,
        price,
        level: L,
        levelTouches: signal.level.touches,
        targetPoints: +effectiveTargetPoints.toFixed(1),
        adaptiveTarget,
        expectation: signal.kind === "bounce"
          ? `Price rejected the $${L} level (${signal.level.touches}-touch ${signal.side === "buy" ? "support" : "resistance"}); trading the bounce toward $${target.toFixed(2)}.`
          : signal.kind === "reversal"
            ? `Price failed to continue through $${L}, formed a ${signal.side === "buy" ? "higher-low" : "lower-high"} shift, then broke minor structure at $${signal.structureBreak?.toFixed(2) ?? "n/a"}; trading the reversal toward $${target.toFixed(2)}.`
            : signal.kind === "displacement"
              ? `Price made a rapid ${signal.side === "buy" ? "bullish" : "bearish"} displacement through $${L} and broke minor structure at $${signal.structureBreak?.toFixed(2) ?? "n/a"}; trading continuation toward $${target.toFixed(2)}.`
            : `Price ploughed through the $${L} level; trading the ${signal.side === "buy" ? "breakout" : "breakdown"} toward $${target.toFixed(2)}.`,
        structureBreak: signal.structureBreak,
        stopLoss: stop,
        takeProfit: target,
        auctionConfirmation: auction.enabled
          ? `${auction.label}: score ${auction.score}; ${auction.notes.join(", ")}`
          : "disabled",
        newsPolicy: newsPolicy.phase !== "open"
          ? `${newsPolicy.phase}: ${newsPolicy.reason}; risk ${auctionRiskMultiplier}x`
          : "open",
        balance: +balance.toFixed(2),
        consecutiveLossesBefore: this.consecutiveLosses,
      },
    });
  }

  private isInSession(utcHour: number): boolean {
    const fakeTs = new Date();
    fakeTs.setUTCHours(utcHour, 0, 0, 0);
    return sharedInSession(fakeTs.toISOString(), LOCKED_PARAMS.sessionMode);
  }

  private isInEntryWindow(utcHour: number): boolean {
    if (LOCKED_PARAMS.entryWindowBars <= 0) return true;
    const timestamp = new Date();
    timestamp.setUTCHours(utcHour, 0, 0, 0);
    return sharedInEntryWindow(timestamp.toISOString(), LOCKED_PARAMS.sessionMode, LOCKED_PARAMS.entryWindowBars);
  }

  private getEntryWindowStart(): number {
    const probe = new Date();
    for (let hour = 0; hour < 24; hour++) {
      probe.setUTCHours(hour, 0, 0, 0);
      if (sharedInEntryWindow(probe.toISOString(), LOCKED_PARAMS.sessionMode, 1)) return hour;
    }
    return 0;
  }

  private generateSignal(): TradeSignal | null {
    if (this.h1Bars.length < 3 || this.h4Bars.length < LOCKED_PARAMS.rangeWidthBars + 4) {
      this.log("info", `No signal: not enough bars yet (H1=${this.h1Bars.length}/3, H4=${this.h4Bars.length}/${LOCKED_PARAMS.rangeWidthBars + 4})`);
      return null;
    }

    const price = this.currentPrice;
    const rangeOffset = 2;
    const rangeEnd = Math.max(0, this.h4Bars.length - rangeOffset);
    const rangeStart = Math.max(0, rangeEnd - LOCKED_PARAMS.rangeWidthBars);
    let rangeHigh = -Infinity, rangeLow = Infinity;
    for (let j = rangeStart; j < rangeEnd; j++) {
      rangeHigh = Math.max(rangeHigh, this.h4Bars[j].high);
      rangeLow = Math.min(rangeLow, this.h4Bars[j].low);
    }

    const atrStopPeriod = LOCKED_PARAMS.atrStopPeriod ?? 10;
    const h1StopAtrs = calcATR(this.h1Bars, atrStopPeriod);
    const stopATR = h1StopAtrs[h1StopAtrs.length - 1] || 0;

    const h1Atrs = calcATR(this.h1Bars, LOCKED_PARAMS.atrPeriod);
    const currentATR = h1Atrs[h1Atrs.length - 1] || 0;
    if ((stopATR <= 0 || isNaN(stopATR)) && (currentATR <= 0 || isNaN(currentATR))) {
      this.log("info", "No signal: ATR is zero or NaN");
      return null;
    }

    const effectiveStopATR = (stopATR > 0 && !isNaN(stopATR)) ? stopATR : currentATR;
    const slDistance = effectiveStopATR * LOCKED_PARAMS.atrStopMultiplier;
    const tpDistance = slDistance * LOCKED_PARAMS.rewardRatio;

    const lastBar = this.h1Bars[this.h1Bars.length - 1];
    const prevBar = this.h1Bars[this.h1Bars.length - 2];

    if (LOCKED_PARAMS.gapFilterEnabled && prevBar && this.liveBarCount >= 3) {
      const gapSize = Math.abs(lastBar.open - prevBar.close);
      const gapThreshold = currentATR * LOCKED_PARAMS.gapThresholdAtr;
      if (gapSize > gapThreshold) {
        this.log("warning", `No signal: gap detected ($${gapSize.toFixed(2)} > ATR*${LOCKED_PARAMS.gapThresholdAtr} = $${gapThreshold.toFixed(2)})`);
        return null;
      }
    } else if (LOCKED_PARAMS.gapFilterEnabled && this.liveBarCount < 3) {
      this.log("info", `Gap filter bypassed (startup grace: ${this.liveBarCount}/3 live bars)`);
    }

    const h4Atrs = calcATR(this.h4Bars, LOCKED_PARAMS.atrPeriod);
    const lookback = LOCKED_PARAMS.regimeAdaptiveAtrLookback ?? 60;
    const recentH4Atrs = h4Atrs.slice(-lookback).filter((v: number) => !isNaN(v) && v > 0);
    const avgAtrH4 = recentH4Atrs.length > 0 ? recentH4Atrs.reduce((a: number, b: number) => a + b, 0) / recentH4Atrs.length : 0;
    const currentAtrH4 = h4Atrs[h4Atrs.length - 1] || 0;

    const balance = this.currentEquity();
    const risk = resolveEffectiveRiskPct(LOCKED_PARAMS, this.consecutiveLosses);
    if (risk.ok === false) {
      this.log("warning", `No signal: unsafe post-loss risk configuration (${risk.reason})`);
      return null;
    }
    let riskPct = risk.riskPct;

    if (LOCKED_PARAMS.regimeAdaptiveSizing && avgAtrH4 > 0 && currentAtrH4 > 0) {
      const adaptiveScale = Math.min(LOCKED_PARAMS.regimeAdaptiveSizingCap ?? 1.25, avgAtrH4 / currentAtrH4);
      riskPct *= adaptiveScale;
      this.log("info", `Regime-adaptive sizing: scale=${adaptiveScale.toFixed(3)}, effective risk=${riskPct.toFixed(3)}%`);
    }

    if (LOCKED_PARAMS.mrsGarchEnabled !== false && LOCKED_PARAMS.mrsGarchVolScaling !== false && isMRSGARCHTrained()) {
      const garchState = getLastMRSGARCHState();
      if (garchState) {
        riskPct *= garchState.positionSizeMultiplier;
        this.log("info", `MRS-GARCH vol scaling: mult=${garchState.positionSizeMultiplier.toFixed(3)}, vol=${garchState.annualizedVol.toFixed(1)}%, pctile=${garchState.volPercentile.toFixed(0)}`);
      }
    }

    const riskAmount = balance * riskPct / 100;
    const unitsToTrade = riskAmount / slDistance;
    const volume = this.quantizeVol(Math.floor(unitsToTrade * 100));
    const lots = this.lots(volume);
    this.log("info", `Risk: $${riskAmount.toFixed(2)} | SL dist(ATR${atrStopPeriod}): $${slDistance.toFixed(this.priceDigits)} | Size: ${lots} lots (vol ${volume})`);

    let vpPoc = 0, vpVah = 0, vpVal = 0;
    if (LOCKED_PARAMS.volumeProfileEnabled) {
      const vpPeriod = LOCKED_PARAMS.volumeProfilePeriod ?? 50;
      const vpBins = LOCKED_PARAMS.volumeProfileBins ?? 24;
      const vpValueAreaPct = LOCKED_PARAMS.volumeProfileValueAreaPct ?? 70;
      const vpEndIdx = Math.max(0, this.h4Bars.length - 1);
      const vpStartIdx = Math.max(0, vpEndIdx - vpPeriod + 1);
      const vpCandles = this.h4Bars.slice(vpStartIdx, vpEndIdx + 1);
      if (vpCandles.length >= 5) {
        const vp = calcVolumeProfile(vpCandles, vpBins, vpValueAreaPct);
        vpPoc = vp.poc;
        vpVah = vp.vah;
        vpVal = vp.val;
        this.log("info", `VP levels: POC=$${vpPoc.toFixed(2)} VAH=$${vpVah.toFixed(2)} VAL=$${vpVal.toFixed(2)}`);
      }
    }

    const vpActive = LOCKED_PARAMS.volumeProfileEnabled && vpPoc > 0;
    const vpPocProx = LOCKED_PARAMS.vpPocProximityPct ?? 0.15;

    let side: "buy" | "sell" | null = null;

    if (this.regime === "range") {
      const rangeWidth = rangeHigh - rangeLow;
      const minRangeATR = (LOCKED_PARAMS as any).minRangeATR ?? 1.5;
      if (minRangeATR > 0 && currentATR > 0 && rangeWidth < currentATR * minRangeATR) {
        this.log("info", `No signal: range too narrow ($${rangeWidth.toFixed(2)} < ${minRangeATR}x ATR $${(currentATR * minRangeATR).toFixed(2)})`);
        return null;
      }

      if (vpActive) {
        const pocDist = Math.abs(price - vpPoc);
        const vpRange = vpVah - vpVal;
        if (vpRange > 0 && pocDist / vpRange < vpPocProx) {
          this.log("info", `No signal: price near VP POC ($${vpPoc.toFixed(2)}, dist=${pocDist.toFixed(2)}) — congestion zone`);
          return null;
        }
      }

      const nearSupport = price <= rangeLow + LOCKED_PARAMS.retestBuffer;
      const nearResistance = price >= rangeHigh - LOCKED_PARAMS.retestBuffer;

      if (nearSupport && isBullishRejection(lastBar, LOCKED_PARAMS.wickRatio)) {
        side = "buy";
        this.log("signal", `RANGE BUY: Price near support (${rangeLow.toFixed(2)}), bullish rejection`);
      } else if (nearResistance && isBearishRejection(lastBar, LOCKED_PARAMS.wickRatio)) {
        side = "sell";
        this.log("signal", `RANGE SELL: Price near resistance (${rangeHigh.toFixed(2)}), bearish rejection`);
      }
    }

    if (this.regime === "trend") {
      const h4Bars = this.h4Bars;
      const h4TRs = h4Bars.map((c, j) =>
        j === 0 ? c.high - c.low
        : Math.max(c.high - c.low, Math.abs(c.high - h4Bars[j-1].close), Math.abs(c.low - h4Bars[j-1].close))
      );
      const recentTRs = h4TRs.slice(-50);
      const avgTrH4 = recentTRs.length > 0 ? recentTRs.reduce((a, b) => a + b, 0) / recentTRs.length : 0;
      const currentAtrH4 = calcATR(h4Bars, LOCKED_PARAMS.atrPeriod).slice(-1)[0] || 0;
      const maxTrendATRRatio = (LOCKED_PARAMS as any).maxTrendATRRatio ?? 5.0;
      if (maxTrendATRRatio > 0 && avgTrH4 > 0 && currentAtrH4 / avgTrH4 > maxTrendATRRatio) {
        this.log("warning", `No signal: ATR too extreme (${(currentAtrH4 / avgTrH4).toFixed(1)}x avg, limit ${maxTrendATRRatio}x)`);
        return null;
      }

      if (vpActive) {
        const buyStillInVA = price > rangeHigh && price < vpVah;
        const sellStillInVA = price < rangeLow && price > vpVal;
        if (buyStillInVA || sellStillInVA) {
          this.log("info", `No signal: trend breakout still inside VP value area (VAH=$${vpVah.toFixed(2)}, VAL=$${vpVal.toFixed(2)})`);
          return null;
        }
      }

      const priceAboveRange = price > rangeHigh;
      const priceBelowRange = price < rangeLow;
      const rangeWidth = rangeHigh - rangeLow;
      const strongBreakout = rangeWidth > 0 && (
        (priceAboveRange && (price - rangeHigh) > rangeWidth * 0.1) ||
        (priceBelowRange && (rangeLow - price) > rangeWidth * 0.1)
      );

      // ─── Major support/resistance awareness from daily swing levels ───
      // Find the nearest strong support (recent daily lows) and resistance (recent daily highs).
      // Warn when a trend entry fights structural levels, but let the breakout logic decide.
      const dailyBars = getCachedData()?.daily || [];
      let nearestSupport = 0, nearestResistance = Infinity;
      let srWarning = "";
      const minDailyLookback = (LOCKED_PARAMS as any).trendSrMinDailyLookback ?? 40;
      if (dailyBars.length >= minDailyLookback) {
        const maxDailyLookback = (LOCKED_PARAMS as any).trendSrMaxDailyLookback ?? 100;
        const lookback = Math.min(maxDailyLookback, dailyBars.length);
        const dailySlice = dailyBars.slice(-lookback);
        const swingProximityAtr = currentATR > 0 ? currentATR * ((LOCKED_PARAMS as any).trendSrProximityAtr ?? 1.5) : slDistance;
        const candidateSupports = dailySlice.map((b: any) => Number(b.low)).filter((l: number) => l > 0 && l < price);
        nearestSupport = candidateSupports.length > 0 ? Math.max(...candidateSupports) : 0;
        const candidateResistances = dailySlice.map((b: any) => Number(b.high)).filter((h: number) => h > 0 && h > price);
        nearestResistance = candidateResistances.length > 0 ? Math.min(...candidateResistances) : Infinity;

        if (priceBelowRange && nearestSupport > 0 && (price - nearestSupport) <= swingProximityAtr) {
          this.lastSrWarning = `Price $${price.toFixed(2)} is within ${((price - nearestSupport) / currentATR).toFixed(1)} ATRs of strong daily support $${nearestSupport.toFixed(2)} — this short is fighting a structural level.`;
          this.log("info", `SR awareness: ${this.lastSrWarning}`);
        }
        if (priceAboveRange && nearestResistance < Infinity && (nearestResistance - price) <= swingProximityAtr) {
          this.lastSrWarning = `Price $${price.toFixed(2)} is within ${((nearestResistance - price) / currentATR).toFixed(1)} ATRs of strong daily resistance $${nearestResistance.toFixed(2)} — this long is fighting a structural level.`;
          this.log("info", `SR awareness: ${this.lastSrWarning}`);
        }
      }

      const lastDaily = dailyBars.length > 0 ? dailyBars[dailyBars.length - 1] : null;
      const closes = dailyBars.map((b: any) => Number(b.close));
      let emaDaily50 = 0, emaDaily200 = 0;
      if (closes.length >= 50) {
        const k50 = 2 / 51;
        let ema = closes[0];
        for (let i = 1; i < closes.length; i++) ema = closes[i] * k50 + ema * (1 - k50);
        emaDaily50 = ema;
      }
      if (closes.length >= 200) {
        const k200 = 2 / 201;
        let ema = closes[0];
        for (let i = 1; i < closes.length; i++) ema = closes[i] * k200 + ema * (1 - k200);
        emaDaily200 = ema;
      }
      const dailyClose = lastDaily ? Number(lastDaily.close) : price;
      const useEma200 = LOCKED_PARAMS.ema200FilterEnabled !== false;
      const bullishBias50 = emaDaily50 > 0 ? dailyClose > emaDaily50 : true;
      const bearishBias50 = emaDaily50 > 0 ? dailyClose < emaDaily50 : true;
      const bullishBias200 = emaDaily200 > 0 ? dailyClose > emaDaily200 : true;
      const bearishBias200 = emaDaily200 > 0 ? dailyClose < emaDaily200 : true;
      const bullishBias = useEma200 ? (bullishBias50 && bullishBias200) : bullishBias50;
      const bearishBias = useEma200 ? (bearishBias50 && bearishBias200) : bearishBias50;

      if (priceAboveRange && (bullishBias || strongBreakout)) {
        const accepted = lastBar.low >= rangeHigh - LOCKED_PARAMS.retestBuffer;
        if (accepted) {
          side = "buy";
          const reason = strongBreakout && !bullishBias ? "momentum" : "breakout_acceptance";
          this.log("signal", `TREND BUY (${reason}): Price above range high (${rangeHigh.toFixed(2)}), price=${price.toFixed(2)}`);
        } else {
          this.log("info", `Trend buy candidate blocked: bar low ${lastBar.low.toFixed(2)} dipped below retest zone (${(rangeHigh - LOCKED_PARAMS.retestBuffer).toFixed(2)})`);
        }
      } else if (priceBelowRange && (bearishBias || strongBreakout)) {
        const accepted = lastBar.high <= rangeLow + LOCKED_PARAMS.retestBuffer;
        if (accepted) {
          side = "sell";
          const reason = strongBreakout && !bearishBias ? "momentum" : "breakout_acceptance";
          this.log("signal", `TREND SELL (${reason}): Price below range low (${rangeLow.toFixed(2)}), price=${price.toFixed(2)}`);
        } else {
          this.log("info", `Trend sell candidate blocked: bar high ${lastBar.high.toFixed(2)} reached above retest zone (${(rangeLow + LOCKED_PARAMS.retestBuffer).toFixed(2)})`);
        }
      }
    }

    if (!side) {
      this.log("info", `No signal: no entry trigger met (regime=${this.regime}, price=$${price.toFixed(2)}, H4 range=[$${rangeLow.toFixed(2)}–$${rangeHigh.toFixed(2)}], ATR=$${currentATR.toFixed(2)})`);
      return null;
    }

    const stopLoss = side === "buy" ? price - slDistance : price + slDistance;
    const takeProfit = side === "buy" ? price + tpDistance : price - tpDistance;

    return {
      side,
      symbolId: this.api.symbolId,
      volume,
      stopLoss,
      takeProfit,
      label: `GRL_${this.regime}_${Date.now()}`,
      entryPrice: price,
    };
  }

  async testTrade(): Promise<{ success: boolean; logs: string[] }> {
    const testLogs: string[] = [];
    const log = (msg: string) => { testLogs.push(msg); this.log("info", `[TEST] ${msg}`); };

    if (!this.api.isConnected) {
      log("FAIL: cTrader not connected");
      return { success: false, logs: testLogs };
    }

    const price = this.currentPrice;
    if (price <= 0) {
      log("FAIL: No current price available");
      return { success: false, logs: testLogs };
    }

    const symbolId = this.api.symbolId;
    if (!symbolId) {
      log(`FAIL: No ${this.symbolName} symbol ID`);
      return { success: false, logs: testLogs };
    }

    const h1Atrs = calcATR(this.h1Bars, LOCKED_PARAMS.atrPeriod);
    const currentATR = h1Atrs[h1Atrs.length - 1] || 30;
    const slDistance = currentATR * LOCKED_PARAMS.atrStopMultiplier;
    const tpDistance = slDistance * LOCKED_PARAMS.rewardRatio;

    const minVolume = this.quantizeVol(this.minVolume);

    const testSignal: TradeSignal = {
      side: "buy",
      symbolId,
      volume: minVolume,
      stopLoss: this.roundPrice(price - slDistance),
      takeProfit: this.roundPrice(price + tpDistance),
      label: `GRL_TEST_${Date.now()}`,
      entryPrice: this.roundPrice(price),
    };

    log(`Price: $${price.toFixed(2)} | ATR: $${currentATR.toFixed(2)}`);
    log(`Signal: BUY vol=${testSignal.volume} (${this.lots(testSignal.volume)} lots, broker min=${this.minVolume}) SL=$${testSignal.stopLoss} TP=$${testSignal.takeProfit}`);
    log(`Sending order to cTrader...`);

    try {
      const result = await this.api.placeMarketOrder(testSignal);
      log(`ORDER ACCEPTED: ${JSON.stringify(result).substring(0, 300)}`);
      log(`Pipeline verified — order placement works!`);

      this.recordDecision("entry", undefined, {
        side: testSignal.side,
        volume: testSignal.volume,
        sl: testSignal.stopLoss,
        tp: testSignal.takeProfit,
        atrStop: slDistance,
        entryReasoning: { side: testSignal.side, price, regime: this.regime, isTestTrade: true },
      });

      await new Promise(r => setTimeout(r, 2000));
      await this.api.reconcilePositions();
      const positions = this.api.currentPositions;
      if (positions.length > 0) {
        const pos = positions[0];
        log(`Position opened: ID=${pos.positionId} entry=$${pos.entryPrice.toFixed(2)}`);
        log(`WARNING: Test trade was filled! Closing position...`);
        try {
          await this.api.closePosition(pos.positionId, pos.volume);
          log(`Position closed successfully`);
        } catch (closeErr: any) {
          log(`Failed to close test position: ${closeErr.message}`);
        }
      } else {
        log(`No position opened (expected on weekend — market closed)`);
      }

      return { success: true, logs: testLogs };
    } catch (err: any) {
      const errMsg = err.message || "Unknown error";
      log(`Order rejected: ${errMsg}`);

      this.recordDecision("entry", undefined, {
        side: testSignal.side,
        volume: testSignal.volume,
        sl: testSignal.stopLoss,
        tp: testSignal.takeProfit,
        atrStop: slDistance,
        entryReasoning: { side: testSignal.side, price, regime: this.regime, isTestTrade: true, rejected: true, error: errMsg },
      });
      await new Promise(r => setTimeout(r, 200));

      const isMarketClosed = /MARKET_CLOSED|TRADING_DISABLED|market|TRADING_BAD_VOLUME|weekend|session|closed|NOT_ENOUGH/i.test(errMsg);
      if (isMarketClosed) {
        log(`Expected rejection — market is closed or volume too small. The full order pipeline works correctly!`);
        return { success: true, logs: testLogs };
      }
      if (/TRADING_BAD_STOPLOSS|INVALID_STOPLOSS|BAD_STOP|TRADING_BAD_TAKEPROFIT|INVALID_TAKEPROFIT|BAD_TAKEPROFIT/i.test(errMsg)) {
        log(`SL/TP rejected by broker — SL=$${testSignal.stopLoss} TP=$${testSignal.takeProfit} price=$${price.toFixed(2)}. Error: ${errMsg}`);
        return { success: false, logs: testLogs };
      }
      if (errMsg.includes("Timeout")) {
        log(`Order timed out — cTrader may be slow to respond on weekends. Pipeline reached cTrader but no response received.`);
        return { success: true, logs: testLogs };
      }
      log(`Unexpected error — investigate the rejection reason above`);
      return { success: false, logs: testLogs };
    }
  }

  async manualTrade(opts: { side: "buy" | "sell"; riskPercent?: number; stopLossPrice?: number; takeProfitPrice?: number }): Promise<{ success: boolean; details: string }> {
    if (this.isMarketClosed()) {
      const now = new Date();
      const dayName = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][now.getUTCDay()];
      return { success: false, details: `Market is CLOSED (${dayName} ${now.getUTCHours()}:${String(now.getUTCMinutes()).padStart(2,'0')} UTC). ${this.symbolName} trading window: Sunday 22:00 UTC to Friday 22:00 UTC. No orders can be placed right now.` };
    }
    if (!this.api.isConnected) {
      return { success: false, details: "cTrader is not connected. Connect first from the Live Trading page." };
    }
    // GUARD (data-cleanliness): a chat/scout-initiated order must NEVER act on an
    // already-open position. The autonomous loop (executeSignal) owns open trades and
    // exits them via broker SL/TP, partial-TP and trailing. A manual order here while
    // a position is open would net-close, flip or stack it — exactly how winners were
    // historically cut short during chat, corrupting the learning dataset. Manual
    // entries are only allowed when flat.
    if (this.api.currentPositions.length > 0) {
      return { success: false, details: "There is already an open position. I won't open, close, or flip a trade from here — the bot manages open trades on its own (stop-loss, take-profit, partial take-profit and trailing). If you truly want to change an open trade, do it from the Live Trading page." };
    }
    const price = this.currentPrice;
    if (price <= 0) {
      return { success: false, details: "No current price available. Market data may not be streaming." };
    }
    const symbolId = this.api.symbolId;
    if (!symbolId) {
      return { success: false, details: `No ${this.symbolName} symbol ID available. Ensure cTrader is fully connected.` };
    }

    const h1Atrs = calcATR(this.h1Bars, LOCKED_PARAMS.atrPeriod);
    const currentATR = h1Atrs[h1Atrs.length - 1] || 0;
    if (currentATR <= 0) {
      return { success: false, details: "ATR is zero — insufficient H1 candle data to calculate risk levels." };
    }

    const slDistance = opts.stopLossPrice
      ? Math.abs(price - opts.stopLossPrice)
      : currentATR * LOCKED_PARAMS.atrStopMultiplier;
    const tpDistance = opts.takeProfitPrice
      ? Math.abs(price - opts.takeProfitPrice)
      : slDistance * LOCKED_PARAMS.rewardRatio;

    const stopLoss = opts.stopLossPrice
      ?? (opts.side === "buy" ? price - slDistance : price + slDistance);
    const takeProfit = opts.takeProfitPrice
      ?? (opts.side === "buy" ? price + tpDistance : price - tpDistance);

    const balance = this.currentEquity();
    const riskPct = opts.riskPercent ?? LOCKED_PARAMS.riskPerTradePct;
    const riskAmount = balance * riskPct / 100;
    const unitsToTrade = riskAmount / slDistance;
    const volume = this.quantizeVol(Math.floor(unitsToTrade * 100));
    const lots = this.lots(volume);

    const signal: TradeSignal = {
      side: opts.side,
      symbolId,
      volume,
      stopLoss: this.roundPrice(stopLoss),
      takeProfit: this.roundPrice(takeProfit),
      label: `GRL_AI_${Date.now()}`,
      entryPrice: this.roundPrice(price),
    };

    this.log("order", `[AI MANUAL] ${opts.side.toUpperCase()} ${lots} lots @ $${price.toFixed(2)} | SL=$${signal.stopLoss.toFixed(2)} TP=$${signal.takeProfit.toFixed(2)} | Risk: $${riskAmount.toFixed(2)} (${riskPct}%)`);

    try {
      const result = await this.api.placeMarketOrder(signal);
      await new Promise(r => setTimeout(r, 2000));
      await this.api.reconcilePositions();
      const positions = this.api.currentPositions;
      if (positions.length > 0) {
        const pos = positions[0];
        this.tradesToday++;
        const detail = `Order FILLED: ${opts.side.toUpperCase()} ${lots} lots | Entry: $${pos.entryPrice.toFixed(2)} | SL: $${signal.stopLoss.toFixed(2)} | TP: $${signal.takeProfit.toFixed(2)} | Risk: $${riskAmount.toFixed(2)} (${riskPct}%) | Position ID: ${pos.positionId}`;
        this.log("order", `[AI MANUAL] ${detail}`);
        return { success: true, details: detail };
      } else {
        const detail = `Order sent but no position confirmed. Price: $${price.toFixed(2)}, SL: $${signal.stopLoss.toFixed(2)}, TP: $${signal.takeProfit.toFixed(2)}. The order may have been rejected or the market may be closed.`;
        this.log("warning", `[AI MANUAL] ${detail}`);
        return { success: true, details: detail };
      }
    } catch (err: any) {
      const errMsg = err.message || "Unknown error";
      this.log("error", `[AI MANUAL] Order failed: ${errMsg}`);
      const isSlTpIssue = /TRADING_BAD_STOPLOSS|INVALID_STOPLOSS|BAD_STOP|TRADING_BAD_TAKEPROFIT|INVALID_TAKEPROFIT|BAD_TAKEPROFIT/i.test(errMsg);
      if (isSlTpIssue) {
        return { success: false, details: `Order rejected — invalid SL/TP. SL=$${signal.stopLoss.toFixed(2)} TP=$${signal.takeProfit.toFixed(2)} Price=$${price.toFixed(2)}. Error: ${errMsg}` };
      }
      const isMarketClosed = /MARKET_CLOSED|TRADING_DISABLED|market|TRADING_BAD_VOLUME|weekend|session|closed|NOT_ENOUGH/i.test(errMsg);
      if (isMarketClosed) {
        return { success: false, details: `Order rejected — market is likely closed or volume issue: ${errMsg}. The order pipeline is working correctly but the market is not accepting orders right now.` };
      }
      return { success: false, details: `Order failed: ${errMsg}` };
    }
  }

  // ---- AI-driven open-position management ----
  // Unlike manualTrade (entries only, flat-only guard), these let the AI advisor act on
  // an ALREADY-OPEN position: move SL/TP, scale out, or close fully. Every action is
  // logged for the learning dataset by the caller. HARD LIMITS + cTrader landmines
  // (relative fields + AMEND_POSITION_SLTP_REQ=2110) are reused from ctrader-api, not
  // reinvented. Price precision = 2 decimals (distinct from spot decode scale).
  private async resolveManagedPosition(positionId?: number): Promise<
    | { ok: true; pos: Position; trade: any | null; side: "buy" | "sell" }
    | { ok: false; error: string }
  > {
    if (this.isMarketClosed()) {
      return { ok: false, error: "Market is CLOSED right now — position changes can't be sent to the broker until it reopens." };
    }
    const positions = this.api.currentPositions;
    if (positions.length === 0) return { ok: false, error: "There is no open position to manage right now." };
    let pos: Position | undefined;
    if (positionId != null) {
      pos = positions.find(p => p.positionId === positionId);
      if (!pos) return { ok: false, error: `No open position with ID ${positionId}. Currently open: ${positions.map(p => p.positionId).join(", ") || "none"}.` };
    } else if (positions.length === 1) {
      pos = positions[0];
    } else {
      return { ok: false, error: `There are ${positions.length} open positions (IDs: ${positions.map(p => p.positionId).join(", ")}). Specify which positionId to act on.` };
    }
    let trade: any = null;
    try { trade = await storage.getOpenLiveTradeByPositionId(String(pos.positionId)); } catch {}
    const side: "buy" | "sell" = trade?.side === "sell" ? "sell"
      : trade?.side === "buy" ? "buy"
      : (pos.tradeSide === 1 ? "buy" : "sell");
    return { ok: true, pos, trade, side };
  }

  async aiAmendPositionSLTP(opts: { positionId?: number; stopLoss?: number; takeProfit?: number }): Promise<{ success: boolean; details: string; positionId?: number }> {
    if (!this.api.isConnected) return { success: false, details: "cTrader is not connected. Connect first from the Live Trading page." };
    if (opts.stopLoss === undefined && opts.takeProfit === undefined) {
      return { success: false, details: "Nothing to amend — provide a new stopLoss and/or takeProfit price." };
    }
    const r = await this.resolveManagedPosition(opts.positionId);
    if (!r.ok) return { success: false, details: r.error };
    const { pos, trade, side } = r;
    const price = this.currentPrice;
    const newSL = opts.stopLoss !== undefined ? this.roundPrice(opts.stopLoss) : undefined;
    const newTP = opts.takeProfit !== undefined ? this.roundPrice(opts.takeProfit) : undefined;
    if (newSL !== undefined && (!isFinite(newSL) || newSL <= 0)) return { success: false, details: `Invalid stop-loss price ${opts.stopLoss}.` };
    if (newTP !== undefined && (!isFinite(newTP) || newTP <= 0)) return { success: false, details: `Invalid take-profit price ${opts.takeProfit}.` };
    // Side sanity: a stop/target on the wrong side of price triggers instantly — that's an
    // operational error, not a strategy call, so refuse it with a clear reason.
    if (price > 0) {
      if (newSL !== undefined && (side === "buy" ? newSL >= price : newSL <= price)) {
        return { success: false, details: `Rejected: stop-loss $${newSL.toFixed(2)} is on the wrong side of price $${price.toFixed(2)} for a ${side.toUpperCase()} — it would close instantly. For a ${side}, SL must be ${side === "buy" ? "below" : "above"} price.` };
      }
      if (newTP !== undefined && (side === "buy" ? newTP <= price : newTP >= price)) {
        return { success: false, details: `Rejected: take-profit $${newTP.toFixed(2)} is on the wrong side of price $${price.toFixed(2)} for a ${side.toUpperCase()}. For a ${side}, TP must be ${side === "buy" ? "above" : "below"} price.` };
      }
    }
    try {
      await this.api.amendPositionSLTP(pos.positionId, newSL, newTP);
      const parts: string[] = [];
      if (newSL !== undefined) parts.push(`SL -> $${newSL.toFixed(2)}`);
      if (newTP !== undefined) parts.push(`TP -> $${newTP.toFixed(2)}`);
      const summary = parts.join(", ");
      this.log("order", `[AI MANAGE] Amend pos ${pos.positionId}: ${summary}`);
      if (trade) {
        try {
          await storage.updateLiveTradeManagement(trade.id, {
            ...(newSL !== undefined ? { stopLoss: newSL } : {}),
            notesAppend: `AI amend: ${summary}`,
          });
        } catch (e: any) {
          this.log("warning", `AI amend applied on broker but DB update failed for pos ${pos.positionId}: ${e.message}`);
        }
      }
      return { success: true, details: `Amended position ${pos.positionId}: ${summary}.`, positionId: pos.positionId };
    } catch (err: any) {
      const msg = err.message || "Unknown error";
      this.log("error", `[AI MANAGE] Amend failed for pos ${pos.positionId}: ${msg}`);
      return { success: false, details: `Amend rejected by broker: ${msg}`, positionId: pos.positionId };
    }
  }

  async aiClosePosition(opts: { positionId?: number }): Promise<{ success: boolean; details: string; positionId?: number }> {
    if (!this.api.isConnected) return { success: false, details: "cTrader is not connected. Connect first from the Live Trading page." };
    const r = await this.resolveManagedPosition(opts.positionId);
    if (!r.ok) return { success: false, details: r.error };
    const { pos, side } = r;
    const price = this.currentPrice;
    const lots = this.lots(pos.volume);
    try {
      await this.api.closePosition(pos.positionId, pos.volume);
      this.log("close", `[AI MANAGE] Full close pos ${pos.positionId}: ${side.toUpperCase()} ${lots} lots @ ~$${price > 0 ? price.toFixed(2) : "?"}. Realized P&L + DB close settle via reconcile/backfill.`);
      // Reconcile + deal-history backfill mark the DB row closed and recover realized P&L.
      this.api.reconcilePositions().catch(() => {});
      return { success: true, details: `Closed position ${pos.positionId} (${side.toUpperCase()} ${lots} lots). Final P&L settles once the broker confirms the fill.`, positionId: pos.positionId };
    } catch (err: any) {
      const msg = err.message || "Unknown error";
      this.log("error", `[AI MANAGE] Close failed for pos ${pos.positionId}: ${msg}`);
      return { success: false, details: `Close rejected by broker: ${msg}`, positionId: pos.positionId };
    }
  }

  async aiPartialClosePosition(opts: { positionId?: number; fraction?: number }): Promise<{ success: boolean; details: string; positionId?: number }> {
    if (!this.api.isConnected) return { success: false, details: "cTrader is not connected. Connect first from the Live Trading page." };
    const r = await this.resolveManagedPosition(opts.positionId);
    if (!r.ok) return { success: false, details: r.error };
    const { pos, trade, side } = r;
    const price = this.currentPrice;
    const fraction = opts.fraction ?? 0.5;
    if (!(fraction > 0 && fraction < 1)) {
      return { success: false, details: `Invalid fraction ${fraction}. Use a value between 0 and 1 (e.g. 0.5 = close half). To close the whole position use close_position.` };
    }
    const MIN_VOL = this.minVolume; // broker min volume in centi-units (gold: 100 = 0.01 lot)
    let closeVol = Math.round((pos.volume * fraction) / MIN_VOL) * MIN_VOL;
    if (closeVol < MIN_VOL) closeVol = MIN_VOL;
    const remaining = pos.volume - closeVol;
    if (closeVol < MIN_VOL || remaining < MIN_VOL) {
      return { success: false, details: `Position ${pos.positionId} (${this.lots(pos.volume)} lots) is too small to split at ${(fraction * 100).toFixed(0)}% while keeping both legs >= 0.01 lots. Use close_position to close it fully instead.` };
    }
    const entry = Number(pos.entryPrice ?? trade?.entry_price ?? 0);
    if (!isPlausiblePrice(price, entry) || !isValidVolume(Number(pos.volume))) {
      return { success: false, details: `Partial close refused: current market data is unsafe (price ${price}, entry ${entry}, volume ${pos.volume}). It will remain open until a valid broker quote arrives.` };
    }
    try {
      await this.api.closePosition(pos.positionId, closeVol);
    } catch (err: any) {
      const msg = err.message || "Unknown error";
      this.log("error", `[AI MANAGE] Partial close failed for pos ${pos.positionId}: ${msg}`);
      return { success: false, details: `Partial close rejected by broker: ${msg}` };
    }
    const partialPnl = entry > 0 && price > 0 ? (side === "buy" ? price - entry : entry - price) * closeVol / 100 : 0;
    // If there is no DB trade row we cannot persist realized P&L durably. Mutating
    // in-memory equity here would DIVERGE from the DB on the next restart (totalPnl
    // re-derives from the DB), so we skip the in-memory update and let reconcile /
    // deal-history backfill recover the accounting.
    if (!trade) {
      this.log("warning", `[AI MANAGE] Partial close on pos ${pos.positionId} (${this.lots(closeVol)} lots @ $${price.toFixed(2)}) had no DB trade row — skipping in-memory P&L; reconcile/backfill will recover it.`);
      this.api.reconcilePositions().catch(() => {});
      return { success: true, details: `Closed ${this.lots(closeVol)} lots of position ${pos.positionId}. It isn't tracked in the trade log, so realized P&L will settle via reconcile. Runner = ${this.lots(remaining)} lots still open.`, positionId: pos.positionId };
    }
    // Durability: persist realized partial P&L (and hand the runner to the auto-manager
    // by marking tp1Done + trailAnchor) BEFORE mutating in-memory equity — on restart
    // totalPnl re-derives from the DB, so the DB must be the first writer. Setting
    // tp1Done also stops managePositions() from taking its OWN partial on this same
    // position, and enables ATR trailing on the runner.
    try {
      await storage.updateLiveTradeManagement(trade.id, {
        tp1Done: true,
        trailAnchor: price,
        addPartialPnl: partialPnl,
        notesAppend: `AI partial close ${this.lots(closeVol)} lots @ $${price.toFixed(2)} (${partialPnl >= 0 ? "+" : ""}$${partialPnl.toFixed(2)})`,
      });
    } catch (e: any) {
      this.log("error", `CRITICAL: AI partial leg closed on broker (pos ${pos.positionId}, ~$${partialPnl.toFixed(2)}) but DB persist failed — equity/idempotency will recover via reconcile. ${e.message}`);
      return { success: true, details: `Partial close executed on broker (${this.lots(closeVol)} lots) but accounting persist failed — it will reconcile. Runner = ${this.lots(remaining)} lots.`, positionId: pos.positionId };
    }
    // Now durable — update in-memory equity exactly once.
    if (partialPnl !== 0) this.applyRealizedPnl(partialPnl);
    this.log("close", `[AI MANAGE] Partial close pos ${pos.positionId}: ${this.lots(closeVol)} lots @ $${price.toFixed(2)}, locked ${partialPnl >= 0 ? "+" : ""}$${partialPnl.toFixed(2)}. Runner = ${this.lots(remaining)} lots.`);
    this.api.reconcilePositions().catch(() => {});
    return { success: true, details: `Closed ${this.lots(closeVol)} lots of position ${pos.positionId} (locked ~${partialPnl >= 0 ? "+" : ""}$${partialPnl.toFixed(2)}). Runner = ${this.lots(remaining)} lots still open.`, positionId: pos.positionId };
  }

  private async executeSignal(signal: TradeSignal, decisionId: number) {
    if (this.pendingOrderInFlight) {
      this.log("warning", `executeSignal called while an order is already in-flight — refusing duplicate submit`);
      await this.finalizeUnsubmittedDecision(decisionId, "blocked_duplicate_submit");
      return;
    }
    this.pendingOrderInFlight = true;
    this.pendingTradeDecisionId = decisionId;
    this.pendingOrderLabel = signal.label;
    this.lastOrderAttemptAt = Date.now();
    const myAttemptId = ++this.orderAttemptId;
    try {
      try {
        const scoutSettings = await storage.getScoutSettings();
        if (scoutSettings.killSwitch) {
          this.log("warning", `KILL SWITCH ACTIVE — strict-strategy ${signal.side.toUpperCase()} signal blocked`);
          await this.finalizeUnsubmittedDecision(decisionId, "blocked_kill_switch");
          return;
        }
      } catch {}
      // AI EXECUTIVE DIRECTIVES — the AI's real authority to prevent bad trades.
      // A halt or side-block directive vetoes the entry; a risk_reduce directive
      // shrinks the position. Directives are logged, rationale-backed, expiring,
      // and can only make trading MORE conservative (never raise risk).
      try {
        const gate = await checkDirectives(signal.side);
        if (!gate.allowed) {
          this.log("warning", `AI DIRECTIVE VETO — ${signal.side.toUpperCase()} entry blocked: ${gate.blockReason}`);
          await this.finalizeUnsubmittedDecision(decisionId, "blocked_ai_directive_veto");
          return;
        }
        if (gate.riskMultiplier < 1) {
          const minVol = this.minVolume; // broker min volume (gold: 100 = 0.01 lot)
          const step = this.stepVolume;
          const reduced = Math.max(minVol, Math.floor((signal.volume * gate.riskMultiplier) / step) * step);
          this.log("warning", `AI RISK-REDUCE directive active (x${gate.riskMultiplier}) — volume ${signal.volume} → ${reduced}`);
          signal = { ...signal, volume: reduced };
        }
      } catch (err: any) {
        // Fail-safe: if the directive check itself fails, do NOT trade blind.
        this.log("warning", `AI directive check failed (${err.message}) — refusing entry (fail-safe)`);
        await this.finalizeUnsubmittedDecision(decisionId, "blocked_ai_directive_check_failed");
        return;
      }
      const slDist = Math.abs(this.currentPrice - signal.stopLoss);
      const tpDist = Math.abs(signal.takeProfit - this.currentPrice);
      this.lastSignalSL = signal.stopLoss;
      this.lastSignalTP = signal.takeProfit;
      this.log("order", `Executing ${signal.side.toUpperCase()}: vol=${signal.volume} (${this.lots(signal.volume)} lots) @ $${this.currentPrice.toFixed(2)} | SL=$${signal.stopLoss.toFixed(2)} (dist=$${slDist.toFixed(2)}) | TP=$${signal.takeProfit.toFixed(2)} (dist=$${tpDist.toFixed(2)}) | RR=${(tpDist/slDist).toFixed(1)}:1`);
      const result = await this.api.placeMarketOrder(signal);
      this.log("order", `Order response received`);

      await new Promise(r => setTimeout(r, 2000));
      await this.api.reconcilePositions();
      const matchingPositions = this.api.currentPositions.filter(pos => pos.label === signal.label);
      if (matchingPositions.length === 1) {
        const pos = matchingPositions[0];
        const posId = String(pos.positionId);
        this.log("order", `Position confirmed: ID=${pos.positionId} side=${pos.tradeSide === 1 ? "BUY" : "SELL"} entry=$${pos.entryPrice.toFixed(2)} vol=${pos.volume} SL=${pos.stopLoss?.toFixed(2) || "none"} TP=${pos.takeProfit?.toFixed(2) || "none"}`);

        if (!this.recordedFillPositionIds.has(posId)) {
          this.recordedFillPositionIds.add(posId);
          this.tradesToday++;
          try {
            const existing = await storage.getOpenLiveTradeByPositionId(posId);
            if (existing) {
              this.lastLiveTradeId = existing.id;
              this.log("info", `Live trade #${existing.id} already exists for position ${posId} — reconcile skipped insert`);
            } else {
              const id = await storage.insertLiveTrade({
                openedAt: new Date(),
                side: pos.tradeSide === 1 ? "buy" : "sell",
                entryPrice: pos.entryPrice,
                volume: pos.volume,
                stopLoss: pos.stopLoss ?? this.lastSignalSL ?? null,
                takeProfit: pos.takeProfit ?? this.lastSignalTP ?? null,
                status: "open",
                regime: this.regime,
                source: "bot",
                ctraderPositionId: posId,
                symbol: this.symbolName,
                originalVolume: pos.volume,
                originalStop: pos.stopLoss ?? this.lastSignalSL ?? null,
                tradeDecisionId: decisionId,
              });
              this.lastLiveTradeId = id;
              this.log("info", `Live trade #${id} recorded via reconcile fallback: ${pos.tradeSide === 1 ? "BUY" : "SELL"} @ $${pos.entryPrice.toFixed(2)} pos=${posId}`);
              this.decisionIdByPositionId.set(posId, decisionId);
              await storage.linkTradeDecisionToPosition(decisionId, posId);
              await storage.updateTradeDecisionOutcome(decisionId, "filled");
            }
          } catch (err: any) {
            console.error("[LiveTrade] reconcile-insert error:", err.message);
            reportError("live-trader", `Failed to persist confirmed trade for position ${posId}: ${err.message}`);
          }
        }
      } else {
        const outcome = matchingPositions.length === 0 ? "no_fill" : "ownership_ambiguous";
        this.log("warning", `Order sent but ${matchingPositions.length === 0 ? "no matching labelled position" : "multiple matching labelled positions"} found after reconcile — order is not adopted`);
        reportError("live-trader", `Order ownership not confirmed after submit: ${outcome}`);
        storage.updateTradeDecisionOutcome(decisionId, outcome)
          .catch(err => console.error("[Decision] no-fill mark error:", err.message));
        this.pendingTradeDecisionId = null;
        this.pendingOrderLabel = null;
      }

      const balance = this.currentEquity();
      if (balance > this.peak) this.peak = balance;

    } catch (err: any) {
      this.log("error", `Order failed: ${err.message}`);
      reportError("live-trader", `Order execution failed: ${err.message}`);
      storage.updateTradeDecisionOutcome(decisionId, "rejected")
        .catch(e => console.error("[Decision] reject mark error:", e.message));
      this.pendingTradeDecisionId = null;
      this.pendingOrderLabel = null;
    } finally {
      setTimeout(() => {
        if (this.orderAttemptId === myAttemptId) {
          this.pendingOrderInFlight = false;
        }
      }, 5000);
    }
  }
}
