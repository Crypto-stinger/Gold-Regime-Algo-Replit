import { storage } from "./storage";
import { HARD_LIMITS } from "./hard-limits";
export { HARD_LIMITS } from "./hard-limits";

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
  riskPerTradePct: 0.75,
  leverage: 100,
  maxDrawdownPct: 10,
  maxDailyLossPct: 5,
  maxConsecutiveLosses: 10,
  maxTradesPerDay: 12,
  trailingStopEnabled: false,
  trailingStopTriggerR: 1,
  partialTpEnabled: false,
  partialTpTriggerR: 2,
  partialTpFraction: 0.5,
  breakEvenAfterPartial: true,
  liveTrailEnabled: false,
  liveTrailAtrMult: 1.5,
  startingBalance: 100000,
  retestBuffer: 12,
  minRangeATR: 1.5,
  maxTrendATRRatio: 5.0,
  trendSrProximityAtr: 1.5,
  trendSrMinDailyLookback: 40,
  trendSrMaxDailyLookback: 100,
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
  // Impact-aware news guard (Chairman: extra caution Mondays/Fridays).
  // High-impact events always pause new entries inside the blackout window;
  // on Mon/Fri medium-impact events count too and the window widens by
  // newsGuardMonFriExtraMin. Fails safe when the calendar feed is down.
  newsGuardEnabled: true,
  newsGuardMonFriExtraMin: 30,
  // Staged news handling for S/R entries: hard-block the first reaction, then
  // allow only confirmed structure/displacement breaks at reduced risk.
  newsOverrideEnabled: true,
  newsHardBlockAfterMin: 10,
  newsConditionalAfterMin: 60,
  newsOverrideMinAuctionScore: 55,
  newsOverrideRiskFactor: 0.5,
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
  auctionConfirmEnabled: true,
  auctionConfirmBlockScore: 32,
  auctionConfirmFullRiskScore: 55,
  auctionConfirmReducedRiskFactor: 0.5,
  auctionConfirmVolumeLookback: 20,
  auctionConfirmHighVolumeRatio: 1.15,
  auctionConfirmLowVolumeRatio: 0.7,
  auctionConfirmExpansionRangeRatio: 1.1,
  sgeEnabled: false,
  sgeBullishThreshold: 20,
  sgeBearishThreshold: -15,
  hmmEnabled: false,
  hmmConfidenceThreshold: 0.85,
  strategyMode: "regime",
  srTargetPoints: 10,
  srLevelLookbackDays: 90,
  srLevelTolerancePoints: 4,
  srMinTouches: 2,
  srZonePoints: 3,
  srStopBufferPoints: 3,
  srBreakoutBufferPoints: 2,
  srReversalEnabled: true,
  srDisplacementEnabled: true,
  srDisplacementThresholdAtr: 2,
  srDailyProfitTargetUSD: 500,
  srMaxDailyLossUSD: 2000,
  srLevelCooldownBars: 16,
  srAdaptiveTarget: true,
  srTp1Points: 10,
  srTp1ClosePct: 33,
  srBeAfterTp1Points: 0,
  srRunnerTrailAtrMult: 0,
  srRunnerIgnoreTarget: false,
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
  startingBalance: 100000,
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
//   - HARD LIMITS enforced dynamically via HARD_LIMITS object — enforced below.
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
//   - HARD LIMITS enforced dynamically via HARD_LIMITS object — enforced below.
//   - Reversible: clear _v13Applied (or set the flags false via updateLockedParams) to disable.
const V13_PROFIT_PROTECTION: Record<string, any> = {
  partialTpEnabled: true,
  partialTpTriggerR: 2,
  partialTpFraction: 0.5,
  breakEvenAfterPartial: true,
  liveTrailEnabled: true,
  liveTrailAtrMult: 1.5,
};

// V14 RE-LEARN — revert the live bot back to V12 Learning Mode.
// Why: after V12/V13 the live params were overwritten (via chat "backtest mode")
// with a highly SELECTIVE backtest champion ("AI Optimized R/DD 729.0", 14032%
// return) whose midpointBandPct=0.10 dead-zone, maxConsecutiveLosses=2 and
// expansionThreshold=1.15 made the bot trade almost never — the opposite of the
// learning goal. Backtest champions are unreliable for live gold: current
// ground-level conditions (overall bearish mood, Asian buyers defending sub-$4000
// and forcing rallies) don't exist in the historical data the champion was tuned on.
// So we re-apply the permissive learning-mode entry settings and turn off the
// avoid-hours whitelist the champion re-enabled. V13 profit protection is KEPT.
//   - HARD LIMITS enforced dynamically via HARD_LIMITS object — enforced below.
//   - Reversible: clear _v14Applied or set values via updateLockedParams to change again.
const V14_RELEARN: Record<string, any> = {
  ...V12_LEARNING_MODE,
  ...V13_PROFIT_PROTECTION,
  avoidHoursEnabled: false,
  peakHoursEnabled: false,
  peakHoursUTC: [],
};

// V15 FTMO 2-STEP SWING — migrated to $100K prop firm account with stricter rules.
// All HARD LIMITS updated to match FTMO requirements. Learning Mode kept active
// so the AI continues building its dataset. Risk per trade dropped to 0.75% to
// stay safely under the 5% daily loss limit (~6 losing trades = daily halt).
const V15_FTMO_2STEP_SWING: Record<string, any> = {
  leverage: HARD_LIMITS.leverage,
  maxDrawdownPct: HARD_LIMITS.maxDrawdownPct,
  maxDailyLossPct: HARD_LIMITS.maxDailyLossPct,
  startingBalance: HARD_LIMITS.startingBalance,
  riskPerTradePct: 0.75,
  reducedRiskPerTradePct: 0.50,
  weekendCloseEnabled: true,
  newsBeforeMin: 30,
  newsAfterMin: 30,
  // V13 profit protection — carry over to V15 so live trades get protected
  partialTpEnabled: true,
  partialTpTriggerR: 2,
  partialTpFraction: 0.5,
  breakEvenAfterPartial: true,
  liveTrailEnabled: true,
  liveTrailAtrMult: 1.5,
};

// V16 S/R BOUNCE-OR-BREAKOUT — the Chairman's strategy, now the LIVE strategy.
// Trades strong daily support/resistance levels on 15-minute bars: bounce off a
// level or plough through it. Backtested Feb–Jul 2026: 54 trades, 63% WR,
// +$19,760 (PF 2.82, maxDD 1.65%). Loss autopsy + missed-trade audit both done:
// no further tweaks survived robustness testing. Rails: $500/day banking halt,
// $2,000/day loss halt, 0.5% risk per trade, adaptive target to the next level,
// TP1 banks 33% at +10 points then the runner goes risk-free (stop → entry).
// All FTMO HARD LIMITS unchanged. Reversible: set strategyMode back to "regime".
const V16_SR_BOUNCE: Record<string, any> = {
  strategyMode: "sr_bounce",
  riskPerTradePct: 0.5,
  reducedRiskPerTradePct: 0.5,
  maxTradesPerDay: 10,
  maxConsecutiveLosses: 10,
  postLossCooldownBars: 4,
  srTargetPoints: 10,
  srLevelLookbackDays: 90,
  srLevelTolerancePoints: 4,
  srMinTouches: 2,
  srZonePoints: 3,
  srStopBufferPoints: 3,
  srBreakoutBufferPoints: 2,
  srReversalEnabled: true,
  srDisplacementEnabled: true,
  srDisplacementThresholdAtr: 2,
  srDailyProfitTargetUSD: 500,
  srMaxDailyLossUSD: 2000,
  srLevelCooldownBars: 16,
  srAdaptiveTarget: true,
  srTp1Points: 10,
  srTp1ClosePct: 33,
};

const V17_STAGED_NEWS_OVERRIDE: Record<string, any> = {
  auctionConfirmEnabled: true,
  newsOverrideEnabled: true,
  newsHardBlockAfterMin: 10,
  newsConditionalAfterMin: 60,
  newsOverrideMinAuctionScore: 55,
  newsOverrideRiskFactor: 0.5,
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
          description: "V12 Learning Mode: opened up entries to build a real trade dataset for the AI. midpointBandPct 0.05→0.02, expansionThreshold 1.06→1.02, compressionThreshold 0.008→0.020, minRangeATR 1.5→1.0, maxTrendATRRatio 5→8, wickRatio 0.30→0.20, sessionMode London→Asian+London+NewYork, entryWindowBars→0 (unrestricted), news blackout 30/90→15/15, gapFilter off, maxTradesPerDay 5→12, maxConsecutiveLosses 3→10. Risk kept honest: riskPerTradePct 10→2 (cleaner data, daily-loss backstop no longer halts after one swing), rewardRatio held at 4:1. HARD LIMITS set dynamically via HARD_LIMITS config.",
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
          description: "V13 Profit Protection: enabled partial take-profit + break-even + ATR trailing on live positions. At +2R the bot scales out 50% (partialTpFraction=0.5), moves the remaining stop to break-even, then ATR-trails the runner at 1.5x ATR. Banks profit earlier and removes downside on the runner while letting outsized moves run. HARD LIMITS set dynamically via HARD_LIMITS config.",
          configSnapshot: V13_PROFIT_PROTECTION,
        });
      } catch (e) {}
    }
    if (!dbParams._v14Applied) {
      for (const [key, val] of Object.entries(V14_RELEARN)) {
        merged[key] = val;
      }
      merged._v14Applied = true;
      merged._appliedStrategyId = null;
      merged._appliedStrategyName = "V14 Learning Mode (reverted from AI-optimized champion)";
      needsSave = true;
      try {
        await storage.logStrategyChange({
          action: "params_changed",
          description: "V14 Re-Learn: reverted the live bot from the selective 'AI Optimized R/DD 729.0' champion back to V12 Learning Mode. The champion had set midpointBandPct 0.02→0.10 (wide dead zone), maxConsecutiveLosses 10→2, expansionThreshold 1.02→1.15, wickRatio 0.20→0.50 and maxTradesPerDay 12→10 — making the bot trade almost never. Restored permissive learning-mode entries (midpointBandPct 0.02, expansionThreshold 1.02, compression 0.020, wickRatio 0.20, maxConsecutiveLosses 10, maxTradesPerDay 12, riskPerTradePct 2, RR 4:1) and turned off avoidHours/peakHours the champion re-enabled. V13 profit protection kept. Rationale: backtest champions don't capture live gold conditions (bearish mood, Asian sub-$4000 buying). HARD LIMITS set dynamically via HARD_LIMITS config.",
          configSnapshot: V14_RELEARN,
        });
      } catch (e) {}
    }
    if (!dbParams._v15Applied) {
      for (const [key, val] of Object.entries(V15_FTMO_2STEP_SWING)) {
        merged[key] = val;
      }
      merged._v15Applied = true;
      needsSave = true;
      try {
        await storage.logStrategyChange({
          action: "params_changed",
          description: `V15 FTMO 2-Step Swing: migrated to $100K prop firm account. HARD LIMITS updated: leverage ${HARD_LIMITS.leverage}, maxDD ${HARD_LIMITS.maxDrawdownPct}%, balance $${HARD_LIMITS.startingBalance}, daily loss ${HARD_LIMITS.maxDailyLossPct}%. Risk per trade 2→0.75%, news blackout 15/15→30/30, weekend close enabled. Learning Mode entries kept active for AI dataset building.`,
          configSnapshot: V15_FTMO_2STEP_SWING,
        });
      } catch (e) {}
    }
    // V15.1 fix: the original V15 migration accidentally left profit protection off.
    // Re-enable it for any existing account that already has _v15Applied but lacks the V13 guards.
    if (!dbParams._v15_1Applied) {
      const ppKeys = ['partialTpEnabled','partialTpTriggerR','partialTpFraction','breakEvenAfterPartial','liveTrailEnabled','liveTrailAtrMult'];
      let changed = false;
      for (const key of ppKeys) {
        if (merged[key] !== V15_FTMO_2STEP_SWING[key]) {
          merged[key] = V15_FTMO_2STEP_SWING[key];
          changed = true;
        }
      }
      if (changed) {
        merged._v15_1Applied = true;
        needsSave = true;
        try {
          await storage.logStrategyChange({
            action: "params_changed",
            description: "V15.1 Fix: profit protection (partial TP, break-even, ATR trail) was accidentally disabled in the V15 migration. Re-enabled for live positions.",
            configSnapshot: {
              partialTpEnabled: true,
              partialTpTriggerR: 2,
              partialTpFraction: 0.5,
              breakEvenAfterPartial: true,
              liveTrailEnabled: true,
              liveTrailAtrMult: 1.5,
            },
          });
        } catch (e) {}
      } else {
        merged._v15_1Applied = true;
        needsSave = true;
      }
    }
    if (!dbParams._v16Applied) {
      for (const [key, val] of Object.entries(V16_SR_BOUNCE)) {
        merged[key] = val;
      }
      merged._v16Applied = true;
      merged._appliedStrategyName = "V16 S/R Bounce-or-Breakout (Chairman's strategy)";
      needsSave = true;
      try {
        await storage.logStrategyChange({
          action: "params_changed",
          description: "V16 S/R Bounce-or-Breakout: switched the live strategy from regime-based to the Chairman's support/resistance strategy on 15-min bars. Trades bounces off and breakouts through strong daily S/R levels (2+ touches, 90-day lookback). Adaptive target aims just short of the next level (10–40 pts), TP1 banks 33% at +10 pts and moves the runner's stop to entry (risk-free). $500/day banking halt, $2,000/day loss halt, risk 0.5%/trade, max 10 trades/day, level cooldown 4h. Backtest Feb–Jul 2026: 54 trades, 63% WR, +$19,760, PF 2.82, maxDD 1.65%. FTMO HARD LIMITS unchanged. Reversible via strategyMode='regime'.",
          configSnapshot: V16_SR_BOUNCE,
        });
      } catch (e) {}
    }
    if (!dbParams._v17NewsOverrideApplied) {
      for (const [key, val] of Object.entries(V17_STAGED_NEWS_OVERRIDE)) {
        merged[key] = val;
      }
      merged._v17NewsOverrideApplied = true;
      needsSave = true;
      try {
        await storage.logStrategyChange({
          action: "params_changed",
          description: "V17 Staged News Override: replaced the blunt live S/R post-news blackout with a layered policy. Entries remain hard-blocked before news and for the first 10 minutes after release. From 10-60 minutes after the event, only confirmed breakout/reversal/displacement S/R signals may trade, auction confirmation must be enabled and score at least 55, and risk is forced to 0.5x.",
          configSnapshot: V17_STAGED_NEWS_OVERRIDE,
        });
      } catch (e) {}
    }
    // "Let winners run" (backtest-validated Feb–Jul 2026): seed a PENDING
    // operator proposal — this bundle relaxes exit rails (releases the runner's
    // fixed target, adds a 2.5x ATR trail), so per the safety gate it must be
    // explicitly approved by the operator in the Admin panel, never auto-applied.
    if (!dbParams._letWinnersRunProposed) {
      try {
        const proposedChanges: Record<string, any> = {
          srTp1Points: 10,
          srTp1ClosePct: 33,
          srBeAfterTp1Points: 0,
          srRunnerTrailAtrMult: 2.5,
          srRunnerIgnoreTarget: true,
        };
        const changedKeys = Object.keys(proposedChanges).filter(
          k => JSON.stringify(merged[k]) !== JSON.stringify(proposedChanges[k]),
        );
        if (changedKeys.length > 0) {
          const { randomUUID } = await import("crypto");
          await storage.saveLockedParamsProposal({
            id: randomUUID(),
            createdAt: new Date().toISOString(),
            source: "let-winners-run-backtest",
            currentParams: { ...merged },
            proposedParams: { ...merged, ...proposedChanges },
            changedKeys,
            // "Current" = live-now settings (srTp1Points=3, BE immediate) replayed
            // on the same Feb–Jul 2026 window; "proposed" = winning sweep config.
            currentStats: { returnPct: 9.96, maxDrawdownPct: 2.8, winRate: 67.7, totalTrades: 65, profitFactor: 1.89 },
            proposedStats: { returnPct: 27.87, maxDrawdownPct: 3.47, winRate: 55.1, totalTrades: 69, profitFactor: 2.49 },
            rationale: [
              "LET WINNERS RUN — fix the inverted risk/reward (Jul 30–31: 4 correct calls netted only ~$111 because TP1 banks 3 points and the stop snaps to break-even immediately, so the first wiggle stops the runner at $0, while losers take the full stop).",
              "",
              "Backtest sweep on the SAME Feb–Jul 2026 15-min window used to validate V16 (scripts/sr-letwinners-sweep.ts, 20 variants). Evidence (avg winner $ vs avg loser $):",
              "  • LIVE NOW  (TP1=3pts/33%, BE immediate):        65 trades, 67.7% WR, net  $9,963, PF 1.89, DD 2.80%, avg win  $481 vs avg loss -$534 → payoff 0.90 (winners SMALLER than losers)",
              "  • V16 vetted (TP1=10pts/33%, BE immediate):      59 trades, 57.6% WR, net $16,776, PF 2.21, DD 3.52%, avg win  $901 vs avg loss -$554 → payoff 1.63",
              "  • PROPOSED  (TP1=10pts/33%, BE immediate, runner ATR-trail 2.5x, no fixed runner target): 69 trades, 55.1% WR, net $27,867, PF 2.49, DD 3.47%, avg win $1,225 vs avg loss -$602 → payoff 2.03",
              "",
              "Also tested and beaten: TP1 at 5 pts, 50% closes, delayed break-even (+10/+15/+20 pts), trail 1.5x/3.5x, and no-TP1-at-all (higher net $27,798 but PF path relies on no banking and worse DD 4.43%). The proposed config keeps the vetted TP1 banking + immediate risk-free runner, and lets the runner ride a 2.5x-ATR trailed stop instead of a fixed target.",
              "",
              "Changes: srTp1Points 3→10 (restore vetted TP1), srRunnerTrailAtrMult 0→2.5 (trail the runner), srRunnerIgnoreTarget false→true (runner exits via trail, TP parked +100 pts). Loosening keys per the safety classifier — hence this operator proposal.",
            ].join("\n"),
            status: "pending",
          });
        }
        // Only mark done AFTER the proposal was successfully persisted (or no
        // change was needed) — a transient save failure must retry next boot.
        merged._letWinnersRunProposed = true;
        needsSave = true;
      } catch (e) {
        console.error("[LockedParams] let-winners-run proposal seed failed (will retry next boot):", (e as any)?.message);
      }
    }
    merged.leverage = HARD_LIMITS.leverage;
    merged.maxDrawdownPct = HARD_LIMITS.maxDrawdownPct;
    if (!merged.startingBalance || merged.startingBalance < HARD_LIMITS.minStartingBalance) merged.startingBalance = HARD_LIMITS.startingBalance;
    cachedParams = merged;
    if (needsSave) {
      await storage.setLockedParams(cachedParams);
    }
  } else {
    cachedParams = { ...DEFAULT_LOCKED_PARAMS, _v2Applied: true, _v3Applied: true, _v4Applied: true, _v5Applied: true, _v6Applied: true, _v7Applied: true, _v8Applied: true, _v9Applied: true, _v10Applied: true, _v11Applied: true, _v12Applied: true, _v13Applied: true, _v14Applied: true, _v15Applied: true, _v15_1Applied: true, _v16Applied: true, _v17NewsOverrideApplied: true, ...V11_LIVE_TUNE, ...V12_LEARNING_MODE, ...V13_PROFIT_PROTECTION, ...V14_RELEARN, ...V15_FTMO_2STEP_SWING, ...V16_SR_BOUNCE, ...V17_STAGED_NEWS_OVERRIDE };
    cachedParams.leverage = HARD_LIMITS.leverage;
    cachedParams.maxDrawdownPct = HARD_LIMITS.maxDrawdownPct;
    cachedParams.startingBalance = HARD_LIMITS.startingBalance;
    await storage.setLockedParams(cachedParams);
  }
  return { ...cachedParams };
}

export async function updateLockedParams(newParams: Record<string, any>): Promise<Record<string, any>> {
  const current = await getLockedParams();
  const merged = { ...current, ...newParams };
  merged.leverage = HARD_LIMITS.leverage;
  merged.maxDrawdownPct = HARD_LIMITS.maxDrawdownPct;
  if (!merged.startingBalance || merged.startingBalance < HARD_LIMITS.minStartingBalance) merged.startingBalance = HARD_LIMITS.startingBalance;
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
