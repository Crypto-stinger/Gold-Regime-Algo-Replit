---
name: SR overnight blackout rejected
description: V16 S/R overnight entry blackout was backtested and rejected — do not re-add without new evidence.
---

An overnight entry blackout for the V16 S/R strategy (block new entries ~21:00–02:00 or 19:00–05:00 UTC) was backtested on the full Feb–Jul 2026 validation data and was WORSE on every metric (net P&L, WR, PF, and even max drawdown). Overnight entries were net profitable over the full period; the July 28–29 overnight loss cluster was a chop-regime event, not an hour-of-day edge.

**Why:** Blocking hours also disrupts trade sequencing (cooldowns, daily counters), and 6 months of data beats a 6-trade losing slice.

**How to apply:** Don't wire a session/overnight gate into the live S/R entry path without a fresh backtest showing benefit. The backtest engine + config schema retain `srOvernightBlackout*` support and a comparison script exists under `scripts/` for cheap re-evaluation if live overnight losses recur.
