---
name: Trend signal support/resistance awareness
description: The live trader logs warnings when trend breakout signals are near major daily support/resistance levels, but does NOT block the trade. Awareness only — the breakout logic decides.
---

## What it does

Before generating a trend BUY or SELL signal, `generateSignal()` in `server/live-trader.ts` scans the last 40–100 daily bars to find:
- **Nearest support** = highest daily low that is below current price
- **Nearest resistance** = lowest daily high that is above current price

It then **logs a warning** if the trade would fight a nearby structural level, but lets the breakout logic proceed:
- **Trend SELL warns** if price is within `trendSrProximityAtr` ATRs of strong support
- **Trend BUY warns** if price is within `trendSrProximityAtr` ATRs of strong resistance

The warning is captured in `entryReasoning.srWarning` so the AI daily review can see it.

## Why awareness, not blocking

The user's July 2026 short at $3997 (near what looked like support at $3990) actually paid off — the bot's breakout logic was correct. Blocking would have prevented a profitable trade. Awareness lets the bot:
1. **Log the risk** for the decision stream and daily review
2. **Still take the trade** if the breakout logic says go
3. **Learn over time** whether trades near support/resistance are winners or losers

## Tunable parameters

| Param | Default | Description |
|-------|---------|-------------|
| `trendSrProximityAtr` | 1.5 | How many ATRs away triggers the warning. |
| `trendSrMinDailyLookback` | 40 | Minimum daily bars needed before the check runs (~2 months). |
| `trendSrMaxDailyLookback` | 100 | Maximum daily bars scanned for swing levels (~5 months). |

These are locked params, so the AI Advisor can adjust them.

## Why daily bars

Daily highs/lows represent the most significant structural levels. H4/H1 swing points are too noisy — every minor pullback creates a "level" that isn't actually significant.

## Related memory
- [BREAKOUT OVERRIDE threshold](trend-breakout-override.md) — The regime classification that triggers trend mode.
