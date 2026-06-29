import { storage } from "./storage";

const DEFAULT_LOCKED_PARAMS: Record<string, any> = {
  lotSize: 0.01,
  atrPeriod: 14,
  atrStopPeriod: 14,
  atrStopMultiplier: 2,
  rewardRatio: 4,
  compressionThreshold: 0.008,
  expansionThreshold: 1.06,
  rangeWidthBars: 6,
  midpointBandPct: 0.08,
  entryWindowBars: 2,
  wickRatio: 0.35,
  sessionMode: "London",
  sessionORBEnabled: true,
  riskPerTradePct: 10,
  leverage: 10,
  maxDrawdownPct: 25,
  maxDailyLossPct: 8,
  maxConsecutiveLosses: 6,
  maxTradesPerDay: 7,
  trailingStopEnabled: false,
  trailingStopTriggerR: 1,
  partialTpEnabled: false,
  partialTpTriggerR: 2,
  partialTpFraction: 0.5,
  breakEvenAfterPartial: true,
  liveTrailEnabled: false,
  liveTrailAtrMult: 1.5,
  startingBalance: 3000,
  retestBuffer: 12,
  minRangeATR: 1.5,
  maxTrendATRRatio: 5.0,
  reduceSizeAfterLoss: true,
  reducedRiskPerTradePct: 5,
  gapFilterEnabled: true,
  gapThresholdAtr: 0.5,
  gapCooldownBars: 2,
  postLossCooldownBars: 2,
  atrRiskScaleEnabled: true,
  atrRiskScaleFactor: 0.65,
  atrRiskScaleThreshold: 1.25,
  regimeAdaptiveSizing: false,
  regimeAdaptiveSizingCap: 1.25,
  regimeAdaptiveAtrLookback: 60,
  secondTradeRiskFactor: 0.75,
  newsBeforeMin: 30,
  newsAfterMin: 30,
  ema200FilterEnabled: false,
  spreadPoints: 0.30,
  slippagePoints: 0.10,
  commissionPerLot: 0,
  gvzEnabled: false,
  gvzRangeThreshold: 15,
  gvzTrendThreshold: 90,
  cotEnabled: false,
  cotBullishThreshold: 75,
  cotBearishThreshold: 25,
  avoidHoursEnabled: false,
  avoidHoursUTC: [21, 22, 23, 0],
  peakHoursEnabled: false,
  peakHoursUTC: [],
  volumeProfileEnabled: false,
  volumeProfilePeriod: 50,
  volumeProfileBins: 24,
  volumeProfileValueAreaPct: 70,
  vpPocProximityPct: 0.15,
  sgeEnabled: false,
  sgeBullishThreshold: 20,
  sgeBearishThreshold: -15,
  hmmEnabled: false,
  hmmConfidenceThreshold: 0.85,
};

let cachedParams: Record<string, any> | null = null;

const V2_UPGRADES: Record<string, any> = {
  trailingStopEnabled: true,
  newsAfterMin: 90,
  atrStopPeriod: 10,
  regimeAdaptiveSizing: true,
  regimeAdaptiveSizingCap: 1.25,
  regimeAdaptiveAtrLookback: 60,
  ema200FilterEnabled: true,
};

const V3_UPGRADES: Record<string, any> = {
  expansionThreshold: 1.05,
  cotEnabled: false,
  cotBullishThreshold: 75,
  cotBearishThreshold: 25,
  avoidHoursEnabled: true,
  avoidHoursUTC: [21, 22, 23, 0],
};

const V4_UPGRADES: Record<string, any> = {
  volumeProfileEnabled: false,
  volumeProfilePeriod: 50,
  volumeProfileBins: 24,
  volumeProfileValueAreaPct: 70,
  vpPocProximityPct: 0.15,
};

const V5_UPGRADES: Record<string, any> = {
  sgeEnabled: false,
  sgeBullishThreshold: 20,
  sgeBearishThreshold: -15,
};

const V6_UPGRADES: Record<string, any> = {
  hmmEnabled: false,
  hmmConfidenceThreshold: 0.85,
};

const V7_UPGRADES: Record<string, any> = {
  mrsGarchEnabled: true,
  mrsGarchVolScaling: true,
  mrsGarchHighVolThreshold: 75,
  mrsGarchLowVolThreshold: 25,
};

const V8_CHAMPION: Record<string, any> = {
  expansionThreshold: 1.15,
  entryWindowBars: 0,
  trailingStopEnabled: false,
  startingBalance: 3000,
  maxConsecutiveLosses: 2,
  newsAfterMin: 30,
  ema200FilterEnabled: false,
  avoidHoursEnabled: false,
  regimeAdaptiveSizing: false,
  atrStopPeriod: 14,
  mrsGarchEnabled: false,
  mrsGarchVolScaling: false,
  atrRiskScaleFactor: 0.65,
};

const V9_CHAMPION_FIX: Record<string, any> = {
  entryWindowBars: 0,
  atrRiskScaleFactor: 0.65,
};

const V10_FULL_THROTTLE: Record<string, any> = {
  atrStopMultiplier: 2,
  compressionThreshold: 0.008,
  expansionThreshold: 1.06,
  rangeWidthBars: 6,
  midpointBandPct: 0.08,
  entryWindowBars: 2,
  wickRatio: 0.35,
  sessionMode: "London",
  riskPerTradePct: 10,
  maxDailyLossPct: 8,
  maxConsecutiveLosses: 6,
  maxTradesPerDay: 7,
  reducedRiskPerTradePct: 5,
  secondTradeRiskFactor: 0.75,
};

const V11_LIVE_TUNE: Record<string, any> = {
  midpointBandPct: 0.05,
  entryWindowBars: 8,
  retestBuffer: 18,
  wickRatio: 0.30,
  maxTradesPerDay: 5,
  maxConsecutiveLosses: 3,
};

// V12 LEARNING MODE — deliberately permissive so the live demo bot trades far more
// often and the AI accumulates a real dataset (wins AND losses) to learn from.
// Rationale (from the decision log): 57% of skips were "regime_no_trade" and the
// entry window/session were too narrow. We open up regime, session, signal and
// throughput — but KEEP risk honest so results stay realistic, not "blatant gambles":
//   - HARD LIMITS untouched (leverage=10, maxDrawdownPct=25, startingBalance>=3000) — enforced below.
//   - Reward:risk kept at 4:1 (never below 3:1) per user requirement.
//   - Per-trade risk LOWERED to 2% so the daily-loss backstop doesn't halt the bot
//     after a single swing — this yields MORE trades, not fewer, with cleaner data.
const V12_LEARNING_MODE: Record<string, any> = {
  // Regime: stop sitting out — shrink the midpoint dead zone, accept gentler trends/ranges
  midpointBandPct: 0.02,
  expansionThreshold: 1.02,
  compressionThreshold: 0.020,
  minRangeATR: 1.0,
  maxTrendATRRatio: 8.0,
  // Signal: more sensitive rejection trigger
  wickRatio: 0.20,
  // Timing: trade nearly 24h, no entry-window restriction
  sessionMode: "Asian+London+NewYork",
  entryWindowBars: 0,
  // News: minimal blackout so active sessions aren't skipped
  newsBeforeMin: 15,
  newsAfterMin: 15,
  // Gaps: don't veto on gaps
  gapFilterEnabled: false,
  // Throughput + honest risk: many trades, small consistent stake
  rewardRatio: 4,
  riskPerTradePct: 2,
  reducedRiskPerTradePct: 1,
  maxTradesPerDay: 12,
  maxConsecutiveLosses: 10,
};

// V13 PROFIT PROTECTION — lock in gains while letting winners run. On every open
// live position the bot now: (1) takes partial profit (scales out half) once price
// reaches +2R, (2) moves the stop on the remainder to break-even, then (3) ATR-trails
// the remainder so an outsized move keeps getting captured. This directly serves the
// "steady, consistent profit with safe drawdown" goal: banking a partial converts more
// trades into net winners and break-even removes downside on the runner.
//   - HARD LIMITS untouched (leverage=10, maxDrawdownPct=25, startingBalance>=3000) — enforced below.
//   - Reversible: clear _v13Applied (or set the flags false via updateLockedParams) to disable.
const V13_PROFIT_PROTECTION: Record<string, any> = {
  partialTpEnabled: true,
  partialTpTriggerR: 2,
  partialTpFraction: 0.5,
  breakEvenAfterPartial: true,
  liveTrailEnabled: true,
  liveTrailAtrMult: 1.5,
};

export async function getLockedParams(): Promise<Record<string, any>> {
  if (cachedParams) return { ...cachedParams };
  const dbParams = await storage.getLockedParams();
  if (dbParams) {
    let needsSave = false;
    const merged = { ...DEFAULT_LOCKED_PARAMS, ...dbParams };
    for (const [key, val] of Object.entries(V2_UPGRADES)) {
      if (!(key in dbParams)) {
        merged[key] = val;
        needsSave = true;
      }
    }
    if (!dbParams._v2Applied) {
      for (const [key, val] of Object.entries(V2_UPGRADES)) {
        merged[key] = val;
      }
      merged._v2Applied = true;
      needsSave = true;
    }
    if (!dbParams._v3Applied) {
      for (const [key, val] of Object.entries(V3_UPGRADES)) {
        merged[key] = val;
      }
      merged._v3Applied = true;
      needsSave = true;
    }
    if (!dbParams._v4Applied) {
      for (const [key, val] of Object.entries(V4_UPGRADES)) {
        merged[key] = val;
      }
      merged._v4Applied = true;
      needsSave = true;
    }
    if (!dbParams._v5Applied) {
      for (const [key, val] of Object.entries(V5_UPGRADES)) {
        merged[key] = val;
      }
      merged._v5Applied = true;
      needsSave = true;
    }
    if (!dbParams._v6Applied) {
      for (const [key, val] of Object.entries(V6_UPGRADES)) {
        merged[key] = val;
      }
      merged._v6Applied = true;
      needsSave = true;
    }
    if (!dbParams._v7Applied) {
      for (const [key, val] of Object.entries(V7_UPGRADES)) {
        merged[key] = val;
      }
      merged._v7Applied = true;
      needsSave = true;
    }
    if (!dbParams._v8Applied) {
      for (const [key, val] of Object.entries(V8_CHAMPION)) {
        merged[key] = val;
      }
      merged._v8Applied = true;
      needsSave = true;
    }
    if (!dbParams._v9Applied) {
      for (const [key, val] of Object.entries(V9_CHAMPION_FIX)) {
        merged[key] = val;
      }
      merged._v9Applied = true;
      needsSave = true;
      try {
        await storage.logStrategyChange({
          action: "params_changed",
          description: "V9 Champion Fix: entryWindowBars=0 (was 3), atrRiskScaleFactor=0.65 (was 0.5). Fixed to match original champion that produced 13,042% return.",
          configSnapshot: V9_CHAMPION_FIX,
        });
      } catch (e) {}
    }
    if (!dbParams._v10Applied) {
      for (const [key, val] of Object.entries(V10_FULL_THROTTLE)) {
        merged[key] = val;
      }
      merged._v10Applied = true;
      needsSave = true;
      try {
        await storage.logStrategyChange({
          action: "params_changed",
          description: "V10 Full Throttle: Reset to champion strategy — 10% risk, London session, entryWindowBars=2, ATR Stop 2x, expansion 1.06, compression 0.008. 750% return, 88.9% WR, 10% DD.",
          configSnapshot: V10_FULL_THROTTLE,
        });
      } catch (e) {}
    }
    if (!dbParams._v11Applied) {
      for (const [key, val] of Object.entries(V11_LIVE_TUNE)) {
        merged[key] = val;
      }
      merged._v11Applied = true;
      needsSave = true;
      try {
        await storage.logStrategyChange({
          action: "params_changed",
          description: "V11 Live Tune: midpointBandPct 0.08→0.05 (10% range blocked vs 16%), entryWindowBars 2→8 (07-15 UTC vs 07-09), retestBuffer 12→18, wickRatio 0.35→0.30 (more lenient rejection), maxTradesPerDay 7→5, maxConsecutiveLosses 6→3 (faster halt). Live diagnostic showed ~50% of price action blocked by midpoint dead zone and entries restricted to first 2h of London.",
          configSnapshot: V11_LIVE_TUNE,
        });
      } catch (e) {}
    }
    if (!dbParams._v12Applied) {
      for (const [key, val] of Object.entries(V12_LEARNING_MODE)) {
        merged[key] = val;
      }
      merged._v12Applied = true;
      needsSave = true;
      try {
        await storage.logStrategyChange({
          action: "params_changed",
          description: "V12 Learning Mode: opened up entries to build a real trade dataset for the AI. midpointBandPct 0.05→0.02, expansionThreshold 1.06→1.02, compressionThreshold 0.008→0.020, minRangeATR 1.5→1.0, maxTrendATRRatio 5→8, wickRatio 0.30→0.20, sessionMode London→Asian+London+NewYork, entryWindowBars→0 (unrestricted), news blackout 30/90→15/15, gapFilter off, maxTradesPerDay 5→12, maxConsecutiveLosses 3→10. Risk kept honest: riskPerTradePct 10→2 (cleaner data, daily-loss backstop no longer halts after one swing), rewardRatio held at 4:1. HARD LIMITS unchanged (leverage 10, maxDD 25, balance 3000).",
          configSnapshot: V12_LEARNING_MODE,
        });
      } catch (e) {}
    }
    if (!dbParams._v13Applied) {
      for (const [key, val] of Object.entries(V13_PROFIT_PROTECTION)) {
        merged[key] = val;
      }
      merged._v13Applied = true;
      needsSave = true;
      try {
        await storage.logStrategyChange({
          action: "params_changed",
          description: "V13 Profit Protection: enabled partial take-profit + break-even + ATR trailing on live positions. At +2R the bot scales out 50% (partialTpFraction=0.5), moves the remaining stop to break-even, then ATR-trails the runner at 1.5x ATR. Banks profit earlier and removes downside on the runner while letting outsized moves run. HARD LIMITS unchanged (leverage 10, maxDD 25, balance 3000).",
          configSnapshot: V13_PROFIT_PROTECTION,
        });
      } catch (e) {}
    }
    merged.leverage = 10;
    merged.maxDrawdownPct = 25;
    if (!merged.startingBalance || merged.startingBalance < 3000) merged.startingBalance = 3000;
    cachedParams = merged;
    if (needsSave) {
      await storage.setLockedParams(cachedParams);
    }
  } else {
    cachedParams = { ...DEFAULT_LOCKED_PARAMS, _v2Applied: true, _v3Applied: true, _v4Applied: true, _v5Applied: true, _v6Applied: true, _v7Applied: true, _v8Applied: true, _v9Applied: true, _v10Applied: true, _v11Applied: true, _v12Applied: true, _v13Applied: true, ...V11_LIVE_TUNE, ...V12_LEARNING_MODE, ...V13_PROFIT_PROTECTION };
    cachedParams.leverage = 10;
    cachedParams.maxDrawdownPct = 25;
    cachedParams.startingBalance = 3000;
    await storage.setLockedParams(cachedParams);
  }
  return { ...cachedParams };
}

export async function updateLockedParams(newParams: Record<string, any>): Promise<Record<string, any>> {
  const current = await getLockedParams();
  const merged = { ...current, ...newParams };
  merged.leverage = 10;
  merged.maxDrawdownPct = 25;
  if (!merged.startingBalance || merged.startingBalance < 3000) merged.startingBalance = 3000;
  await storage.setLockedParams(merged);
  cachedParams = { ...merged };
  return { ...merged };
}

export function getDefaultLockedParams(): Record<string, any> {
  return { ...DEFAULT_LOCKED_PARAMS };
}

export function invalidateLockedParamsCache(): void {
  cachedParams = null;
}
