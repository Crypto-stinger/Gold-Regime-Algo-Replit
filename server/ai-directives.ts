// AI Executive Directives — the AI's real authority to prevent bad trades.
//
// A directive is a persisted, logged, reversible instruction issued by the AI
// (from chat or the autonomous AI Monitor) that the live trader MUST obey
// before placing any order. Directives can only make trading MORE conservative
// — halt entries, block one side, or cut risk — never raise risk or bypass
// hard limits. Every directive carries a rationale and expires automatically
// (max 48h), so a stale directive can never freeze the bot forever.

import { pool } from "./storage";

export type DirectiveType = "halt" | "block_buys" | "block_sells" | "risk_reduce";

export interface AiDirective {
  id: number;
  type: DirectiveType;
  rationale: string;
  source: string; // 'chat' | 'monitor' | 'daily_review'
  riskMultiplier: number | null; // only for risk_reduce, 0.1–0.9
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
}

export const MAX_DIRECTIVE_HOURS = 48;

const SKIP_INIT = process.env.SKIP_DB_INIT === "1" || process.env.NODE_ENV === "test";

const tableReady: Promise<void> = SKIP_INIT
  ? Promise.resolve()
  : (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ai_directives (
          id SERIAL PRIMARY KEY,
          type TEXT NOT NULL,
          rationale TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'chat',
          risk_multiplier NUMERIC,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ NOT NULL,
          revoked_at TIMESTAMPTZ,
          revoke_reason TEXT
        )
      `);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_ai_directives_active ON ai_directives(expires_at) WHERE revoked_at IS NULL`);
    })().catch((err) => console.error("[AI Directives] table init failed:", err.message));

function rowToDirective(r: any): AiDirective {
  return {
    id: r.id,
    type: r.type,
    rationale: r.rationale,
    source: r.source,
    riskMultiplier: r.risk_multiplier === null ? null : Number(r.risk_multiplier),
    createdAt: new Date(r.created_at).toISOString(),
    expiresAt: new Date(r.expires_at).toISOString(),
    revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
    revokeReason: r.revoke_reason ?? null,
  };
}

export async function issueDirective(input: {
  type: DirectiveType;
  rationale: string;
  source: string;
  hours?: number;
  riskMultiplier?: number;
}): Promise<AiDirective> {
  await tableReady;
  const type = input.type;
  if (!["halt", "block_buys", "block_sells", "risk_reduce"].includes(type)) {
    throw new Error(`Invalid directive type: ${type}`);
  }
  // Sanitize: rationale is written by an AI and later re-injected into prompts
  // — strip control chars/newlines and cap length so it cannot smuggle
  // multi-line prompt structure or bloat contexts.
  const rationale = (input.rationale || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 500);
  if (rationale.length < 10) {
    throw new Error("A directive requires a substantive rationale (>= 10 chars) — every action must be explainable.");
  }
  let hours = Number(input.hours ?? 24);
  if (!Number.isFinite(hours) || hours <= 0) hours = 24;
  hours = Math.min(hours, MAX_DIRECTIVE_HOURS);

  let riskMultiplier: number | null = null;
  if (type === "risk_reduce") {
    riskMultiplier = Number(input.riskMultiplier ?? 0.5);
    if (!Number.isFinite(riskMultiplier)) riskMultiplier = 0.5;
    // Only allowed to CUT risk: clamp to 0.1–0.9 of normal.
    riskMultiplier = Math.min(0.9, Math.max(0.1, riskMultiplier));
  }

  // One active directive per type — a new one supersedes the old.
  // Supersede + insert run in a single transaction so a concurrent issue
  // cannot leave two active directives of the same type.
  const client = await pool.connect();
  let d: AiDirective;
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE ai_directives SET revoked_at = NOW(), revoke_reason = 'superseded by newer directive'
       WHERE type = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
      [type]
    );
    const { rows } = await client.query(
      `INSERT INTO ai_directives (type, rationale, source, risk_multiplier, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + ($5 || ' hours')::interval)
       RETURNING *`,
      [type, rationale, input.source || "chat", riskMultiplier, String(hours)]
    );
    await client.query("COMMIT");
    d = rowToDirective(rows[0]);
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
  console.log(`[AI Directives] ISSUED #${d.id} ${d.type}${riskMultiplier ? ` (risk x${riskMultiplier})` : ""} until ${d.expiresAt} — ${rationale}`);
  return d;
}

export async function revokeDirective(id: number, reason: string): Promise<AiDirective | null> {
  await tableReady;
  const { rows } = await pool.query(
    `UPDATE ai_directives SET revoked_at = NOW(), revoke_reason = $2
     WHERE id = $1 AND revoked_at IS NULL RETURNING *`,
    [id, (reason || "revoked").slice(0, 500)]
  );
  if (rows.length === 0) return null;
  const d = rowToDirective(rows[0]);
  console.log(`[AI Directives] REVOKED #${d.id} ${d.type} — ${reason}`);
  return d;
}

export async function revokeDirectivesByType(type: DirectiveType, reason: string): Promise<number> {
  await tableReady;
  const { rows } = await pool.query(
    `UPDATE ai_directives SET revoked_at = NOW(), revoke_reason = $2
     WHERE type = $1 AND revoked_at IS NULL AND expires_at > NOW() RETURNING id`,
    [type, (reason || "revoked").slice(0, 500)]
  );
  if (rows.length > 0) console.log(`[AI Directives] REVOKED ${rows.length}x ${type} — ${reason}`);
  return rows.length;
}

export async function getActiveDirectives(): Promise<AiDirective[]> {
  await tableReady;
  const { rows } = await pool.query(
    `SELECT * FROM ai_directives WHERE revoked_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC`
  );
  return rows.map(rowToDirective);
}

export async function listDirectives(limit = 50): Promise<AiDirective[]> {
  await tableReady;
  const { rows } = await pool.query(
    `SELECT * FROM ai_directives ORDER BY created_at DESC LIMIT $1`,
    [limit]
  );
  return rows.map(rowToDirective);
}

/**
 * The enforcement gate. Called by the live trader before ANY autonomous order.
 * Returns whether the trade is allowed, why not if blocked, and the risk
 * multiplier (< 1) if a risk_reduce directive is active.
 */
export async function checkDirectives(side: "buy" | "sell"): Promise<{
  allowed: boolean;
  blockReason?: string;
  riskMultiplier: number;
  active: AiDirective[];
}> {
  const active = await getActiveDirectives();
  let riskMultiplier = 1;
  for (const d of active) {
    if (d.type === "halt") {
      return { allowed: false, blockReason: `AI HALT directive #${d.id} active until ${d.expiresAt}: ${d.rationale}`, riskMultiplier: 1, active };
    }
    if (d.type === "block_buys" && side === "buy") {
      return { allowed: false, blockReason: `AI directive #${d.id} blocks BUY entries until ${d.expiresAt}: ${d.rationale}`, riskMultiplier: 1, active };
    }
    if (d.type === "block_sells" && side === "sell") {
      return { allowed: false, blockReason: `AI directive #${d.id} blocks SELL entries until ${d.expiresAt}: ${d.rationale}`, riskMultiplier: 1, active };
    }
    if (d.type === "risk_reduce" && d.riskMultiplier) {
      riskMultiplier = Math.min(riskMultiplier, d.riskMultiplier);
    }
  }
  return { allowed: true, riskMultiplier, active };
}

/** Compact human summary for prompts/UI. */
export function summarizeDirectives(active: AiDirective[]): string {
  if (active.length === 0) return "None active.";
  return active
    .map((d) => `#${d.id} ${d.type.toUpperCase()}${d.riskMultiplier ? ` (risk x${d.riskMultiplier})` : ""} until ${d.expiresAt} [${d.source}] — ${d.rationale}`)
    .join("\n");
}
