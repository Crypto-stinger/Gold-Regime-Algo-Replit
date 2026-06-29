---
name: Reconcile must close orphan DB-open trades, not only insert
description: Why the broker-reconcile sweep has to close stale "open" live_trades rows the broker no longer holds
---

# Reconcile is bidirectional: insert AND close

**Rule:** The cTrader broker's `currentPositions` is the single source of truth for what is open. Any reconcile of `live_trades` must do BOTH directions: insert broker positions missing from the DB, AND close DB rows marked `status='open'` whose `ctrader_position_id` is not on the broker.

**Why:** The original reconcile only inserted. Combined with prod restarts (~every 1–2h) dropping in-memory close events, stale "open" orphan rows piled up. `/api/trade-plan/active` then displayed one as a phantom live trade — sometimes with NULL SL/TP or a corrupted near-zero entry price — even though the broker had zero positions.

**How to apply:**
- Close orphans by setting `status='closed'` but leave `exit_price` and `pnl` NULL — `getLiveTradeStats` filters win/loss on `pnl>0`/`pnl<=0` and reconstructs `totalPnl` from broker balance, so NULL-pnl rows never pollute stats.
- Use a grace window (~5 min from `opened_at`) so a freshly-placed order whose fill hasn't reconciled yet is not wrongly closed.
- Run the sweep at startup (after `reconcilePositions()`) AND on a low-frequency interval (~10 min, only while connected) so orphans can't accumulate during long uptime without a restart.
- On the read side, the broker is authoritative: only fall back to a DB "open" row when the broker is DISCONNECTED, and require `entry_price > 1` to reject corrupted values.
