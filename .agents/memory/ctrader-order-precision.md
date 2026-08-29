---
name: cTrader relative SL/TP precision
description: Why market orders get "invalid precision" rejections and how the relative SL/TP must be rounded
---

cTrader rejects market orders with **"Relative stop loss has invalid precision"** when `relativeStopLoss`/`relativeTakeProfit` are not aligned to the symbol's price tick.

**Rule:** The relative SL/TP value (unit = 1/100000 of price) must be a multiple of `10^(5 - symbolDigits)`. For XAUUSD with digits=2 the step is 1000 (i.e. $0.01). Compute as: `relStep = 10^(5 - xauDigits)`, then `rel = max(relStep, round(distance*100000 / relStep) * relStep)`. Plain `Math.round(distance*100000)` is NOT enough — an ATR-derived stop like $14.67675 → 1467675 is not a multiple of 1000 and gets rejected.

**Why:** ATR-based stops produce distances with 3+ decimals; gold only allows 0.01 price granularity, so the raw relative value lands between valid ticks. All 4 "solid" entry signals on the live bot (June 2026) were broker-rejected for this reason while the strategy logic itself was correct — the bot decided to enter but no position was ever opened.

**How to apply:** Use `this.xauDigits` (auto-calibrated from spot/symbol detail, default 2) for the step. Applies in ctrader-api.ts where relativeStopLoss/relativeTakeProfit are set on the order fields.
