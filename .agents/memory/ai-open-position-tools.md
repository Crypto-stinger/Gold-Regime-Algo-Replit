---
name: AI open-position management tools
description: How the AI advisor manages OPEN live trades (amend SL/TP, partial/full close) without corrupting equity accounting or double-acting with the autonomous manager.
---

# AI open-position management tools

The AI advisor chat can act on an ALREADY-OPEN cTrader position via three tools
(amend_position_sltp, close_position, partial_close_position) → three LiveTrader
methods (aiAmendPositionSLTP / aiClosePosition / aiPartialClosePosition) + a private
resolveManagedPosition helper. These are separate from manualTrade (entries only,
flat-only guard) and execute live regardless of scout mode (chat is a deliberate act).

## Rules that MUST hold (each caused a real review failure or is a landmine)

- **Partial close must set `tp1Done: true` (+ `trailAnchor: price`) in the same DB
  write.** Otherwise `managePositions()` still sees `!tp1Done && rNow>=triggerR` and
  takes its OWN second partial on the same position. Setting tp1Done also hands the
  runner to ATR trailing — the desired behavior.
  **Why:** the autonomous onPriceUpdate manager and the chat tool both scale out → double-action.

- **Durability: persist realized partial P&L to the DB BEFORE mutating in-memory
  equity (dailyPnl/totalPnl/peak).** On restart totalPnl re-derives from the DB, so the
  DB is the first writer. If there is NO DB trade row, do NOT touch in-memory equity —
  skip it and let reconcile/deal-history backfill recover, or it diverges on restart.

- **Full close relies on reconcile + deal-history backfill** to close the DB row and
  recover realized P&L (same path as the daily-halt close). Don't hand-close the DB row.

- **Log every action to ai_overrides with the RESOLVED positionId**, not the raw tool
  arg. positionId may be omitted when exactly one position is open; the methods infer it
  and return it. updateAiOverrideOutcome keys win/loss by position_id, so a null there
  orphans the learning outcome.

- SL/TP: round to 2 decimals (price precision, distinct from spot decode scale); reject
  a stop/target on the wrong side of price (would trigger instantly). amend goes through
  ctrader-api.amendPositionSLTP (AMEND_POSITION_SLTP_REQ=2110, relative-field-safe) —
  reuse it, never reinvent. Passing only stopLoss leaves TP unchanged (broker behavior
  the break-even code already depends on).
