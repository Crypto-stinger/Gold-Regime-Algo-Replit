/**
 * Guards `extractPublishedAt()` — the parser that reads an analyst idea's REAL
 * publish time off its TradingView detail page. Task #30 proved the grader
 * *uses* `published_at` when present; this test proves we can actually EXTRACT
 * it from the page in the first place.
 *
 * Why this matters: TradingView periodically reshuffles its markup. If a layout
 * change breaks JSON-LD / <time datetime> / og-meta extraction, `published_at`
 * silently becomes NULL for every new idea and the whole platform reverts to
 * scrape-time grading — the exact fairness bug #19/#30 set out to prevent, with
 * nothing to catch it. These fixtures pin the four supported extraction paths
 * plus the must-return-undefined fallback so such a regression fails loudly.
 *
 * Run: tsx server/__tests__/publish-time-parser.test.ts
 */

import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { pool } from "../storage";
import { extractPublishedAt } from "../goldviewfx-fetcher";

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

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf-8");

// Compare two ISO strings by their instant (tolerant of +00:00 vs Z etc.).
const sameInstant = (a: string | undefined, b: string) =>
  a !== undefined && Date.parse(a) === Date.parse(b);

async function main() {
  console.log("\nextractPublishedAt() TradingView layout-parser check\n");

  console.log("1. JSON-LD datePublished");
  const jsonLd = extractPublishedAt(fixture("tradingview-jsonld.html"));
  check("extracts datePublished from JSON-LD", sameInstant(jsonLd, "2026-03-14T08:15:00.000Z"),
    `got=${jsonLd}`);

  console.log("2. <time datetime=\"...\"> attribute");
  const timeAttr = extractPublishedAt(fixture("tradingview-time-datetime.html"));
  check("extracts publish time from <time datetime>", sameInstant(timeAttr, "2026-03-14T13:42:00Z"),
    `got=${timeAttr}`);

  console.log("3. article:published_time meta");
  const articleMeta = extractPublishedAt(fixture("tradingview-article-meta.html"));
  check("extracts article:published_time meta", sameInstant(articleMeta, "2026-03-14T06:00:00+00:00"),
    `got=${articleMeta}`);

  console.log("4. og:*_time meta");
  const ogMeta = extractPublishedAt(fixture("tradingview-og-meta.html"));
  check("extracts og published/updated time meta", sameInstant(ogMeta, "2026-03-14T11:05:00Z"),
    `got=${ogMeta}`);

  console.log("5. Return value is a normalized ISO string");
  check("JSON-LD result is a valid ISO-8601 instant",
    typeof jsonLd === "string" && jsonLd === new Date(jsonLd).toISOString(),
    `got=${jsonLd}`);

  console.log("6. No timestamp anywhere → undefined (grader falls back to fetched_at)");
  const none = extractPublishedAt(fixture("tradingview-no-timestamp.html"));
  check("returns undefined when the page has no publish time", none === undefined,
    `got=${none}`);

  console.log("7. Malformed/unparseable timestamps → undefined (no crash, safe fallback)");
  const bad = extractPublishedAt(fixture("tradingview-malformed-timestamp.html"));
  check("returns undefined for garbage timestamps instead of a bad date", bad === undefined,
    `got=${bad}`);

  console.log("8. Empty document → undefined");
  const empty = extractPublishedAt("");
  check("returns undefined for empty HTML", empty === undefined, `got=${empty}`);
}

main()
  .then(async () => {
    console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
    await pool.end().catch(() => {});
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch(async (err) => {
    console.error("\nFATAL test error:", err);
    await pool.end().catch(() => {});
    process.exit(1);
  });
