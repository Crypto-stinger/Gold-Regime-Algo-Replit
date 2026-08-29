/**
 * Guards the "never invent learned knowledge from empty sources" guarantee.
 *
 * distillStrategyKnowledge() must NEVER fabricate a learned-edge document when
 * there is no real source material to distill from:
 *   - "no new source material" guard: materialCount === 0 && a previous doc
 *     exists → skip, keep the previous doc, do NOT call the model.
 *   - bootstrap guard: no previous doc && insufficient material (< 3 ideas, no
 *     forecasts, no reviews) → skip, store nothing, do NOT call the model.
 *
 * Strategy mirrors learned-edge.test.ts: we stub the shared OpenAI client so a
 * model call is impossible to miss (it throws + bumps a counter), and we stub
 * the source providers (analyst ideas via pool.query, graded outcomes via
 * storage.getLearnings, the previous doc via storage.getLatestLearnedKnowledge)
 * so the inputs are deterministically empty regardless of dev-DB contents.
 *
 * Run: tsx server/__tests__/empty-source-distill.test.ts
 */

import { pool, storage } from "../storage";
import { openai } from "../replit_integrations/audio/client";
import { distillStrategyKnowledge } from "../strategy-learner";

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

// ---- stubs -----------------------------------------------------------------
// Any OpenAI call on the empty-source path is a hard failure — distillation
// must short-circuit BEFORE reaching the model.
let openaiCallCount = 0;
const originalCreate = (openai.chat.completions as any).create.bind(openai.chat.completions);
(openai.chat.completions as any).create = async () => {
  openaiCallCount++;
  throw new Error("OpenAI must NOT be called when sources are empty/insufficient");
};

// Force analyst ideas to be empty by intercepting only that query; delegate
// everything else (counts, the real previous-doc reads) to the real pool.
const originalPoolQuery = pool.query.bind(pool);
(pool as any).query = async (text: any, params?: any) => {
  if (typeof text === "string" && text.includes("analyst_ideas")) {
    return { rows: [] };
  }
  return originalPoolQuery(text, params);
};

// Force graded outcomes (situation_forecast + daily_review) to be empty.
const originalGetLearnings = storage.getLearnings.bind(storage);
(storage as any).getLearnings = async () => [];

// We swap getLatestLearnedKnowledge per-scenario below.
const originalGetLatest = storage.getLatestLearnedKnowledge.bind(storage);

function restoreStubs() {
  (openai.chat.completions as any).create = originalCreate;
  (pool as any).query = originalPoolQuery;
  (storage as any).getLearnings = originalGetLearnings;
  (storage as any).getLatestLearnedKnowledge = originalGetLatest;
}

async function countKnowledgeRows(): Promise<number> {
  const { rows } = await originalPoolQuery(`SELECT COUNT(*)::int AS n FROM learned_knowledge`);
  return Number(rows[0]?.n ?? 0);
}

// ---- tests -----------------------------------------------------------------
async function main() {
  console.log("\nEmpty-source distillation guard check\n");

  // Scenario A — a previous doc exists, but there is NO new source material.
  // Expect: skip with "no new source material", keep the previous doc id, and
  // never call the model or write a new row.
  console.log("1. With a previous doc and empty sources → skip, keep previous, no model call");
  const FAKE_PREV = {
    id: 987654321,
    createdAt: new Date().toISOString(),
    content: "STRUCTURE\n- prior learned-edge content.",
    summary: "prior",
    ideaCount: 0,
    outcomeCount: 0,
  };
  (storage as any).getLatestLearnedKnowledge = async () => FAKE_PREV;

  const rowsBeforeA = await countKnowledgeRows();
  const callsBeforeA = openaiCallCount;
  const resA = await distillStrategyKnowledge({ force: true });
  const rowsAfterA = await countKnowledgeRows();

  check("no OpenAI call on empty-source path (A)", openaiCallCount === callsBeforeA,
    `calls before ${callsBeforeA}, after ${openaiCallCount}`);
  check("distillation was skipped (A)", !!resA.skipped, JSON.stringify(resA));
  check("skip reason is 'no new source material'", resA.skipped === "no new source material", resA.skipped);
  check("kept the previous doc id (no new version)", resA.id === FAKE_PREV.id,
    `expected ${FAKE_PREV.id}, got ${resA.id}`);
  check("no new learned_knowledge row written (A)", rowsAfterA === rowsBeforeA,
    `before ${rowsBeforeA}, after ${rowsAfterA}`);

  // Scenario B — NO previous doc and insufficient source material (the very
  // first run). Expect: skip with the bootstrap reason, id null, nothing stored,
  // and no model call (never hallucinate a baseline from nothing).
  console.log("2. With no previous doc and insufficient sources → bootstrap skip, store nothing, no model call");
  (storage as any).getLatestLearnedKnowledge = async () => null;

  const rowsBeforeB = await countKnowledgeRows();
  const callsBeforeB = openaiCallCount;
  const resB = await distillStrategyKnowledge({ force: true });
  const rowsAfterB = await countKnowledgeRows();

  check("no OpenAI call on bootstrap empty path (B)", openaiCallCount === callsBeforeB,
    `calls before ${callsBeforeB}, after ${openaiCallCount}`);
  check("distillation was skipped (B)", !!resB.skipped, JSON.stringify(resB));
  check("skip reason cites insufficient source material",
    (resB.skipped || "").toLowerCase().includes("insufficient source material"), resB.skipped);
  check("no doc id is returned (nothing fabricated)", resB.id === null, `got ${resB.id}`);
  check("no new learned_knowledge row written (B)", rowsAfterB === rowsBeforeB,
    `before ${rowsBeforeB}, after ${rowsAfterB}`);
}

main()
  .then(async () => {
    restoreStubs();
    console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
    await pool.end().catch(() => {});
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch(async (err) => {
    console.error("\nFATAL test error:", err);
    restoreStubs();
    await pool.end().catch(() => {});
    process.exit(1);
  });
