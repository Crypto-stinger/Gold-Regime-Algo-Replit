/**
 * Regression: dashboard P&L totals must not double-count partial take-profits.
 *
 * WHAT this locks in:
 *  Closed live_trades rows store pnl = final-leg pnl + partial_pnl (set by
 *  closeLiveTradeByPositionId). So every closed-row aggregate must use pnl
 *  alone. Adding partial_pnl again for a closed row would inflate totals and
 *  flip a net-loss partial trade into an apparent win.
 *
 *  Specifically tested:
 *  (a) getTradeCountsByPeriod — pnlAllTime for a closed partial-TP trade equals
 *      the stored pnl, not pnl + partial_pnl.
 *  (b) getLiveTradeStats — totalPnl and wins/losses classification use stored
 *      pnl alone.
 *  (c) Open rows with a banked partial ARE counted via partial_pnl (correct —
 *      their pnl column is NULL or 0 while the position is running).
 *  (d) A closed net-loss partial-TP trade counts as a loss, not a win.
 *
 * DB strategy: mirrors loss-streak.test.ts — a throwaway Postgres schema
 * (partial_pnl_dashboard_test) hosts the live_trades table. DATABASE_URL is
 * patched with search_path BEFORE importing storage so the production pool
 * runs unmodified against the sandbox.
 *
 * Run: npx tsx server/__tests__/partial-pnl-dashboard.test.ts
 */

import pg from "pg";

process.env.NODE_ENV = "test";

const RAW_URL = process.env.DATABASE_URL;
if (!RAW_URL) {
  console.error(
    "partial-pnl-dashboard.test: DATABASE_URL is not set — this suite needs a reachable Postgres."
  );
  process.exit(1);
}

const SCHEMA = "partial_pnl_dashboard_test";

// ── tiny test harness ──────────────────────────────────────────────────────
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

// ── 1) Create sandbox schema ───────────────────────────────────────────────
const admin = new pg.Pool({ connectionString: RAW_URL, connectionTimeoutMillis: 8000 });
await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
await admin.query(`CREATE SCHEMA ${SCHEMA}`);
await admin.query(`
  CREATE TABLE ${SCHEMA}.live_trades (
    id SERIAL PRIMARY KEY,
    opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at TIMESTAMPTZ,
    side TEXT NOT NULL DEFAULT 'buy',
    entry_price NUMERIC NOT NULL DEFAULT 3300,
    exit_price NUMERIC,
    volume NUMERIC NOT NULL DEFAULT 100,
    pnl NUMERIC,
    partial_pnl NUMERIC NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open',
    symbol TEXT NOT NULL DEFAULT 'XAUUSD',
    ctrader_position_id TEXT
  )
`);

// ── 2) Point the production pool at the sandbox, THEN import storage ───────
const sep = RAW_URL.includes("?") ? "&" : "?";
process.env.DATABASE_URL = `${RAW_URL}${sep}options=${encodeURIComponent(`-c search_path=${SCHEMA}`)}`;
const { storage, pool } = await import("../storage");

// Sanity check
const st = await pool.query(
  `SELECT to_regclass('live_trades')::text AS t, current_schemas(false) AS s`
);
check(
  "storage pool search_path targets the sandbox schema",
  st.rows[0].t != null && String(st.rows[0].s).includes(SCHEMA),
  `to_regclass='${st.rows[0].t}', schemas=${st.rows[0].s}`
);

// ── helpers ────────────────────────────────────────────────────────────────
async function truncate() {
  await pool.query(`TRUNCATE live_trades RESTART IDENTITY`);
}

async function insertClosed(pnl: number, partialPnl: number) {
  await pool.query(
    `INSERT INTO live_trades (opened_at, closed_at, pnl, partial_pnl, status)
     VALUES (NOW() - INTERVAL '1 hour', NOW(), $1, $2, 'closed')`,
    [pnl, partialPnl]
  );
}

async function insertOpen(partialPnl: number) {
  await pool.query(
    `INSERT INTO live_trades (opened_at, partial_pnl, status)
     VALUES (NOW() - INTERVAL '30 minutes', $1, 'open')`,
    [partialPnl]
  );
}

// ══════════════════════════════════════════════════════════════════════════
console.log("\n[1] getTradeCountsByPeriod — closed partial-TP trade: pnl not double-counted");
{
  await truncate();

  // Trade: banked +$30 partial TP, runner closed at -$50 → net pnl = -$20.
  // closeLiveTradeByPositionId stores pnl = -$20 (already includes the +$30 partial).
  // A naive aggregate doing pnl + partial_pnl would compute -20 + 30 = +$10 (wrong).
  await insertClosed(-20, 30);

  const counts = await storage.getTradeCountsByPeriod();

  check(
    "pnlAllTime for a closed net-loss partial-TP trade equals stored pnl (-20), not pnl+partial_pnl (+10)",
    Math.abs(counts.pnlAllTime - -20) < 0.01,
    `got pnlAllTime=${counts.pnlAllTime} (expected -20)`
  );
  check(
    "allTime trade count is 1",
    counts.allTime === 1,
    `got ${counts.allTime}`
  );
}

// ══════════════════════════════════════════════════════════════════════════
console.log("\n[2] getTradeCountsByPeriod — closed net-win partial-TP trade");
{
  await truncate();

  // Trade: banked +$30 partial TP, runner closed at -$4 → net pnl = +$26.
  // Stored pnl = +$26. Double-count would give +56 (wrong).
  await insertClosed(26, 30);

  const counts = await storage.getTradeCountsByPeriod();

  check(
    "pnlAllTime for a closed net-win partial-TP trade equals stored pnl (+26), not +56",
    Math.abs(counts.pnlAllTime - 26) < 0.01,
    `got pnlAllTime=${counts.pnlAllTime} (expected 26)`
  );
}

// ══════════════════════════════════════════════════════════════════════════
console.log("\n[3] getTradeCountsByPeriod — open rows: banked partial IS counted");
{
  await truncate();

  // Closed trade contributes its stored pnl.
  await insertClosed(-20, 30);
  // Open trade has banked +$15 partial, runner still live — partial_pnl IS the contribution.
  await insertOpen(15);

  const counts = await storage.getTradeCountsByPeriod();

  // Expected: -20 (closed pnl) + 15 (open partial) = -5
  check(
    "pnlAllTime = closed pnl + open partial_pnl (no double-count)",
    Math.abs(counts.pnlAllTime - -5) < 0.01,
    `got pnlAllTime=${counts.pnlAllTime} (expected -5)`
  );
  check(
    "allTime count includes both the closed and open row",
    counts.allTime === 2,
    `got ${counts.allTime}`
  );
}

// ══════════════════════════════════════════════════════════════════════════
console.log("\n[4] getLiveTradeStats — closed net-loss partial-TP trade is a LOSS");
{
  await truncate();

  // Net pnl = -20 (already includes the +30 partial). Must count as a loss.
  await insertClosed(-20, 30);
  // A plain winner for contrast.
  await insertClosed(45, 0);

  const stats = await storage.getLiveTradeStats();

  check(
    "wins=1 (only the +45 trade)",
    stats.wins === 1,
    `got wins=${stats.wins}`
  );
  check(
    "losses=1 (the -20 net-loss partial-TP trade)",
    stats.losses === 1,
    `got losses=${stats.losses}`
  );
  check(
    "totalPnl = -20 + 45 = +25 (stored pnl only, no partial_pnl re-addition)",
    Math.abs(stats.totalPnl - 25) < 0.01,
    `got totalPnl=${stats.totalPnl} (expected 25)`
  );
}

// ══════════════════════════════════════════════════════════════════════════
console.log("\n[5] getLiveTradeStats — plain closed trade (no partial): unaffected");
{
  await truncate();

  await insertClosed(60, 0);
  await insertClosed(-35, 0);

  const stats = await storage.getLiveTradeStats();

  check(
    "wins=1, losses=1 for plain trades",
    stats.wins === 1 && stats.losses === 1,
    `wins=${stats.wins} losses=${stats.losses}`
  );
  check(
    "totalPnl = 60 + (-35) = +25",
    Math.abs(stats.totalPnl - 25) < 0.01,
    `got totalPnl=${stats.totalPnl}`
  );
}

// ══════════════════════════════════════════════════════════════════════════
console.log("\n[6] Mixed: multiple closed partial-TP trades sum to net pnl only");
{
  await truncate();

  // Three closed trades that all had partial TPs:
  //  T1: net pnl=-20, partialPnl=30 (net loss)
  //  T2: net pnl=26,  partialPnl=30 (net win)
  //  T3: net pnl=-5,  partialPnl=15 (net loss)
  // Correct total: -20 + 26 + (-5) = +1
  // Double-count total: (-20+30) + (26+30) + (-5+15) = +10+56+10 = +76 (wrong)
  await insertClosed(-20, 30);
  await insertClosed(26, 30);
  await insertClosed(-5, 15);

  const counts = await storage.getTradeCountsByPeriod();
  const stats = await storage.getLiveTradeStats();

  check(
    "getTradeCountsByPeriod pnlAllTime = +1 (sum of net pnls, no double-count)",
    Math.abs(counts.pnlAllTime - 1) < 0.01,
    `got pnlAllTime=${counts.pnlAllTime} (expected +1)`
  );
  check(
    "getLiveTradeStats totalPnl = +1",
    Math.abs(stats.totalPnl - 1) < 0.01,
    `got totalPnl=${stats.totalPnl} (expected +1)`
  );
  check(
    "getLiveTradeStats wins=1 losses=2",
    stats.wins === 1 && stats.losses === 2,
    `wins=${stats.wins} losses=${stats.losses}`
  );
}

// ── Cleanup ────────────────────────────────────────────────────────────────
await pool.end().catch(() => {});
await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
await admin.end();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
