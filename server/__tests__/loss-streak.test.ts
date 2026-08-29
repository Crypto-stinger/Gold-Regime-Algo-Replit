/**
 * Loss-streak circuit-breaker guard: restore across restarts, 12h decay, and
 * partial-close net-loss classification.
 *
 * WHAT this locks in:
 *  (a) storage.getTrailingConsecutiveLosses counts a trailing run of losing
 *      closed trades correctly — including a trade that took a partial TP but
 *      closed at a NET loss. Closed rows' pnl ALREADY includes partial_pnl
 *      (closeLiveTradeByPositionId writes pnl = final-leg pnl + partial_pnl),
 *      so the restore query must NOT add partial_pnl again. Double-counting
 *      flips a net-loss partial trade into a "win" and silently breaks the
 *      streak restore.
 *  (b) A win as the most recent close resets the restored streak to 0.
 *  (c) Losses older than the 12h window are ignored (the DB-side decay).
 *  (d) LiveTrader.effectiveConsecutiveLosses decays the in-memory streak 12h
 *      after the last loss (so a persisted streak can't deadlock entries),
 *      and BOTH entry gates (legacy evaluateEntry + SR evaluateSREntry) use
 *      the decaying accessor, not the raw counter.
 *  (e) The close handler resets the streak + lastLossAt on a win and bumps
 *      both on a loss (source-level guard).
 *
 * DB strategy: the real getTrailingConsecutiveLosses SQL runs against a
 * throwaway Postgres SCHEMA (loss_streak_test) with its own live_trades table.
 * We point DATABASE_URL's search_path at that schema BEFORE importing
 * server/storage.ts, so the production pool + query code run unmodified while
 * never touching the real public.live_trades rows. NODE_ENV=test keeps
 * storage's startup DDL disabled.
 *
 * Run: npx tsx server/__tests__/loss-streak.test.ts
 */

import pg from "pg";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";

process.env.NODE_ENV = "test";

const RAW_URL = process.env.DATABASE_URL;
if (!RAW_URL) {
  console.error("loss-streak.test: DATABASE_URL is not set — this suite needs a reachable Postgres.");
  process.exit(1);
}

const SCHEMA = "loss_streak_test";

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

function hoursAgo(h: number): Date {
  return new Date(Date.now() - h * 3600_000);
}

// ── 1) Create the sandbox schema with an admin connection (default search_path)
const admin = new pg.Pool({ connectionString: RAW_URL, connectionTimeoutMillis: 8000 });
await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
await admin.query(`CREATE SCHEMA ${SCHEMA}`);
await admin.query(`
  CREATE TABLE ${SCHEMA}.live_trades (
    id SERIAL PRIMARY KEY,
    opened_at TIMESTAMPTZ NOT NULL,
    closed_at TIMESTAMPTZ,
    side TEXT NOT NULL,
    entry_price NUMERIC NOT NULL,
    exit_price NUMERIC,
    volume NUMERIC NOT NULL DEFAULT 100,
    pnl NUMERIC,
    partial_pnl NUMERIC DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open',
    ctrader_position_id TEXT,
    trade_decision_id INTEGER,
    pnl_reconciled_at TIMESTAMPTZ
  )
`);

// ── 2) Point the production pool at the sandbox schema, THEN import storage.
const sep = RAW_URL.includes("?") ? "&" : "?";
process.env.DATABASE_URL = `${RAW_URL}${sep}options=${encodeURIComponent(`-c search_path=${SCHEMA}`)}`;
const { storage, pool } = await import("../storage");

// Sanity: the storage pool really resolves live_trades inside the sandbox schema.
const st = await pool.query(`SELECT to_regclass('live_trades')::text AS t, current_schemas(false) AS s`);
check(
  "storage pool search_path targets the sandbox schema",
  st.rows[0].t != null && String(st.rows[0].s).includes(SCHEMA),
  `to_regclass('live_trades')=${st.rows[0].t}, search_path=${st.rows[0].s}`
);

// A genuine broker-confirmed breakeven must settle, not permanently block new
// entries merely because its P&L is exactly zero.
await pool.query(`
  INSERT INTO live_trades (opened_at, closed_at, side, entry_price, volume, pnl, status, ctrader_position_id)
  VALUES (NOW() - INTERVAL '1 hour', NOW(), 'buy', 3300, 100, 0, 'closed', 'zero-confirmed')
`);
let needsPnl = await storage.listClosedTradesNeedingPnl();
check("unconfirmed zero-P&L close is queued for broker reconciliation", needsPnl.some(t => t.ctrader_position_id === "zero-confirmed"));
await pool.query(`UPDATE live_trades SET pnl_reconciled_at = NOW() WHERE ctrader_position_id = 'zero-confirmed'`);
needsPnl = await storage.listClosedTradesNeedingPnl();
check("broker-confirmed zero-P&L close clears reconciliation pending state", !needsPnl.some(t => t.ctrader_position_id === "zero-confirmed"));
await pool.query(`TRUNCATE live_trades RESTART IDENTITY`);

type Row = {
  closedHoursAgo?: number;
  pnl?: number | null;
  partialPnl?: number;
  status?: string;
};
async function seed(rows: Row[]) {
  await pool.query(`TRUNCATE live_trades RESTART IDENTITY`);
  for (const r of rows) {
    const closedAt = r.closedHoursAgo != null ? hoursAgo(r.closedHoursAgo) : null;
    await pool.query(
      `INSERT INTO live_trades (opened_at, closed_at, side, entry_price, exit_price, pnl, partial_pnl, status)
       VALUES ($1, $2, 'buy', 3300, 3295, $3, $4, $5)`,
      [hoursAgo((r.closedHoursAgo ?? 0) + 1), closedAt, r.pnl ?? null, r.partialPnl ?? 0, r.status ?? "closed"]
    );
  }
}

console.log("\n[1] Restore: trailing run of losses counts correctly");
{
  // Oldest→newest: win 8h ago, then losses at 6h / 4h / 2h.
  await seed([
    { closedHoursAgo: 8, pnl: 40 },
    { closedHoursAgo: 6, pnl: -25 },
    { closedHoursAgo: 4, pnl: -18 },
    { closedHoursAgo: 2, pnl: -33 },
  ]);
  const r = await storage.getTrailingConsecutiveLosses();
  check("streak counts the 3 trailing losses (win before them stops the run)", r.streak === 3, `got ${r.streak}`);
  check("lastLossAt is the NEWEST loss (~2h ago)", r.lastLossAt != null && Math.abs(r.lastLossAt.getTime() - hoursAgo(2).getTime()) < 60_000, `got ${r.lastLossAt}`);
}

console.log("\n[2] Partial-close net loss: pnl already includes partial_pnl — no double-count");
{
  // Trade took a +$30 partial TP, then the runner lost $50: stored pnl = -20
  // (net, ALREADY including the +30 partial), partial_pnl = 30. Double-counting
  // (-20 + 30 = +10) would misclassify this as a win and zero the streak.
  await seed([
    { closedHoursAgo: 5, pnl: -25 },
    { closedHoursAgo: 2, pnl: -20, partialPnl: 30 },
  ]);
  const r = await storage.getTrailingConsecutiveLosses();
  check("net-loss trade with a partial TP counts as a LOSS (streak 2)", r.streak === 2, `got ${r.streak} — partial_pnl is being double-counted`);

  // And the mirror case: a partial trade that ended NET positive is a win.
  await seed([
    { closedHoursAgo: 5, pnl: -25 },
    { closedHoursAgo: 2, pnl: 10, partialPnl: 30 }, // final leg -20, partial +30 → net +10
  ]);
  const r2 = await storage.getTrailingConsecutiveLosses();
  check("net-win trade with a partial TP resets the streak", r2.streak === 0, `got ${r2.streak}`);
}

console.log("\n[3] Win reset: a winning most-recent close restores streak 0");
{
  await seed([
    { closedHoursAgo: 6, pnl: -25 },
    { closedHoursAgo: 4, pnl: -18 },
    { closedHoursAgo: 2, pnl: 55 },
  ]);
  const r = await storage.getTrailingConsecutiveLosses();
  check("streak is 0 when the newest close is a win", r.streak === 0, `got ${r.streak}`);
  check("lastLossAt is null when streak is 0", r.lastLossAt === null, `got ${r.lastLossAt}`);
}

console.log("\n[4] 12h window: stale losses don't restore a streak");
{
  await seed([
    { closedHoursAgo: 15, pnl: -25 },
    { closedHoursAgo: 13, pnl: -18 },
  ]);
  const r = await storage.getTrailingConsecutiveLosses();
  check("losses older than 12h are ignored (streak 0)", r.streak === 0, `got ${r.streak}`);

  // Mixed: one fresh loss inside the window on top of stale ones → streak 1.
  await seed([
    { closedHoursAgo: 15, pnl: -25 },
    { closedHoursAgo: 3, pnl: -18 },
  ]);
  const r2 = await storage.getTrailingConsecutiveLosses();
  check("only the in-window loss counts (streak 1)", r2.streak === 1, `got ${r2.streak}`);

  // Open trades and NULL-pnl rows must never count.
  await seed([
    { closedHoursAgo: 2, pnl: -25, status: "open" },
    { closedHoursAgo: 1, pnl: null },
  ]);
  const r3 = await storage.getTrailingConsecutiveLosses();
  check("open rows and NULL-pnl rows are excluded", r3.streak === 0, `got ${r3.streak}`);
}

// ── In-memory decay: LiveTrader.effectiveConsecutiveLosses ──────────────────
console.log("\n[5] 12h in-memory decay unblocks the entry gates");
{
  const { LiveTrader } = await import("../live-trader");
  const apiStub = { getStatus: () => ({ balance: 1000 }), currentPositions: [], isConnected: false } as any;
  const trader: any = new LiveTrader(apiStub);

  trader.consecutiveLosses = 3;
  trader.lastLossAt = Date.now() - 11 * 3600_000; // 11h ago — still inside window
  check("streak still active 11h after the last loss", trader.effectiveConsecutiveLosses() === 3, `got ${trader.effectiveConsecutiveLosses()}`);

  trader.lastLossAt = Date.now() - 13 * 3600_000; // 13h ago — expired
  check("streak decays to 0 once the last loss is >12h old", trader.effectiveConsecutiveLosses() === 0);
  check("decay clears the counter itself", trader.consecutiveLosses === 0 && trader.lastLossAt === null);

  // Restored-from-DB shape: a streak with no lastLossAt must NOT decay
  // (fail-safe: without a timestamp we keep the brake on).
  trader.consecutiveLosses = 2;
  trader.lastLossAt = null;
  check("streak without a lastLossAt timestamp does not silently decay", trader.effectiveConsecutiveLosses() === 2);
}

// ── Execution-level: rejection attribution must be broker-label exact ───────
console.log("\n[5a] Unrelated broker rejection cannot detach a pending decision");
{
  const { LiveTrader } = await import("../live-trader");
  const apiStub = { getStatus: () => ({ balance: 1000 }), currentPositions: [], isConnected: false, on: () => {} } as any;
  const originalUpdateOutcome = storage.updateTradeDecisionOutcome;
  const outcomes: Array<{ id: number; outcome: string }> = [];
  (storage as any).updateTradeDecisionOutcome = async (id: number, outcome: string) => {
    outcomes.push({ id, outcome });
  };
  try {
    const trader: any = new LiveTrader(apiStub);
    trader.pendingOrderInFlight = true;
    trader.pendingTradeDecisionId = 77;
    trader.pendingOrderLabel = "GRL_expected_77";

    await trader.onExecution({ executionType: 4, order: { label: "GRL_unrelated_88" } });
    check(
      "unrelated rejection leaves the expected pending decision intact",
      trader.pendingOrderInFlight && trader.pendingTradeDecisionId === 77 && trader.pendingOrderLabel === "GRL_expected_77" && outcomes.length === 0,
      JSON.stringify({ inFlight: trader.pendingOrderInFlight, id: trader.pendingTradeDecisionId, label: trader.pendingOrderLabel, outcomes }),
    );

    await trader.onExecution({ executionType: 4, order: { label: "GRL_expected_77" } });
    await new Promise(resolve => setTimeout(resolve, 0));
    check(
      "matching labelled rejection finalizes only the expected decision",
      !trader.pendingOrderInFlight && trader.pendingTradeDecisionId === null && trader.pendingOrderLabel === null &&
        outcomes.length === 1 && outcomes[0].id === 77 && outcomes[0].outcome === "rejected",
      JSON.stringify({ inFlight: trader.pendingOrderInFlight, id: trader.pendingTradeDecisionId, label: trader.pendingOrderLabel, outcomes }),
    );
  } finally {
    (storage as any).updateTradeDecisionOutcome = originalUpdateOutcome;
  }
}

// ── Execution-level: partial-close net outcome drives the LIVE streak ───────
console.log("\n[5b] Live close handler judges the NET position (final leg + banked partial)");
{
  const { LiveTrader } = await import("../live-trader");
  const apiStub = { getStatus: () => ({ balance: 1000 }), currentPositions: [], isConnected: false, on: () => {} } as any;

  async function seedOpenPosition(posId: string, partialPnl: number, decisionId?: number) {
    await pool.query(
      `INSERT INTO live_trades (opened_at, side, entry_price, volume, partial_pnl, status, ctrader_position_id, trade_decision_id)
       VALUES (NOW() - INTERVAL '1 hour', 'buy', 3300, 100, $1, 'open', $2, $3)`,
      [partialPnl, posId, decisionId ?? null]
    );
  }
  // A synthetic cTrader POSITION_CLOSED event whose closing-leg profit is
  // `finalLegPnl` dollars (closePositionDetail.profit is in cents).
  function closeEvent(posId: string, finalLegPnl: number) {
    return {
      executionType: 5,
      position: {
        positionId: Number(posId),
        positionStatus: 2,
        price: 3300,
        tradeData: { tradeSide: 1, volume: 100 },
      },
      deal: {
        positionId: Number(posId),
        executionPrice: 3300 + finalLegPnl,
        closePositionDetail: { entryPrice: 3300, profit: Math.round(finalLegPnl * 100), swap: 0, commission: 0 },
      },
    };
  }

  await pool.query(`TRUNCATE live_trades RESTART IDENTITY`);
  const trader: any = new LiveTrader(apiStub);
  trader.consecutiveLosses = 2;
  trader.lastLossAt = Date.now() - 3600_000;

  // Net WIN with a partial: banked +30, runner -20 → net +10 must RESET the live streak.
  await seedOpenPosition("910001", 30);
  await trader.onExecution(closeEvent("910001", -20));
  check("net-winning partial trade RESETS the live streak (final leg lost)", trader.consecutiveLosses === 0, `got ${trader.consecutiveLosses}`);
  check("net-winning partial trade clears lastLossAt", trader.lastLossAt === null);

  // Net LOSS with a partial: banked +30, runner -50 → net -20 must EXTEND the streak.
  await seedOpenPosition("910002", 30);
  await trader.onExecution(closeEvent("910002", -50));
  check("net-losing partial trade EXTENDS the live streak", trader.consecutiveLosses === 1, `got ${trader.consecutiveLosses}`);
  check("net-losing partial trade stamps lastLossAt", trader.lastLossAt != null && Date.now() - trader.lastLossAt < 10_000);

  // The close handler persists the closed row fire-and-forget — wait for both
  // rows to land before checking restore parity.
  for (let i = 0; i < 50; i++) {
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM live_trades WHERE status = 'closed'`);
    if (rows[0].n >= 2) break;
    await new Promise(r => setTimeout(r, 100));
  }

  // Live vs restore parity: the two closed rows (net +10 then net -20) must
  // restore the SAME streak the live handler ended with.
  const restored = await storage.getTrailingConsecutiveLosses();
  check("post-restart restore matches the live streak (parity)", restored.streak === trader.consecutiveLosses, `restore=${restored.streak} live=${trader.consecutiveLosses}`);

  // No-partial loss still extends normally.
  await seedOpenPosition("910003", 0);
  await trader.onExecution(closeEvent("910003", -15));
  check("plain (no-partial) loss extends the streak", trader.consecutiveLosses === 2, `got ${trader.consecutiveLosses}`);
}

// ── Decision-stream label: outcome AND displayed pnl must be NET ─────────────
console.log("\n[5c] Decision-stream outcome uses NET position P&L (label + amount)");
{
  const { LiveTrader } = await import("../live-trader");
  const apiStub = { getStatus: () => ({ balance: 1000 }), currentPositions: [], isConnected: false, on: () => {} } as any;

  async function seedOpenPosition(posId: string, partialPnl: number, decisionId?: number) {
    await pool.query(
      `INSERT INTO live_trades (opened_at, side, entry_price, volume, partial_pnl, status, ctrader_position_id, trade_decision_id)
       VALUES (NOW() - INTERVAL '1 hour', 'buy', 3300, 100, $1, 'open', $2, $3)`,
      [partialPnl, posId, decisionId ?? null]
    );
  }
  function closeEvent(posId: string, finalLegPnl: number) {
    return {
      executionType: 5,
      position: {
        positionId: Number(posId),
        positionStatus: 2,
        price: 3300,
        tradeData: { tradeSide: 1, volume: 100 },
      },
      deal: {
        positionId: Number(posId),
        executionPrice: 3300 + finalLegPnl,
        closePositionDetail: { entryPrice: 3300, profit: Math.round(finalLegPnl * 100), swap: 0, commission: 0 },
      },
    };
  }

  await pool.query(`TRUNCATE live_trades RESTART IDENTITY`);
  const trader: any = new LiveTrader(apiStub);

  // Capture the decision-outcome write instead of hitting trade_decisions.
  const calls: { outcome: string; pnl?: number }[] = [];
  const origUpdate = storage.updateTradeDecisionOutcome.bind(storage);
  (storage as any).updateTradeDecisionOutcome = async (_id: number, outcome: string, pnl?: number) => {
    calls.push({ outcome, pnl });
  };

  try {
    // Break-even winner: banked +30 partial, runner -4.33 → net +25.67.
    // Must be labelled "win" with the NET amount, not "loss -$4.33".
    await seedOpenPosition("920001", 30, 12345);
    await trader.onExecution(closeEvent("920001", -4.33));
    await new Promise(resolve => setTimeout(resolve, 20));
    const c = calls[calls.length - 1];
    check("break-even winner is labelled WIN in the decision stream", c?.outcome === "win", `got ${c?.outcome}`);
    check("decision-stream P&L is NET (+partials), not the final leg", c?.pnl != null && Math.abs(c.pnl - 25.67) < 0.01, `got ${c?.pnl}`);

    // Net loser with a partial: banked +30, runner -50 → labelled loss, net -20.
    await seedOpenPosition("920002", 30, 12346);
    await trader.onExecution(closeEvent("920002", -50));
    await new Promise(resolve => setTimeout(resolve, 20));
    const c2 = calls[calls.length - 1];
    check("net-losing partial trade is labelled LOSS", c2?.outcome === "loss", `got ${c2?.outcome}`);
    check("net-loss decision-stream P&L is the NET amount", c2?.pnl != null && Math.abs(c2.pnl - -20) < 0.01, `got ${c2?.pnl}`);
  } finally {
    (storage as any).updateTradeDecisionOutcome = origUpdate;
  }
}

// ── Source-level guards on live-trader.ts ────────────────────────────────────
console.log("\n[6] Source guards: both entry gates use the decaying accessor");
{
  const src = readFileSync(resolve(__dirname, "..", "live-trader.ts"), "utf8");

  const gateUses = src.match(/this\.effectiveConsecutiveLosses\(\)\s*>=\s*LOCKED_PARAMS\.maxConsecutiveLosses/g) || [];
  check(
    "both evaluateEntry and evaluateSREntry gate on effectiveConsecutiveLosses()",
    gateUses.length >= 2,
    `found ${gateUses.length} gate(s) using the decaying accessor — a gate is using the raw counter`
  );
  check(
    "no entry gate compares the RAW counter against maxConsecutiveLosses",
    !/this\.consecutiveLosses\s*>=\s*LOCKED_PARAMS\.maxConsecutiveLosses/.test(src),
    "a gate bypasses the 12h decay"
  );
  check(
    "a losing close bumps the streak AND stamps lastLossAt",
    /this\.consecutiveLosses\+\+;\s*\n\s*this\.lastLossAt = Date\.now\(\);/.test(src)
  );
  check(
    "a winning close resets the streak AND clears lastLossAt",
    /this\.consecutiveLosses = 0;\s*\n\s*this\.lastLossAt = null;/.test(src)
  );
  check(
    "restart restore pulls streak + lastLossAt from storage.getTrailingConsecutiveLosses",
    /storage\.getTrailingConsecutiveLosses\(\)/.test(src) && /restored\.lastLossAt/.test(src)
  );
}

console.log("\n[7] Source guard: restore SQL must not double-count partial_pnl");
{
  const storageSrc = readFileSync(resolve(__dirname, "..", "storage.ts"), "utf8");
  const fnMatch = storageSrc.match(/getTrailingConsecutiveLosses[\s\S]{0,1200}?\n  \}/);
  check("getTrailingConsecutiveLosses exists in storage.ts", !!fnMatch);
  if (fnMatch) {
    check(
      "restore query does NOT add partial_pnl to pnl (pnl already includes it)",
      !/COALESCE\(pnl, 0\)\s*\+\s*COALESCE\(partial_pnl, 0\)/.test(fnMatch[0]),
      "double-counting partial_pnl flips net-loss partial trades into wins"
    );
  }
}

// ── Cleanup ──────────────────────────────────────────────────────────────────
await pool.end().catch(() => {});
await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
await admin.end();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
