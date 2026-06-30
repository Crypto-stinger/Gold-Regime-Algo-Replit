/**
 * Regression guard for the swing-vs-day-trade labeling of the AI daily plan.
 *
 * The manualPlan.entryIdea field MUST start with either 'SWING:' or
 * 'SITUATIONAL DAY TRADE:' so a human power-user can instantly tell a swing
 * base-case from a situational day trade. Today this is enforced only via the
 * daily-analysis prompt + an output-side normalizer, so a prompt edit or model
 * swap (e.g. the pending gpt-5 upgrade) could silently drop the label and
 * nobody would notice.
 *
 * This test fails LOUDLY if:
 *  (a) the exported labeling helper stops accepting/rejecting correctly, or
 *  (b) the daily-analysis prompt-building code ever drops the 'SWING:' /
 *      'SITUATIONAL DAY TRADE:' requirement, or
 *  (c) getDailyAnalysis's OUTPUT manualPlan stops distinguishing a swing
 *      approach from a situational day trade (run for real against the dev DB
 *      with a stubbed model — no tokens, deterministic), or
 *  (d) the strategy-learner distillation prompt drops its swing-first emphasis.
 *
 * Strategy: the pure helper/source checks need no DB or model. The output
 * check stubs ONLY the shared OpenAI client (so it spends no tokens and stays
 * deterministic) and runs the real getDailyAnalysis parse/normalize path.
 *
 * Run: npx tsx server/__tests__/swing-label.test.ts
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";
import {
  SWING_LABEL,
  SITUATIONAL_DAY_TRADE_LABEL,
  MANUAL_PLAN_ENTRY_IDEA_INSTRUCTION,
  isProperlyLabeledEntryIdea,
  normalizeEntryIdea,
  getDailyAnalysis,
} from "../ai-advisor";
import { openai } from "../replit_integrations/audio/client";
import { pool } from "../storage";

// ---- tiny test harness -----------------------------------------------------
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

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function runSyncChecks() {
  console.log("\nSwing-vs-day-trade labeling guard\n");

  // 1) The helper ACCEPTS properly-labeled entry ideas.
  console.log("1. Helper accepts properly-labeled entry ideas");
  check(
    "accepts a SWING: idea",
    isProperlyLabeledEntryIdea("SWING: long from 3300 demand, TP 3360 liquidity")
  );
  check(
    "accepts a SITUATIONAL DAY TRADE: idea",
    isProperlyLabeledEntryIdea(
      "SITUATIONAL DAY TRADE: short the London sweep reclaim, tight invalidation"
    )
  );
  check(
    "accepts despite leading whitespace",
    isProperlyLabeledEntryIdea("   SWING: still labeled after trim")
  );

  // 2) The helper REJECTS unlabeled / malformed entry ideas.
  console.log("2. Helper rejects unlabeled or malformed entry ideas");
  check("rejects an unlabeled idea", !isProperlyLabeledEntryIdea("Buy gold at 3300, TP 3360"));
  check("rejects empty string", !isProperlyLabeledEntryIdea(""));
  check("rejects a lowercase 'swing:'", !isProperlyLabeledEntryIdea("swing: lower case"));
  check(
    "rejects a label that appears mid-string",
    !isProperlyLabeledEntryIdea("Idea: SWING: not at the start")
  );
  // non-string defensive guard
  check("rejects non-string input", !isProperlyLabeledEntryIdea(undefined as unknown as string));

  // 3) normalizeEntryIdea defaults unlabeled ideas to SITUATIONAL DAY TRADE:.
  console.log("3. normalizeEntryIdea defaults unlabeled ideas (conservative)");
  check(
    "leaves a properly-labeled idea untouched",
    normalizeEntryIdea("SWING: keep as-is") === "SWING: keep as-is"
  );
  const normalized = normalizeEntryIdea("Buy gold at 3300");
  check(
    "prefixes unlabeled ideas with the situational day-trade label",
    isProperlyLabeledEntryIdea(normalized) &&
      normalized.startsWith(SITUATIONAL_DAY_TRADE_LABEL),
    normalized
  );

  // 4) The labels themselves are exactly what downstream consumers expect.
  console.log("4. Label constants are exactly as expected");
  check("SWING_LABEL is 'SWING:'", SWING_LABEL === "SWING:");
  check(
    "SITUATIONAL_DAY_TRADE_LABEL is 'SITUATIONAL DAY TRADE:'",
    SITUATIONAL_DAY_TRADE_LABEL === "SITUATIONAL DAY TRADE:"
  );

  // 5) The exported prompt instruction still carries BOTH labels. This is the
  //    string interpolated into the daily-analysis prompt for manualPlan.entryIdea.
  console.log("5. Exported prompt instruction still requires both labels");
  check(
    "instruction mentions 'SWING:'",
    MANUAL_PLAN_ENTRY_IDEA_INSTRUCTION.includes("SWING:")
  );
  check(
    "instruction mentions 'SITUATIONAL DAY TRADE:'",
    MANUAL_PLAN_ENTRY_IDEA_INSTRUCTION.includes("SITUATIONAL DAY TRADE:")
  );

  // 6) The daily-analysis prompt builder still WIRES IN the labeling requirement.
  //    We read the source so this fails if a future edit drops the constant from
  //    the prompt template OR removes the swing-first directive text.
  console.log("6. ai-advisor.ts prompt builder still wires in the labeling requirement");
  const advisorSource = readFileSync(resolve(__dirname, "../ai-advisor.ts"), "utf8");
  check(
    "prompt template interpolates MANUAL_PLAN_ENTRY_IDEA_INSTRUCTION",
    advisorSource.includes("${MANUAL_PLAN_ENTRY_IDEA_INSTRUCTION}")
  );
  check(
    "source still contains the SWING-FIRST directive",
    /SWING-FIRST DIRECTIVE/.test(advisorSource)
  );
  check(
    "source still references 'SITUATIONAL DAY TRADE' in the directive",
    advisorSource.includes("SITUATIONAL DAY TRADE")
  );

  // 7) The DEFAULT manualPlan (used when the model omits manualPlan entirely, e.g.
  //    truncation/format drift) must ALSO be labeled. The fallback entryIdea is
  //    built from SITUATIONAL_DAY_TRADE_LABEL, never a raw unlabeled string.
  console.log("7. Default/fallback manualPlan.entryIdea is still labeled");
  check(
    "fallback entryIdea is built from SITUATIONAL_DAY_TRADE_LABEL",
    /entryIdea:\s*`\$\{SITUATIONAL_DAY_TRADE_LABEL\}/.test(advisorSource)
  );
  check(
    "no unlabeled bare 'Wait for clearer setup.' fallback remains",
    !advisorSource.includes('entryIdea: "Wait for clearer setup."')
  );

  // 8) The DISTILLATION prompt (strategy-learner.ts) still carries the
  //    swing-first emphasis, so the self-learning loop keeps prioritising swing
  //    / liquidity / smart-money method over scalping. A model swap or prompt
  //    rewrite that drops this would silently let the learned edge drift toward
  //    low-timeframe noise.
  console.log("8. strategy-learner.ts distillation prompt retains swing-first emphasis");
  const learnerSource = readFileSync(resolve(__dirname, "../strategy-learner.ts"), "utf8");
  check(
    "distillation prompt mentions a SWING-FIRST bias",
    /SWING-FIRST/i.test(learnerSource)
  );
  check(
    "distillation prompt frames swing as the base case",
    /SWING trading as the base case/i.test(learnerSource)
  );
  check(
    "distillation prompt treats intraday/scalping as situational/lower priority",
    /situational tool/i.test(learnerSource) && /scalping/i.test(learnerSource)
  );
}

// ---- OpenAI stub: returns a controlled manualPlan, no tokens spent ----------
const originalCreate = (openai.chat.completions as any).create.bind(openai.chat.completions);
let stubManualPlan: any = null;
(openai.chat.completions as any).create = async () => ({
  choices: [
    {
      message: {
        content: JSON.stringify({
          marketOverview: {},
          analystInsights: {},
          asianMarkets: {},
          newsEvents: {},
          automatedPlan: {},
          manualPlan: stubManualPlan,
          confidence: 6,
          summary: "test summary",
        }),
      },
    },
  ],
});

async function runOutputChecks() {
  // 9) getDailyAnalysis OUTPUT distinguishes a swing approach from a situational
  //    day trade. Runs the real parse/normalize path against the dev DB; only
  //    the model is stubbed.
  console.log("9. getDailyAnalysis output manualPlan distinguishes swing vs situational day trade");

  // (a) Model returns a properly-labeled SWING idea → output preserves it.
  stubManualPlan = {
    bias: "BULLISH",
    entryIdea: "SWING: long from 3300 H4 demand, target 3380 liquidity above equal highs",
    keyLevelsToWatch: ["3300: demand"],
    bestTimeToTrade: "London/NY",
    riskManagement: "1-2% risk",
    alternativeScenario: "stand aside below 3280",
  };
  const swingResult = await getDailyAnalysis();
  check(
    "swing entryIdea survives as a labeled SWING idea",
    isProperlyLabeledEntryIdea(swingResult.manualPlan.entryIdea) &&
      swingResult.manualPlan.entryIdea.startsWith(SWING_LABEL),
    swingResult.manualPlan.entryIdea
  );

  // (b) Model returns a properly-labeled SITUATIONAL DAY TRADE idea → preserved.
  stubManualPlan = {
    bias: "BEARISH",
    entryIdea:
      "SITUATIONAL DAY TRADE: fade the London sweep reclaim of 3320, tight invalidation above 3326",
    keyLevelsToWatch: ["3320: sweep"],
    bestTimeToTrade: "London",
    riskManagement: "1% risk",
    alternativeScenario: "skip if no reclaim",
  };
  const dayResult = await getDailyAnalysis();
  check(
    "day-trade entryIdea survives as a labeled SITUATIONAL DAY TRADE idea",
    isProperlyLabeledEntryIdea(dayResult.manualPlan.entryIdea) &&
      dayResult.manualPlan.entryIdea.startsWith(SITUATIONAL_DAY_TRADE_LABEL),
    dayResult.manualPlan.entryIdea
  );

  // (c) The two outputs are unambiguously distinguishable by their labels.
  check(
    "the two plans carry DIFFERENT swing/day-trade labels",
    swingResult.manualPlan.entryIdea.startsWith(SWING_LABEL) &&
      dayResult.manualPlan.entryIdea.startsWith(SITUATIONAL_DAY_TRADE_LABEL) &&
      !swingResult.manualPlan.entryIdea.startsWith(SITUATIONAL_DAY_TRADE_LABEL)
  );

  // (d) Model drops the label entirely (e.g. model swap / format drift) →
  //     output is conservatively normalized to a labeled idea, never bare.
  stubManualPlan = {
    bias: "NEUTRAL",
    entryIdea: "Buy gold around 3300 with a stop at 3280",
    keyLevelsToWatch: [],
    bestTimeToTrade: "London",
    riskManagement: "1% risk",
    alternativeScenario: "wait",
  };
  const unlabeledResult = await getDailyAnalysis();
  check(
    "an unlabeled model idea is normalized to a labeled one",
    isProperlyLabeledEntryIdea(unlabeledResult.manualPlan.entryIdea),
    unlabeledResult.manualPlan.entryIdea
  );

  // (e) Model omits manualPlan entirely → labeled fallback is used.
  stubManualPlan = undefined;
  const fallbackResult = await getDailyAnalysis();
  check(
    "a missing manualPlan falls back to a labeled entryIdea",
    isProperlyLabeledEntryIdea(fallbackResult.manualPlan.entryIdea),
    fallbackResult.manualPlan.entryIdea
  );
}

async function main() {
  runSyncChecks();
  try {
    await runOutputChecks();
  } finally {
    (openai.chat.completions as any).create = originalCreate;
    await pool.end().catch(() => {});
  }
  console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("\nFATAL test error:", err);
  process.exit(1);
});
