/**
 * Regression guard for the swing-vs-day-trade labeling of the AI daily plan.
 *
 * The manualPlan.entryIdea field MUST start with either 'SWING:' or
 * 'SITUATIONAL DAY TRADE:' so a human power-user can instantly tell a swing
 * base-case from a situational day trade. Today this is enforced only via the
 * daily-analysis prompt, so a prompt edit or model swap could silently drop the
 * label and nobody would notice.
 *
 * This test fails LOUDLY if:
 *  (a) the exported labeling helper stops accepting/rejecting correctly, or
 *  (b) the prompt-building code ever drops the 'SWING:' / 'SITUATIONAL DAY
 *      TRADE:' requirement.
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
} from "../ai-advisor";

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
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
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

console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
