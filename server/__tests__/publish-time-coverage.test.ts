/**
 * Guards `getPublishTimeCoverage()` — the LIVE-data complement to the offline
 * publish-time-parser fixtures. The fixtures pin the four extraction paths of
 * `extractPublishedAt()` against frozen HTML snapshots, but a REAL TradingView
 * redesign into a shape no fixture anticipated would pass that offline test
 * while every fresh idea silently records published_at = NULL — grading then
 * reverts to scrape-time (the #19/#30 fairness bug) with nothing to catch it.
 *
 * This coverage metric closes that gap: it measures the share of the newest
 * ingested analyst_ideas that carry a real published_at and flags a collapse.
 * This suite drives the REAL function against the dev DB by seeding a controlled
 * window of newest-fetched rows so the result is deterministic, then cleans up.
 *
 * Covers:
 *  1. All recent ideas carry a publish time → coverage 100%, low = false.
 *  2. No recent idea carries a publish time (layout break) → coverage 0%, low = true.
 *  3. Coverage below the threshold (3/20 = 15% < 25%) → low = true.
 *  4. Coverage above the threshold (6/20 = 30% >= 25%) → low = false.
 *  5. published_at present but empty-string counts as missing (not covered).
 *
 * Run: tsx server/__tests__/publish-time-coverage.test.ts
 */

import { pool } from "../storage";
import { getPublishTimeCoverage, loadPerSourcePublishTimeCoverage } from "../goldviewfx-fetcher";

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

// The coverage query looks at the newest N (=20) rows by fetched_at DESC. We
// seed exactly that many rows dated FAR in the future so they deterministically
// occupy the whole window regardless of real ideas already in the dev DB AND of
// any other test running concurrently (e.g. source-reliability-publish-time
// seeds year-2030 rows) — year 2999 beats every such test-era timestamp.
const SEED_BASE = "2999-01-01T00:00:00Z";
const SAMPLE = 20;
const TEST_SOURCE = `__test_pub_coverage_${Date.now()}`;
const insertedUrls: string[] = [];

async function seedWindow(withPub: number, opts: { emptyStringPub?: boolean } = {}) {
  await cleanup();
  insertedUrls.length = 0;
  for (let i = 0; i < SAMPLE; i++) {
    const url = `https://example.test/${TEST_SOURCE}/${i}`;
    insertedUrls.push(url);
    const hasPub = i < withPub;
    const pub = hasPub
      ? new Date(Date.UTC(2026, 2, 14, 8, 0, 0)).toISOString()
      : opts.emptyStringPub
        ? ""
        : null;
    await pool.query(
      `INSERT INTO analyst_ideas (source, title, url, content, published_at, fetched_at)
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz + ($7 || ' seconds')::interval)
       ON CONFLICT (url) DO UPDATE SET published_at = EXCLUDED.published_at, fetched_at = EXCLUDED.fetched_at`,
      [TEST_SOURCE, `test idea ${i}`, url, "test content long enough to be stored", pub, SEED_BASE, String(i)]
    );
  }
}

async function cleanup() {
  await pool.query(`DELETE FROM analyst_ideas WHERE source = $1`, [TEST_SOURCE]);
}

async function main() {
  console.log("\ngetPublishTimeCoverage() live layout-break detector check\n");

  console.log("1. All 20 newest ideas carry a publish time → 100%, not low");
  await seedWindow(SAMPLE);
  let c = await getPublishTimeCoverage();
  check("coverage is 100%", c.coveragePct === 100, `got=${c.coveragePct} sample=${c.sample}`);
  check("not flagged low", c.low === false, `low=${c.low}`);

  console.log("2. No newest idea carries a publish time (layout break) → 0%, low");
  await seedWindow(0);
  c = await getPublishTimeCoverage();
  check("coverage is 0%", c.coveragePct === 0, `got=${c.coveragePct}`);
  check("flagged low", c.low === true, `low=${c.low}`);

  console.log("3. 3/20 = 15% (below 25% threshold) → low");
  await seedWindow(3);
  c = await getPublishTimeCoverage();
  check("coverage is 15%", c.coveragePct === 15, `got=${c.coveragePct}`);
  check("flagged low", c.low === true, `low=${c.low}`);

  console.log("4. 6/20 = 30% (at/above 25% threshold) → not low");
  await seedWindow(6);
  c = await getPublishTimeCoverage();
  check("coverage is 30%", c.coveragePct === 30, `got=${c.coveragePct}`);
  check("not flagged low", c.low === false, `low=${c.low}`);

  console.log("5. Empty-string published_at counts as missing → 0%, low");
  await seedWindow(0, { emptyStringPub: true });
  c = await getPublishTimeCoverage();
  check("empty strings not counted as covered", c.coveragePct === 0, `got=${c.coveragePct}`);
  check("flagged low", c.low === true, `low=${c.low}`);

  // ---- per-source breakdown (single-dead-source detector) -------------------
  // The blended number above can stay healthy while ONE source's layout breaks.
  // Seed two synthetic sources — one healthy (all publish times), one broken
  // (none) — and verify the per-source loader separates them.
  console.log("6. Per-source breakdown separates a healthy source from a broken one");
  await cleanup();
  const HEALTHY = `${TEST_SOURCE}_healthy`;
  const BROKEN = `${TEST_SOURCE}_broken`;
  const seedSource = async (source: string, count: number, withPub: number) => {
    for (let i = 0; i < count; i++) {
      const url = `https://example.test/${source}/${i}`;
      insertedUrls.push(url);
      await pool.query(
        `INSERT INTO analyst_ideas (source, title, url, content, published_at, fetched_at)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz + ($7 || ' seconds')::interval)
         ON CONFLICT (url) DO UPDATE SET published_at = EXCLUDED.published_at, fetched_at = EXCLUDED.fetched_at`,
        [
          source,
          `test idea ${i}`,
          url,
          "test content long enough to be stored",
          i < withPub ? new Date(Date.UTC(2026, 2, 14, 8, 0, 0)).toISOString() : null,
          SEED_BASE,
          String(i),
        ]
      );
    }
  };
  try {
    await seedSource(HEALTHY, 10, 10);
    await seedSource(BROKEN, 10, 0);
    const per = await loadPerSourcePublishTimeCoverage();
    check(
      "healthy source shows full coverage",
      per[HEALTHY]?.sample === 10 && per[HEALTHY]?.withPub === 10,
      `got=${JSON.stringify(per[HEALTHY])}`
    );
    check(
      "broken source shows zero coverage on the same sample",
      per[BROKEN]?.sample === 10 && per[BROKEN]?.withPub === 0,
      `got=${JSON.stringify(per[BROKEN])}`
    );

    console.log("7. Per-source sample is capped at the newest 20 ideas per source");
    await seedSource(HEALTHY, 30, 30);
    const per2 = await loadPerSourcePublishTimeCoverage();
    check(
      "sample capped at 20 for a source with 30 ideas",
      per2[HEALTHY]?.sample === 20,
      `got=${JSON.stringify(per2[HEALTHY])}`
    );
  } finally {
    await pool.query(`DELETE FROM analyst_ideas WHERE source = ANY($1)`, [[HEALTHY, BROKEN]]);
  }
}

main()
  .then(async () => {
    await cleanup().catch(() => {});
    console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
    await pool.end().catch(() => {});
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch(async (err) => {
    console.error("\nFATAL test error:", err);
    await cleanup().catch(() => {});
    await pool.end().catch(() => {});
    process.exit(1);
  });
