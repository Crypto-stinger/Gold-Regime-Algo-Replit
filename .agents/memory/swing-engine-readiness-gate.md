---
name: Swing-engine live redesign readiness gate
description: Why the live engine swing-first redesign stays deferred — the live dataset has no real win/loss outcomes to design on.
---

# Swing-engine live redesign readiness gate

The "redesign the live trading engine toward an actual swing model" work is
**precondition-gated**: it may only happen once the live dataset contains enough
*real* wins AND losses to backtest a bespoke strategy. V12 Learning Mode exists
specifically to collect that dataset first; doing the redesign on thin data is
explicitly forbidden.

**Rule:** Before attempting the swing-engine redesign, verify the live dataset has
a meaningful count of trades with non-NULL, non-zero realized P&L (actual broker
fills that won or lost). If they're absent, defer — make no engine changes.

**Why:** As of June 30, 2026 the production `live_trades` table held 18 rows over
~1 month but **0 real wins, 0 real losses, $0 realized P&L**. 16 of 18 were
phantom closes (`pnl IS NULL`, notes `"auto-reconciled: no matching broker
position"` — the broker never actually held the position); the other 2 had
`pnl = 0.00`. So there was literally no evidence to design or validate a swing
model on. User chose to defer and keep V12 Learning Mode running.

**Deeper blocker:** The dataset is not just *young* — it is *not capturing
outcomes at all*. Almost every bot trade reconciles to "no matching broker
position", so more calendar time alone will NOT grow a usable dataset. The real
unblocker is fixing fill/P&L capture (see reconcile-orphan-trades.md and
live-trade-pnl-backfill.md), not waiting longer.

**How to apply:** When this deferred task resurfaces, first re-run the readiness
check (count live_trades with real win/loss P&L). If still phantom-dominated,
the fill-capture problem must be solved before the swing redesign is even
possible. Any eventual engine change must respect HARD LIMITS (leverage 10, max
DD 25%, balance >= $3000) and go through the locked-params proposal/approval flow
— no silent engine changes.
