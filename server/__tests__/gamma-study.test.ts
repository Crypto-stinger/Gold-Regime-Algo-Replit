/**
 * Leakage and proxy-alignment guards for the research-only Gold gamma study.
 *
 * Run: npx tsx server/__tests__/gamma-study.test.ts
 */
import type { Candle } from "../../shared/schema";
import {
  activeGammaLevels,
  alignGammaLevels,
  classifyPreEntryRegime,
  distinctGammaSnapshotCount,
  gammaFilterDecision,
  parseGammaObservationsCsv,
  summarizeStudyTrades,
} from "../gamma-study";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

const header = "snapshot_id,observed_at,available_at,source,source_url,contract,expiry,strike,level_type,level_price_gc,gc_reference_price,xau_reference_price,gamma_sign,notes";
const validRow = "2026-08-03-am,2026-08-03T12:00:00Z,2026-08-03T12:15:00Z,Example export,https://example.test,GCZ6,2026-12-29,3400,call_wall,3410,3400,3397,positive,";

console.log("Gamma sample contract and timestamp validation:");
const parsed = parseGammaObservationsCsv(`${header}\n${validRow}`);
check("accepts a complete dated GC observation", parsed.observations.length === 1 && parsed.errors.length === 0, JSON.stringify(parsed));
const aligned = alignGammaLevels(parsed.observations);
check("maps GC level by contemporaneous additive basis", aligned[0]?.levelPriceXau === 3407, String(aligned[0]?.levelPriceXau));
check("does not activate a future snapshot", activeGammaLevels(aligned, "2026-08-03T12:14:59Z").length === 0);
check("activates exactly at available_at", activeGammaLevels(aligned, "2026-08-03T12:15:00Z").length === 1);
check("expires stale snapshot", activeGammaLevels(aligned, "2026-08-05T01:00:00Z").length === 0);
check(
  "does not blend simultaneous snapshots from different exports",
  activeGammaLevels([{ ...aligned[0], snapshotId: "vendor-b" }, ...aligned], "2026-08-03T12:15:00Z").length === 0,
);

const invalid = parseGammaObservationsCsv(`${header}\n2026-08-03-am,2026-08-03T12:00:00Z,2026-08-03T11:00:00Z,Example,https://example.test,GC1!,2026-12-29,3400,call_wall,3410,3400,3397,positive,`);
check("rejects impossible availability and non-dated contract", invalid.observations.length === 0 && invalid.errors.length === 1, invalid.errors.join("; "));
const dateOnly = parseGammaObservationsCsv(`${header}\n2026-08-03-am,2026-08-03,2026-08-03,Example,https://example.test,GCZ6,2026-12-29,3400,call_wall,3410,3400,3397,positive,`);
check("rejects date-only timestamps that could hide lookahead", dateOnly.observations.length === 0 && dateOnly.errors.length === 1, dateOnly.errors.join("; "));
const staggeredSnapshot = parseGammaObservationsCsv(`${header}\n${validRow}\n2026-08-03-am,2026-08-03T12:00:00Z,2026-08-03T12:20:00Z,Example export,https://example.test,GCZ6,2026-12-29,3420,put_wall,3420,3400,3397,negative,`);
check("rejects a staggered partial snapshot", staggeredSnapshot.observations.length === 0 && staggeredSnapshot.errors.some(error => error.includes("rows must share")), staggeredSnapshot.errors.join("; "));
const sixtyLevelsOneSnapshot = Array.from({ length: 60 }, (_, i) => ({ ...aligned[0], strike: 3400 + i }));
check("counts 60 levels from one export as one snapshot", distinctGammaSnapshotCount(sixtyLevelsOneSnapshot) === 1);

console.log("\nPredeclared narrow filter:");
const callWall = aligned[0];
check("blocks a buy into nearby call-wall resistance", gammaFilterDecision("buy", 3407.5, [callWall]).blocked);
check("does not block a sell at call-wall resistance", !gammaFilterDecision("sell", 3407.5, [callWall]).blocked);
const putWall = { ...callWall, levelType: "put_wall" as const };
check("blocks a sell into nearby put-wall support", gammaFilterDecision("sell", 3407.5, [putWall]).blocked);
check("does not turn gamma flip into an execution rule", !gammaFilterDecision("buy", 3407.5, [{ ...callWall, levelType: "gamma_flip" }]).blocked);

console.log("\nNo-lookahead regime and metric checks:");
const candles: Candle[] = [
  [100, 101, 102, 103, 104, 105, 106, 107, 108].map((close, i) => ({
    timestamp: `2026-08-03T${String(i).padStart(2, "0")}:00:00.000Z`,
    open: close - 0.5, high: close + 0.2, low: close - 0.8, close,
  })),
  { timestamp: "2026-08-03T09:00:00.000Z", open: 108, high: 150, low: 50, close: 50 },
].flat();
check("classifies from completed pre-entry bars only", classifyPreEntryRegime(candles, "2026-08-03T09:00:00.000Z") === "trend");
const summary = summarizeStudyTrades([{ pnl: 100 }, { pnl: -40 }, { pnl: -30 }] as any);
check("summarizes P&L and profit factor", summary.pnl === 30 && summary.profitFactor === 1.43, JSON.stringify(summary));
check("calculates sequential drawdown", summary.maxDrawdown === 70, JSON.stringify(summary));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);