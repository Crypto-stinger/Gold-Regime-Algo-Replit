/**
 * Guards the fairness fix from #19: source-reliability grading must score each
 * analyst's directional call from the price at their REAL publish time
 * (`published_at`), and only fall back to scrape time (`fetched_at`) when publish
 * time is missing or unparseable.
 *
 * Why this matters: an analyst who calls gold at 08:00 and whom we only scrape at
 * 20:00 must be judged on the 08:00 entry price, not the 20:00 one. A markup
 * change to the parser, or a regression in the entryTs selection / COALESCE
 * window, could silently revert to scrape-time grading and nobody would notice.
 *
 * Strategy: we stub `storage.getCandles` with a controlled 1h price timeline in
 * an isolated future era (2030) so the real analyst_ideas rows already in the dev
 * DB are all far from any candle and therefore ungradeable (skipped) — only the
 * rows THIS test controls get graded. The price V-shape is rigged so a bullish
 * call is CORRECT from the publish-time price but WRONG from the scrape-time
 * price, making the two mutually exclusive.
 *
 *   Cases 1-2 seed REAL analyst_ideas rows and run the real getSourceReliability
 *   SQL end-to-end (exercising the COALESCE(published_at, fetched_at) window).
 *   Case 3 feeds a non-empty UNPARSEABLE published_at through a pool.query
 *   intercept — such a value can never survive the query's `::timestamptz` cast
 *   in a real DB (extractPublishedAt only ever stores valid ISO or NULL), so we
 *   inject it past the query to prove the JS `Number.isNaN(pubTs)` guard still
 *   falls back to fetched_at.
 *
 * Run: tsx server/__tests__/source-reliability-publish-time.test.ts
 */

import { pool, storage } from "../storage";
import { getSourceReliability } from "../goldviewfx-fetcher";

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

// ---- controlled 1h price timeline (isolated future era) --------------------
// A V-shape: rises 2000 → 2100 over the first 24h, then falls 2100 → 2000 over
// the next 24h. Publish time sits at the bottom of the rise; scrape time sits at
// the peak just before the fall — so a bullish call is CORRECT from publish and
// WRONG from scrape.
const BASE = Date.UTC(2030, 0, 1, 0, 0, 0); // 2030-01-01T00:00:00Z
const H = 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

const T_PUB = BASE;          // i=0, close 2000  (analyst's real call time)
const T_FETCH = BASE + 24 * H; // i=24, close 2100 (when we happened to scrape it)

const syntheticCandles: { timestamp: string; open: number; high: number; low: number; close: number; volume: number }[] = [];
for (let i = 0; i <= 48; i++) {
  const close = i <= 24 ? 2000 + (i / 24) * 100 : 2100 - ((i - 24) / 24) * 100;
  syntheticCandles.push({ timestamp: iso(BASE + i * H), open: close, high: close, low: close, close, volume: 0 });
}

// Sanity: our rigged prices really do make publish-correct and scrape-wrong for
// a bullish call, so the two grading paths can't both pass by accident.
const closeAt = (ms: number) => syntheticCandles.find((c) => c.timestamp === iso(ms))!.close;
const pubMove = ((closeAt(T_PUB + 24 * H) - closeAt(T_PUB)) / closeAt(T_PUB)) * 100;   // +5%  (bullish correct)
const scrapeMove = ((closeAt(T_FETCH + 24 * H) - closeAt(T_FETCH)) / closeAt(T_FETCH)) * 100; // -4.76% (bullish wrong)

// A decisively-bullish idea per classifyDirection (bull words ≫ bear words).
const BULL_TITLE = "Gold bullish setup";
const BULL_CONTENT = "Strong bullish momentum — going long, a clean buy, big upside rally and breakout up expected.";

// ---- stub candles so ONLY our controlled rows are gradeable ----------------
const originalGetCandles = storage.getCandles.bind(storage);
(storage as any).getCandles = async (timeframe: string) =>
  timeframe === "1h" ? syntheticCandles : originalGetCandles(timeframe);

// ---- real-seed scaffolding (cases 1-2) -------------------------------------
const SRC_PUBLISH = "goldviewfx";        // case 1: publish present, publish≠scrape
const SRC_NULL = "projectsyndicate";     // case 2: null published_at → fallback
const insertedUrls: string[] = [];

async function seedIdea(source: string, suffix: string, publishedAt: string | null, fetchedAt: string) {
  const url = `https://example.test/__reliability_publish_time__/${suffix}`;
  insertedUrls.push(url);
  await pool.query(
    `INSERT INTO analyst_ideas (source, title, url, content, published_at, fetched_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (url) DO UPDATE SET published_at = EXCLUDED.published_at, fetched_at = EXCLUDED.fetched_at`,
    [source, BULL_TITLE, url, BULL_CONTENT, publishedAt, fetchedAt]
  );
}

async function cleanup() {
  try {
    if (insertedUrls.length) {
      await pool.query(`DELETE FROM analyst_ideas WHERE url = ANY($1)`, [insertedUrls]);
    }
  } catch (err: any) {
    console.error("  (cleanup warning)", err.message);
  }
}

// ---- tests -----------------------------------------------------------------
async function main() {
  console.log("\nSource-reliability publish-time grading check\n");

  check("rigged prices: bullish is CORRECT from publish time (+move)", pubMove > 0.1,
    `pubMove=${pubMove.toFixed(2)}%`);
  check("rigged prices: bullish is WRONG from scrape time (-move)", scrapeMove < -0.1,
    `scrapeMove=${scrapeMove.toFixed(2)}%`);

  // Case 1 — publish time present, distinct from scrape time. Graded from the
  // publish-time price the call must count as CORRECT; from scrape it would be
  // WRONG. So graded===1 && correct===1 proves publish time was used.
  await seedIdea(SRC_PUBLISH, "publish", iso(T_PUB), iso(T_FETCH));
  // Case 2 — no publish time: must fall back to fetched_at (here the good price).
  await seedIdea(SRC_NULL, "null", null, iso(T_PUB));

  const rel = await getSourceReliability(true);

  console.log("1. Directional call graded from the publish-time price, not scrape time");
  const rPub = rel[SRC_PUBLISH];
  check("publish-time source graded exactly the one seeded idea", rPub?.graded === 1,
    `graded=${rPub?.graded}`);
  check("publish-time source scored it CORRECT (publish price used, not scrape)", rPub?.correct === 1,
    `correct=${rPub?.correct} — if this is 0, grading regressed to scrape time`);

  console.log("2. Null published_at falls back to the scrape-time (fetched_at) price");
  const rNull = rel[SRC_NULL];
  check("null-publish source graded exactly the one seeded idea", rNull?.graded === 1,
    `graded=${rNull?.graded}`);
  check("null-publish source scored it CORRECT via fetched_at fallback", rNull?.correct === 1,
    `correct=${rNull?.correct}`);

  // Case 3 — a non-empty UNPARSEABLE published_at. This value can never reach the
  // grading loop through the real query (its `::timestamptz` cast would throw), so
  // we inject it past the reliability query via a pool.query intercept and assert
  // the JS `Number.isNaN(pubTs)` guard still falls back to fetched_at.
  console.log("3. Unparseable published_at falls back to fetched_at (JS guard)");
  const SRC_BAD = "vasilytrader";
  const originalPoolQuery = pool.query.bind(pool);
  (pool as any).query = async (text: any, params?: any) => {
    if (typeof text === "string" && text.includes("analyst_ideas") && text.includes("called_at")) {
      return {
        rows: [
          {
            source: SRC_BAD,
            title: BULL_TITLE,
            content: BULL_CONTENT,
            published_at: "not-a-real-date",
            fetched_at: iso(T_PUB),
            called_at: iso(T_PUB),
          },
        ],
      };
    }
    return originalPoolQuery(text, params);
  };

  let relBad: Record<string, { graded: number; correct: number }>;
  try {
    relBad = await getSourceReliability(true);
  } finally {
    (pool as any).query = originalPoolQuery;
  }

  const rBad = relBad[SRC_BAD];
  check("unparseable-publish source graded the idea (guard didn't drop it)", rBad?.graded === 1,
    `graded=${rBad?.graded}`);
  check("unparseable-publish source scored it CORRECT via fetched_at fallback", rBad?.correct === 1,
    `correct=${rBad?.correct} — NaN publish time must not poison the entry price`);
}

main()
  .then(async () => {
    await cleanup();
    (storage as any).getCandles = originalGetCandles;
    console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
    await pool.end().catch(() => {});
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch(async (err) => {
    console.error("\nFATAL test error:", err);
    await cleanup();
    await pool.end().catch(() => {});
    process.exit(1);
  });
