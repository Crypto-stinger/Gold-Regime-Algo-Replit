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

**Dashboard reads in-memory totals, not the DB directly.** The Daily/Account P&L
cards reflect the live trader's in-memory `dailyPnl`/`totalPnl`, which are seeded
ONCE at startup from `getTradeCountsByPeriod()` (a sum over `live_trades.pnl`).
Backfill repairs the DB rows but that alone does NOT update those in-memory fields,
so a profitable day whose closes were missed (phantom reconcile) keeps showing
$0.00 until restart. **Rule:** any path that mutates `live_trades.pnl` out-of-band
(backfill, reconcile repair) must re-pull `getTradeCountsByPeriod()` and OVERWRITE
`dailyPnl`/`totalPnl` (overwrite, not +=, so it can't double-count the realtime
`onExecution` increments) and bump `peak` monotonically. Backfill now does this when
`fixed > 0`, and since both startup and the 2-min interval call backfill, both self-heal.

**The deal-history failure mode EVOLVED — do not trust the old "demo doesn't support it" conclusion.**
There have been TWO distinct failure modes, and they look nothing alike in the logs:
  1. (OLD) `Deal history not supported on this server` / `UNSUPPORTED_MESSAGE` → the
     request was rejected outright and `_dealHistorySupported` latched false. This was
     the state when the earlier note was written.
  2. (CURRENT, root cause of the 0-P&L scoreboard) The broker DOES return a populated
     `ProtoOADealListRes` (you can literally see `GRL_AI_...` order labels in the raw
     bytes), but the payload FAILS TO SCHEMA-DECODE, so `decodeFrame` falls into the
     error-oriented "partial decoder" which emits `Partial decode of ProtoOADealListRes:
     errorCode=<binary garbage>` → `getDealHistory()` returns [] → backfill logs
     "broker returned no deal history" on a constant loop → every closed trade stays 0.
     Note: a DECODE failure does NOT match the `UNSUPPORTED_MESSAGE` string, so
     `_dealHistorySupported` stays true and it retries forever (never latches).
**Why the decode threw:** `ProtoOADeal` declared speculative high fields after
`closePositionDetail=16` (baseToUsdConversionRate=15 double, comment=17 string,
channel=18, label=19). The real broker sends different trailing fields (e.g. a varint
`moneyDigits` at 17) whose wire type mismatched the guessed schema type → protobufjs
mis-read a length prefix, desynced, and threw on the whole message. This also breaks
live close-event capture, since ProtoOAExecutionEvent nests the same ProtoOADeal.
**The fix (durable):** declare ONLY the fields we read and STOP at
`closePositionDetail=16`; protobufjs then skips every trailing broker field by its real
wire type (`reader.skipType`) and never throws, regardless of what cTrader appends.
Do NOT re-add speculative high fields to ProtoOADeal. Regression-guarded by
`server/__tests__/deal-decode.test.ts` (encodes a broker-like list with extra fields +
a NEGATIVE-profit loss, decodes with the production schema). This is unverifiable in dev
(no OAuth) — confirm in production after republish: the `Partial decode of
ProtoOADealListRes` errors must disappear and closed-row P&L must populate (incl. losses).
**CONFIRMED IN PRODUCTION (July 2026 republish):** zero `Partial decode` errors; backfill
recovered real per-trade P&L from broker deal history for the whole orphaned batch —
both losses (e.g. -$78.70, -$65.45) and wins (e.g. +$42.09, +$26.18). The trimmed-schema
approach is proven; do NOT reintroduce speculative trailing fields to ProtoOADeal.

**Dashboard P&L cards must read DB aggregates, not the in-memory trader.** Daily/Monthly
P&L and the trades-today count should come from `getTradeCountsByPeriod()`
(`pnlToday`/`pnlThisMonth`/`today`/`thisMonth`), NOT `trader.dailyPnl`/`trader.tradestoday`.
The in-memory counters are 0 until cTrader connects (~60s after boot) and reset on every
restart, which caused a "0 trades today" (in-memory) vs "12" (DB) contradiction on the
same dashboard. `trader.dailyPnl` is still the right source for the HARD-LIMIT daily-loss
risk check — don't repoint that.

**Known limits:** getDealHistory defaults to last 365 days / 500 rows (fine for the
current low trade volume; a trade orphaned beyond that window would stay unrepaired —
add pagination via hasMore if volume grows).
