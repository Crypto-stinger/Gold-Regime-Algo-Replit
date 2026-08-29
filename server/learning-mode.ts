// ─── Learning quarantine ──────────────────────────────────────────────────────
// While the live P&L-capture pipeline was producing phantom zero/NULL results
// (closed trades with no real profit/loss because ProtoOADealListRes failed to
// decode), the AI's self-learning actuators MUST NOT act on that corrupt data.
// If they did, they would "learn" a false no-edge conclusion from a dataset of
// fake break-even trades and tighten the strategy toward never trading.
//
// This gate pauses the two PERSISTENT learning actuators:
//   1. daily-review parameter nudges (pending locked-params proposals)
//   2. strategy-learner Learned-Edge distillation
// Observation and logging (decisions, trades, daily-review narrative, situation
// reports) continue UNAFFECTED — we only stop the AI from acting on bad data.
//
// Default is PAUSED (fail-safe). Re-enable ONLY once real win/loss P&L is
// confirmed flowing into live_trades, by setting the env var LEARNING_ENABLED=true.
export function isLearningPaused(): boolean {
  return process.env.LEARNING_ENABLED !== "true";
}

export const LEARNING_PAUSED_REASON =
  "learning paused (LEARNING_ENABLED not set) — repairing live P&L capture; AI must not learn from phantom zero-P&L data";
