---
name: partial_pnl accounting on closed trades
description: Closed trade rows' pnl already includes banked partial-TP pnl; win/loss classification must use the net, and never add partial_pnl twice.
---

Rule: a closed live trade's stored `pnl` is the NET position outcome (final leg + banked partial-TP pnl). Two invariants follow:
1. Aggregates/classifiers over CLOSED rows use `pnl` alone — adding `partial_pnl` again double-counts. Add `partial_pnl` only for still-OPEN rows.
2. Any live win/loss classification at close time (loss-streak brake, outcome labels) must judge the net position, not just the final leg — otherwise live behavior diverges from what a restart restores from the DB.

**Why:** double-counting once flipped a net-loss partial trade into a "win" in the restore path, and final-leg-only classification made the live brake disagree with the post-restart brake.

**How to apply:** whenever partial closes and full closes both touch P&L, keep equity accounting (partials added when taken) separate from outcome classification (always net).
