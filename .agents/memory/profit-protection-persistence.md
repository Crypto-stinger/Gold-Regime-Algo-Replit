---
name: Profit protection persistence (partial TP / BE / ATR-trail)
description: Why the live partial-take-profit path must persist its idempotency gate to the DB before mutating in-memory P&L, and how partial P&L avoids double counting.
---

# Live profit-protection: persist-before-mutate rule

The live position manager runs every ~60s and can scale out a partial leg, move the
stop to break-even, then ATR-trail the runner. The bot restarts every 1-2h in prod and
re-derives `totalPnl` from the DB on boot, so the DB — not in-memory — is the source of
truth for realized P&L.

## Rule
After a confirmed broker partial close, persist the durability gate (`tp1_done=true` +
`partial_pnl`) to the DB **before** touching in-memory equity (`dailyPnl/totalPnl/peak`)
or amending the stop. Order: close leg → persist gate → mutate in-memory → best-effort BE amend.

**Why:** if the process restarts (or the DB write fails) in the window between the broker
close and the DB persist, the DB keeps `tp1_done=false`/`partial_pnl=0`. Then (a) restart
rehydrates `totalPnl` without the banked partial (equity under-reports), and (b) the next
manage cycle sees `tp1_done=false` with price still beyond the trigger and takes ANOTHER
partial. Persisting first shrinks the danger window to the close→persist gap and guarantees
in-memory is only mutated once the DB is durable, so restart rehydration always matches.
If the persist fails after a confirmed close, do NOT mutate in-memory — log CRITICAL and
let reconcile recover, rather than diverging.

## No-double-count invariant
- Partial close keeps `positionStatus=1`, so the final-close branch still fires later.
- `partial_pnl` is counted as "open" via `getTradeCountsByPeriod` (adds open-row partial_pnl
  to realized totals) until the row closes; `closeLiveTradeByPositionId` then folds
  `partial_pnl` into the final `pnl` and the row is no longer open. Counted exactly once
  in each state.
- In-memory adds partial at partial time and only the *runner* pnl at final close.

## Volume split guard
Skip the scale-out when either leg would fall below cTrader min (100 units = 0.01 lot);
fall back to break-even only but still set `tp1_done` so the cycle stops re-evaluating.

## Backtest parity
`backtest.ts` mirrors this: book the partial into balance at the TP1 price, reduce the
runner lot, BE + ATR-trail the remainder, final `pnl = runnerPnl + realizedPartial`, and
`resultR` risk basis uses the ORIGINAL lot (`origLotSize`), not the reduced runner lot.
New config flags default OFF in the schema so existing backtests/optimizer runs are
unchanged; the live V13 locked-params block turns them ON for live only.
