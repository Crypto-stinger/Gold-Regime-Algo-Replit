---
name: Live-trade P&L backfill & dashboard data integrity
description: Why dashboard P&L/counts go wrong and how P&L is recovered from cTrader deal history
---

# Dashboard P&L/counts depend on the live_trades.pnl column being populated

Dashboard money totals (daily/monthly/total P&L, win rate) sum `live_trades.pnl`.
Counts are COUNT(*). Two failure modes corrupt this and are NOT visible in code review:

1. **Fake seed trades.** A legacy `seedHistoricalTrades()` inserted 3 demo rows
   ($192.98) with NO `ctrader_position_id`. Once real trades accrued, those seeds were
   the ONLY rows carrying a pnl value, so every total reflected fake money. Seeding is
   now a no-op; the seeds are removed by `deleteSeedTrades()` (narrowly matched on
   null position id + the 3 hardcoded entry prices so it can't touch real trades).

2. **Orphan closes leave pnl NULL.** `reconcileDbOpenTrades()` closes broker-absent
   rows (missed close events, e.g. across the ~1-2h prod restarts) WITHOUT computing
   pnl, leaving pnl/exit NULL. The entry-price bug also left some pnl=0.

**Recovery:** cTrader `getDealHistory()` keeps realized profit/swap/commission/entry/
exit per positionId permanently (money already /100). `backfillClosedTradePnl()` maps
the CLOSING deals (those with `closePositionDetail != null`) by positionId, sums
profit+swap+commission, and overwrites pnl/exit/entry for any closed trade still
missing usable P&L. It runs right after each reconcile sweep (start + 2-min interval),
so newly orphan-closed trades self-heal. It's overwrite-based and bounded by
`listClosedTradesNeedingPnl()` → no double-counting.

**Why this design (backfill instead of fixing the reconcile close branch):** one
mechanism repairs both historical bad rows and future orphans, and keeps reconcile
simple. **How to apply:** the backfill only runs when cTrader is connected (prod
only — dev has no tokens), so it can't be verified in dev; confirm after republish by
checking closed rows with (pnl IS NULL OR entry_price<=1) trend to zero.

**Known limits:** getDealHistory defaults to last 365 days / 500 rows (fine for the
current low trade volume; a trade orphaned beyond that window would stay unrepaired —
add pagination via hasMore if volume grows).
