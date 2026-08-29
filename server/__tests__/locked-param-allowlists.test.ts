/**
 * Regression guard for the locked-params allow-lists.
 *
 * Every code path that writes locked trading params filters incoming keys
 * through an `allowedKeys` Set and SILENTLY DROPS anything not listed. A param
 * can exist in shared/schema.ts + DEFAULT_LOCKED_PARAMS and be fully consumed by
 * the live trader / backtest, yet still be impossible to change because it was
 * never added to one of these Sets. That is exactly how the Volume Profile filter
 * and the V13 profit-protection controls were silently un-settable — the AI's
 * "apply params" attempt reported them as "Rejected unknown keys" and a UI toggle
 * would do nothing.
 *
 * There are THREE allow-lists that must stay in sync:
 *   - server/ai-advisor.ts   apply_locked_params tool handler (AI chat path)
 *   - server/routes.ts       PUT /api/locked-params            (UI path)
 *   - server/routes.ts       PUT /api/internal/apply-params    (internal path)
 *
 * This test fails LOUDLY if any of the trading-logic-consumed params below is
 * missing from any of the three allow-lists. Pure source scan — no DB, no model.
 *
 * Run: npx tsx server/__tests__/locked-param-allowlists.test.ts
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";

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

/**
 * Extract every `allowedKeys = new Set([ ... ])` block from a source file and
 * return each as a Set of the string literals it contains. We only care about
 * the param allow-lists, so we keep blocks that mention the stable 'lotSize'
 * anchor key (present in all three).
 */
function extractAllowLists(src: string): Set<string>[] {
  const lists: Set<string>[] = [];
  const re = /allowedKeys\s*=\s*new Set\(\[([\s\S]*?)\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const body = m[1];
    const keys = new Set(
      Array.from(body.matchAll(/'([^']+)'|"([^"]+)"/g)).map((k) => k[1] ?? k[2]),
    );
    if (keys.has("lotSize")) lists.push(keys);
  }
  return lists;
}

// Params that are wired into trading logic (live-trader.ts / backtest.ts) and
// therefore MUST be settable through every allow-list.
const REQUIRED_KEYS = [
  // Volume Profile filter
  "volumeProfileEnabled",
  "volumeProfilePeriod",
  "volumeProfileBins",
  "volumeProfileValueAreaPct",
  "vpPocProximityPct",
  // Auction confirmation scoring
  "auctionConfirmEnabled",
  "auctionConfirmBlockScore",
  "auctionConfirmFullRiskScore",
  "auctionConfirmReducedRiskFactor",
  "auctionConfirmVolumeLookback",
  "auctionConfirmHighVolumeRatio",
  "auctionConfirmLowVolumeRatio",
  "auctionConfirmExpansionRangeRatio",
  // V13 profit protection
  "partialTpEnabled",
  "partialTpTriggerR",
  "partialTpFraction",
  "breakEvenAfterPartial",
  "liveTrailEnabled",
  "liveTrailAtrMult",
  // V16 S/R Bounce-or-Breakout strategy
  "strategyMode",
  "srTargetPoints",
  "srLevelLookbackDays",
  "srLevelTolerancePoints",
  "srMinTouches",
  "srZonePoints",
  "srStopBufferPoints",
  "srBreakoutBufferPoints",
  "srDailyProfitTargetUSD",
  "srMaxDailyLossUSD",
  "srLevelCooldownBars",
  "srAdaptiveTarget",
  "srTp1Points",
  "srTp1ClosePct",
  // Let-winners-run runner management (Task: stop cashing out $35 on big moves)
  "srBeAfterTp1Points",
  "srRunnerTrailAtrMult",
  "srRunnerIgnoreTarget",
];

function run() {
  console.log("\nLocked-param allow-list sync guard\n");

  const routesSrc = readFileSync(resolve(__dirname, "../routes.ts"), "utf8");
  const advisorSrc = readFileSync(resolve(__dirname, "../ai-advisor.ts"), "utf8");

  const routesLists = extractAllowLists(routesSrc);
  const advisorLists = extractAllowLists(advisorSrc);

  check(
    "routes.ts exposes exactly 2 param allow-lists (/api/locked-params + /api/internal/apply-params)",
    routesLists.length === 2,
    `found ${routesLists.length}`,
  );
  check(
    "ai-advisor.ts exposes exactly 1 param allow-list (apply_locked_params)",
    advisorLists.length === 1,
    `found ${advisorLists.length}`,
  );

  const allLists: { label: string; keys: Set<string> }[] = [
    ...routesLists.map((keys, i) => ({ label: `routes.ts allow-list #${i + 1}`, keys })),
    ...advisorLists.map((keys) => ({ label: "ai-advisor.ts apply_locked_params", keys })),
  ];

  for (const { label, keys } of allLists) {
    for (const req of REQUIRED_KEYS) {
      check(`${label} allows '${req}'`, keys.has(req), "silently dropped — add it to this Set");
    }
  }

  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

run();
