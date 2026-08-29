/**
 * Unit tests for the locked-param safety-direction classifier + the AI chat
 * apply_locked_params safety gate.
 *
 * Motivating incident (July 29, 2026 prod logs): AI chat directly applied
 * avoidHoursEnabled true→false, srMinTouches 2→1, srTp1Points 10→3 — all
 * loosening — without operator approval. These must now be classified as
 * "loosening" and diverted to the proposals flow.
 *
 * Pure logic + source-scan tests — no DB, no model.
 *
 * Run: npx tsx server/__tests__/param-safety.test.ts
 */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";
import {
  classifyParamChange,
  classifyLockedParamChanges,
  SAFETY_DIRECTION,
} from "../param-safety";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("\nParam safety-direction classifier\n");

// ── The exact July 29 incident changes must be LOOSENING ─────────────
check("avoidHoursEnabled true→false is loosening",
  classifyParamChange("avoidHoursEnabled", true, false) === "loosening");
check("srMinTouches 2→1 is loosening",
  classifyParamChange("srMinTouches", 2, 1) === "loosening");
check("srTp1Points 10→3 is loosening",
  classifyParamChange("srTp1Points", 10, 3) === "loosening");

// ── The reverse direction must be TIGHTENING (stays direct-apply) ────
check("avoidHoursEnabled false→true is tightening",
  classifyParamChange("avoidHoursEnabled", false, true) === "tightening");
check("srMinTouches 1→2 is tightening",
  classifyParamChange("srMinTouches", 1, 2) === "tightening");
check("srTp1Points 3→10 is tightening",
  classifyParamChange("srTp1Points", 3, 10) === "tightening");

// ── higherLoosens keys ────────────────────────────────────────────────
check("riskPerTradePct 1→2 is loosening", classifyParamChange("riskPerTradePct", 1, 2) === "loosening");
check("riskPerTradePct 2→1 is tightening", classifyParamChange("riskPerTradePct", 2, 1) === "tightening");
check("maxDailyLossPct 2→5 is loosening", classifyParamChange("maxDailyLossPct", 2, 5) === "loosening");
check("maxDailyLossPct 5→2 is tightening", classifyParamChange("maxDailyLossPct", 5, 2) === "tightening");
check("maxConsecutiveLosses 3→6 is loosening", classifyParamChange("maxConsecutiveLosses", 3, 6) === "loosening");
check("maxDrawdownPct 8→12 is loosening", classifyParamChange("maxDrawdownPct", 8, 12) === "loosening");
check("leverage 20→30 is loosening", classifyParamChange("leverage", 20, 30) === "loosening");

// ── lowerLoosens keys ─────────────────────────────────────────────────
check("postLossCooldownBars 4→0 is loosening", classifyParamChange("postLossCooldownBars", 4, 0) === "loosening");
check("newsBeforeMin 30→5 is loosening", classifyParamChange("newsBeforeMin", 30, 5) === "loosening");
check("newsBeforeMin 5→30 is tightening", classifyParamChange("newsBeforeMin", 5, 30) === "tightening");
check("enabling post-news override is loosening", classifyParamChange("newsOverrideEnabled", false, true) === "loosening");
check("shortening post-news hard block is loosening", classifyParamChange("newsHardBlockAfterMin", 10, 5) === "loosening");
check("extending post-news conditional window is loosening", classifyParamChange("newsConditionalAfterMin", 60, 90) === "loosening");
check("lowering post-news auction score is loosening", classifyParamChange("newsOverrideMinAuctionScore", 55, 45) === "loosening");
check("raising post-news override risk is loosening", classifyParamChange("newsOverrideRiskFactor", 0.5, 0.75) === "loosening");

// ── falseLoosens keys (guards) ────────────────────────────────────────
check("gapFilterEnabled true→false is loosening", classifyParamChange("gapFilterEnabled", true, false) === "loosening");
check("reduceSizeAfterLoss true→false is loosening", classifyParamChange("reduceSizeAfterLoss", true, false) === "loosening");
check("atrRiskScaleEnabled false→true is tightening", classifyParamChange("atrRiskScaleEnabled", false, true) === "tightening");
check("partialTpEnabled true→false is loosening", classifyParamChange("partialTpEnabled", true, false) === "loosening");
check("liveTrailEnabled true→false is loosening", classifyParamChange("liveTrailEnabled", true, false) === "loosening");

// ── avoidHoursUTC (blocklist) set semantics ───────────────────────────
check("avoidHoursUTC add hours is tightening",
  classifyParamChange("avoidHoursUTC", [21, 22], [21, 22, 23, 0]) === "tightening");
check("avoidHoursUTC remove hours is loosening",
  classifyParamChange("avoidHoursUTC", [21, 22, 23, 0], [21, 22]) === "loosening");
check("avoidHoursUTC swap hours is loosening (conservative)",
  classifyParamChange("avoidHoursUTC", [21, 22], [23, 0]) === "loosening");

// ── peakHoursUTC (allowlist) set semantics ────────────────────────────
check("peakHoursUTC remove hours is tightening",
  classifyParamChange("peakHoursUTC", [8, 9, 13, 14], [8, 9]) === "tightening");
check("peakHoursUTC add hours is loosening",
  classifyParamChange("peakHoursUTC", [8, 9], [8, 9, 13, 14]) === "loosening");

// ── malformed values on safety keys are conservative (loosening) ──────
check("non-numeric value on numeric safety key is loosening",
  classifyParamChange("riskPerTradePct", 1, "high" as any) === "loosening");
check("non-boolean value on boolean safety key is loosening",
  classifyParamChange("avoidHoursEnabled", true, "off" as any) === "loosening");

// ── session-mode enum semantics ───────────────────────────────────────
check("sessionMode London→All is loosening", classifyParamChange("sessionMode", "London", "All") === "loosening");
check("sessionMode London→London+NewYork is loosening", classifyParamChange("sessionMode", "London", "London+NewYork") === "loosening");
check("sessionMode All→London is tightening", classifyParamChange("sessionMode", "All", "London") === "tightening");
check("sessionMode Asian+London+NewYork→London+NewYork is tightening", classifyParamChange("sessionMode", "Asian+London+NewYork", "London+NewYork") === "tightening");
check("sessionMode London→Asian (swap) is loosening (conservative)", classifyParamChange("sessionMode", "London", "Asian") === "loosening");
check("sessionMode unknown mode is loosening (conservative)", classifyParamChange("sessionMode", "London", "Weekend" as any) === "loosening");

// ── entry window (0 = disabled = widest) ──────────────────────────────
check("entryWindowBars 2→6 is loosening", classifyParamChange("entryWindowBars", 2, 6) === "loosening");
check("entryWindowBars 2→0 (disable) is loosening", classifyParamChange("entryWindowBars", 2, 0) === "loosening");
check("entryWindowBars 0→3 (enable) is tightening", classifyParamChange("entryWindowBars", 0, 3) === "tightening");
check("entryWindowBars 6→2 is tightening", classifyParamChange("entryWindowBars", 6, 2) === "tightening");

// ── entry-quality thresholds ──────────────────────────────────────────
check("wickRatio 1.5→0.5 is loosening", classifyParamChange("wickRatio", 1.5, 0.5) === "loosening");
check("minRangeATR 0.5→0.2 is loosening", classifyParamChange("minRangeATR", 0.5, 0.2) === "loosening");
check("maxTrendATRRatio 1.5→2.5 is loosening", classifyParamChange("maxTrendATRRatio", 1.5, 2.5) === "loosening");
check("volumeProfileEnabled true→false is loosening", classifyParamChange("volumeProfileEnabled", true, false) === "loosening");
check("auctionConfirmEnabled true→false is loosening", classifyParamChange("auctionConfirmEnabled", true, false) === "loosening");
check("auctionConfirmBlockScore 32→20 is loosening", classifyParamChange("auctionConfirmBlockScore", 32, 20) === "loosening");
check("auctionConfirmFullRiskScore 55→45 is loosening", classifyParamChange("auctionConfirmFullRiskScore", 55, 45) === "loosening");
check("auctionConfirmReducedRiskFactor 0.5→0.75 is loosening", classifyParamChange("auctionConfirmReducedRiskFactor", 0.5, 0.75) === "loosening");

// ── profit-protection tuning ──────────────────────────────────────────
check("partialTpTriggerR 1→2 is loosening", classifyParamChange("partialTpTriggerR", 1, 2) === "loosening");
check("partialTpFraction 0.5→0.25 is loosening", classifyParamChange("partialTpFraction", 0.5, 0.25) === "loosening");
check("liveTrailAtrMult 1.5→3 is loosening", classifyParamChange("liveTrailAtrMult", 1.5, 3) === "loosening");
check("trailingStopTriggerR 1→2 is loosening", classifyParamChange("trailingStopTriggerR", 1, 2) === "loosening");
check("srTp1ClosePct 50→25 is loosening", classifyParamChange("srTp1ClosePct", 50, 25) === "loosening");
check("partialTpTriggerR 2→1 is tightening", classifyParamChange("partialTpTriggerR", 2, 1) === "tightening");

// ── neutral behavior ──────────────────────────────────────────────────
check("unmapped key (rewardRatio) is neutral", classifyParamChange("rewardRatio", 4, 2) === "neutral");
check("equal values are neutral even for safety keys", classifyParamChange("riskPerTradePct", 1, 1) === "neutral");

// ── bucket classifier ─────────────────────────────────────────────────
const buckets = classifyLockedParamChanges({
  avoidHoursEnabled: { from: true, to: false },
  srMinTouches: { from: 1, to: 3 },
  rewardRatio: { from: 4, to: 3 },
});
check("classifyLockedParamChanges buckets loosening",
  buckets.loosening.length === 1 && buckets.loosening[0] === "avoidHoursEnabled");
check("classifyLockedParamChanges buckets tightening",
  buckets.tightening.length === 1 && buckets.tightening[0] === "srMinTouches");
check("classifyLockedParamChanges buckets neutral",
  buckets.neutral.length === 1 && buckets.neutral[0] === "rewardRatio");

// ── source-scan guard: ai-advisor's apply path must use the gate ──────
const __dirname2 = dirname(fileURLToPath(import.meta.url));
const advisorSrc = readFileSync(resolve(__dirname2, "../ai-advisor.ts"), "utf8");
check("ai-advisor.ts imports classifyLockedParamChanges in apply_locked_params path",
  /classifyLockedParamChanges/.test(advisorSrc) && /param-safety/.test(advisorSrc),
  "the AI chat direct-apply handler no longer routes through the safety gate");
check("ai-advisor.ts diverts loosening changes to a proposal",
  /saveLockedParamsProposal\(\{[\s\S]{0,400}ai-chat-safety-gate/.test(advisorSrc),
  "loosening changes must be saved as a pending locked_params proposal");

// ── map sanity: every mapped key is in the AI allow-list scope ────────
for (const key of Object.keys(SAFETY_DIRECTION)) {
  check(`SAFETY_DIRECTION key '${key}' appears in ai-advisor allow-list`,
    new RegExp(`['"]${key}['"]`).test(advisorSrc),
    "mapped key is not settable via the AI chat — remove or fix the allow-list");
}

// ── COMPLETE INVENTORY: every AI-settable key must be consciously
//    classified — either mapped in SAFETY_DIRECTION or explicitly listed
//    here as safety-neutral. A new allow-list key that is neither will
//    FAIL this test, forcing a deliberate classification decision.
const EXPECTED_NEUTRAL = new Set([
  // regime-detection / strategy shape (no widening of eligibility or risk)
  "atrPeriod", "atrStopMultiplier", "rewardRatio", "compressionThreshold",
  "expansionThreshold", "rangeWidthBars", "midpointBandPct", "retestBuffer",
  "sessionORBEnabled", "strategyMode",
  // accounting / cost model
  "startingBalance", "spreadPoints", "slippagePoints", "commissionPerLot",
  // volume-profile shape (the enable toggle IS mapped)
  "volumeProfilePeriod", "volumeProfileBins", "volumeProfileValueAreaPct", "vpPocProximityPct",
  // auction scoring lookback shape (thresholds/toggle/risk factor ARE mapped)
  "auctionConfirmVolumeLookback",
  // warn-only S/R awareness (does not block trades)
  "trendSrProximityAtr", "trendSrMinDailyLookback", "trendSrMaxDailyLookback",
  // S/R strategy geometry (targets/zones, not guards)
  "srTargetPoints", "srLevelLookbackDays", "srLevelTolerancePoints", "srZonePoints",
  "srStopBufferPoints", "srBreakoutBufferPoints", "srDailyProfitTargetUSD", "srAdaptiveTarget",
]);
const allowListMatch = advisorSrc.match(/allowedKeys\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
check("found ai-advisor apply_locked_params allow-list", !!allowListMatch);
if (allowListMatch) {
  const allowedKeys = Array.from(allowListMatch[1].matchAll(/'([^']+)'|"([^"]+)"/g)).map(m => m[1] ?? m[2]);
  check("allow-list is non-trivial", allowedKeys.length > 40, `found ${allowedKeys.length}`);
  for (const key of allowedKeys) {
    check(`allow-list key '${key}' is classified (mapped or explicitly neutral)`,
      key in SAFETY_DIRECTION || EXPECTED_NEUTRAL.has(key),
      "add it to SAFETY_DIRECTION or, if genuinely safety-neutral, to EXPECTED_NEUTRAL");
  }
  // No stale neutral entries either.
  for (const key of Array.from(EXPECTED_NEUTRAL)) {
    check(`EXPECTED_NEUTRAL key '${key}' still in allow-list and unmapped`,
      allowedKeys.includes(key) && !(key in SAFETY_DIRECTION));
  }
}

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
