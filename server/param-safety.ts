/**
 * Safety-direction classifier for locked-param changes.
 *
 * The AI chat's control channel over the live account must be conservative-only
 * (see ai-directives authority principle). This module classifies each proposed
 * locked-param change as:
 *
 *   - "tightening": makes the live trader MORE conservative (safe to auto-apply)
 *   - "loosening":  RELAXES a safety rail (requires explicit operator approval)
 *   - "neutral":    no safety semantics known for this key (auto-apply allowed)
 *
 * Incident that motivated this (July 29, 2026 22:18 UTC prod logs): the AI chat
 * directly applied avoidHoursEnabled true→false, srMinTouches 2→1 and
 * srTp1Points 10→3 — all loosening — with no operator approval.
 *
 * Unknown/unmapped keys are "neutral" on purpose: this gate protects SAFETY
 * rails, it is not a general change-review system (the allow-lists already
 * bound what keys are settable at all).
 */

export type ChangeDirection = "tightening" | "loosening" | "neutral";

type Rule =
  // numeric: a HIGHER value relaxes safety (e.g. riskPerTradePct)
  | "higherLoosens"
  // numeric: a LOWER value relaxes safety (e.g. srMinTouches)
  | "lowerLoosens"
  // boolean: turning the guard OFF relaxes safety (e.g. avoidHoursEnabled)
  | "falseLoosens"
  // boolean: turning the behavior ON relaxes safety (e.g. srRunnerIgnoreTarget)
  | "trueLoosens"
  // UTC-hour blocklist: REMOVING hours relaxes safety (avoidHoursUTC)
  | "blocklistHours"
  // UTC-hour allowlist: ADDING hours relaxes safety (peakHoursUTC)
  | "allowlistHours"
  // session enum: expanding the set of tradable sessions relaxes safety
  | "sessionMode"
  // entry window bars: 0 = disabled (widest); otherwise higher = wider window
  | "entryWindow";

/**
 * Per-key safety direction map. Keys absent from this map are "neutral".
 * Keep this in sync with the safety rails consumed by live-trader.ts.
 */
export const SAFETY_DIRECTION: Record<string, Rule> = {
  // ── Risk sizing ──────────────────────────────────────────────
  riskPerTradePct: "higherLoosens",
  reducedRiskPerTradePct: "higherLoosens",
  lotSize: "higherLoosens",
  leverage: "higherLoosens",
  secondTradeRiskFactor: "higherLoosens",
  atrRiskScaleFactor: "higherLoosens",
  atrRiskScaleThreshold: "higherLoosens",
  atrRiskScaleEnabled: "falseLoosens",
  reduceSizeAfterLoss: "falseLoosens",

  // ── Loss caps / circuit breakers ─────────────────────────────
  maxDailyLossPct: "higherLoosens",
  maxDrawdownPct: "higherLoosens",
  maxConsecutiveLosses: "higherLoosens",
  maxTradesPerDay: "higherLoosens",
  postLossCooldownBars: "lowerLoosens",
  srMaxDailyLossUSD: "higherLoosens",

  // ── Session / hours guards ───────────────────────────────────
  avoidHoursEnabled: "falseLoosens",
  avoidHoursUTC: "blocklistHours",
  peakHoursEnabled: "falseLoosens",
  peakHoursUTC: "allowlistHours",
  sessionMode: "sessionMode",
  entryWindowBars: "entryWindow",

  // ── Entry-quality filters ────────────────────────────────────
  srMinTouches: "lowerLoosens",
  wickRatio: "lowerLoosens",
  minRangeATR: "lowerLoosens",
  maxTrendATRRatio: "higherLoosens",
  volumeProfileEnabled: "falseLoosens",
  auctionConfirmEnabled: "falseLoosens",
  auctionConfirmBlockScore: "lowerLoosens",
  auctionConfirmFullRiskScore: "lowerLoosens",
  auctionConfirmReducedRiskFactor: "higherLoosens",
  auctionConfirmHighVolumeRatio: "lowerLoosens",
  auctionConfirmLowVolumeRatio: "lowerLoosens",
  auctionConfirmExpansionRangeRatio: "lowerLoosens",
  srReversalEnabled: "trueLoosens",
  srDisplacementEnabled: "trueLoosens",
  srDisplacementThresholdAtr: "lowerLoosens",
  gapFilterEnabled: "falseLoosens",
  gapCooldownBars: "lowerLoosens",
  gapThresholdAtr: "higherLoosens",
  newsBeforeMin: "lowerLoosens",
  newsAfterMin: "lowerLoosens",
  // News guard (Mon/Fri extra caution): turning it off, or shrinking the
  // Mon/Fri widening, loosens the pre-news entry pause.
  newsGuardEnabled: "falseLoosens",
  newsGuardMonFriExtraMin: "lowerLoosens",
  newsOverrideEnabled: "trueLoosens",
  newsHardBlockAfterMin: "lowerLoosens",
  newsConditionalAfterMin: "higherLoosens",
  newsOverrideMinAuctionScore: "lowerLoosens",
  newsOverrideRiskFactor: "higherLoosens",
  srLevelCooldownBars: "lowerLoosens",

  // ── Profit protection ────────────────────────────────────────
  trailingStopEnabled: "falseLoosens",
  trailingStopTriggerR: "higherLoosens", // trail engages later
  partialTpEnabled: "falseLoosens",
  partialTpTriggerR: "higherLoosens", // partial profit taken later
  partialTpFraction: "lowerLoosens", // less profit locked in
  breakEvenAfterPartial: "falseLoosens",
  liveTrailEnabled: "falseLoosens",
  liveTrailAtrMult: "higherLoosens", // wider trail gives back more
  srTp1ClosePct: "lowerLoosens", // smaller partial close at TP1
  // Lowering TP1 flips the live strategy toward micro-scalps (July 29
  // incident: 10→3); treat lower as loosening the vetted profit plan.
  srTp1Points: "lowerLoosens",
  // Let-winners-run controls: delaying break-even keeps the runner at full
  // risk longer, and a wider runner trail gives back more open profit.
  srBeAfterTp1Points: "higherLoosens",
  srRunnerTrailAtrMult: "higherLoosens",
  // Releasing the runner's fixed target removes a guaranteed banking point.
  srRunnerIgnoreTarget: "trueLoosens",
};

// Session-mode enum → set of sessions it makes tradable. Expanding the set of
// tradable sessions is loosening; shrinking it is tightening; unknown modes
// are treated as loosening (conservative).
const SESSION_SETS: Record<string, string[]> = {
  "London": ["L"],
  "NewYork": ["N"],
  "Asian": ["A"],
  "London+NewYork": ["L", "N"],
  "Asian+London": ["A", "L"],
  "Asian+London+NewYork": ["A", "L", "N"],
  "All": ["A", "L", "N"],
};

function toHourSet(v: unknown): Set<number> | null {
  if (!Array.isArray(v)) return null;
  const s = new Set<number>();
  for (const h of v) {
    if (typeof h !== "number" || !Number.isFinite(h)) return null;
    s.add(h);
  }
  return s;
}

function isSubset(a: Set<number>, b: Set<number>): boolean {
  for (const x of Array.from(a)) if (!b.has(x)) return false;
  return true;
}

/** Classify a single key change. Equal values are "neutral". */
export function classifyParamChange(key: string, oldVal: unknown, newVal: unknown): ChangeDirection {
  if (JSON.stringify(oldVal) === JSON.stringify(newVal)) return "neutral";
  const rule = SAFETY_DIRECTION[key];
  if (!rule) return "neutral";

  switch (rule) {
    case "higherLoosens": {
      if (typeof oldVal !== "number" || typeof newVal !== "number") return "loosening"; // un-typed change to a safety key: be conservative
      return newVal > oldVal ? "loosening" : "tightening";
    }
    case "lowerLoosens": {
      if (typeof oldVal !== "number" || typeof newVal !== "number") return "loosening";
      return newVal < oldVal ? "loosening" : "tightening";
    }
    case "falseLoosens": {
      if (typeof newVal !== "boolean") return "loosening";
      return newVal === false ? "loosening" : "tightening";
    }
    case "trueLoosens": {
      if (typeof newVal !== "boolean") return "loosening";
      return newVal === true ? "loosening" : "tightening";
    }
    case "blocklistHours": {
      const oldSet = toHourSet(oldVal);
      const newSet = toHourSet(newVal);
      if (!oldSet || !newSet) return "loosening";
      if (isSubset(oldSet, newSet)) return "tightening"; // only added blocked hours
      return "loosening"; // removed (or swapped) blocked hours
    }
    case "allowlistHours": {
      const oldSet = toHourSet(oldVal);
      const newSet = toHourSet(newVal);
      if (!oldSet || !newSet) return "loosening";
      if (isSubset(newSet, oldSet)) return "tightening"; // only removed allowed hours
      return "loosening"; // added (or swapped) allowed hours
    }
    case "sessionMode": {
      const oldSessions = typeof oldVal === "string" ? SESSION_SETS[oldVal] : undefined;
      const newSessions = typeof newVal === "string" ? SESSION_SETS[newVal] : undefined;
      if (!oldSessions || !newSessions) return "loosening"; // unknown mode: conservative
      const oldSet = new Set(oldSessions);
      const newSet = new Set(newSessions);
      if (newSessions.every(s => oldSet.has(s))) return "tightening"; // strict subset (values differ)
      if (oldSessions.every(s => newSet.has(s))) return "loosening"; // expanded sessions
      return "loosening"; // swapped sessions: conservative
    }
    case "entryWindow": {
      if (typeof oldVal !== "number" || typeof newVal !== "number") return "loosening";
      // 0 disables the window entirely = widest possible entry period.
      const oldW = oldVal === 0 ? Number.POSITIVE_INFINITY : oldVal;
      const newW = newVal === 0 ? Number.POSITIVE_INFINITY : newVal;
      return newW > oldW ? "loosening" : "tightening";
    }
  }
}

export type ClassifiedChanges = {
  tightening: string[];
  loosening: string[];
  neutral: string[];
};

/**
 * Classify a set of changes {key → {from, to}} into tightening / loosening /
 * neutral buckets. Loosening keys must go through the operator-approval
 * proposals flow; the rest may be applied directly.
 */
export function classifyLockedParamChanges(
  changes: Record<string, { from: unknown; to: unknown }>,
): ClassifiedChanges {
  const out: ClassifiedChanges = { tightening: [], loosening: [], neutral: [] };
  for (const [key, { from, to }] of Object.entries(changes)) {
    out[classifyParamChange(key, from, to)].push(key);
  }
  return out;
}
