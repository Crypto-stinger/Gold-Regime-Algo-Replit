---
name: Async execution-handler idempotency
description: Why cTrader onExecution close/fill handling needs per-position dedup guards placed before the first await
---

# Per-position idempotency guards must sit BEFORE the first await

cTrader's `onExecution` handler is wired fire-and-forget on an event emitter. When the
handler is `async`, multiple events can run concurrently and interleave at every `await`.

**Rule:** any state that must happen at-most-once per position (recording a fill, counting
a close into totalPnl/dailyPnl/consecutiveLosses) must be guarded by a synchronous
`Set.has()/add()` check placed BEFORE the first `await` in that branch. Because JS is
single-threaded, the sync check+add runs atomically within one event before control yields,
so a second concurrent event for the same position is reliably skipped.

**Why:** the fill branch was always safe (its `recordedFillPositionIds.add` is pre-await).
Making the close branch async introduced an interleave window; without a matching
`recordedClosePositionIds` guard a duplicate POSITION_CLOSED event could double-count P&L.

**How to apply:** if you add a new at-most-once side effect in an async emitter handler,
add/extend a per-id Set guard and keep the check+add above any `await`.
