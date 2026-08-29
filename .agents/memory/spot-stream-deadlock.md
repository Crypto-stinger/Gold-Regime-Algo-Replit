---
name: Spot-stream / spread-check trade deadlock
description: Why the live bot can silently never trade, and the safe pattern for candle-only execution
---

# Spot-stream → spread-check deadlock (live trader)

**The trap:** the live trader's spread guard treated "no live bid/ask spot data" as
"spread too wide" and blocked the trade. The cTrader spot stream drops intermittently
(and never starts in dev, which has no OAuth tokens). Result: a *permanent* "spread too
wide" state = the bot evaluates signals but never executes a single order. This is a
prime suspect any time the user reports "the bot has never traded."

**The fixes that matter (keep these intact):**
- Missing spot must NOT block trading — skip the spread check and proceed on candle data.
- Spread comparison should be a **fraction** `(ask-bid)/ask` against a fixed ceiling
  (~0.1%), NOT an absolute dollar value. Fractions are calibration-independent: if
  cTrader digit calibration is wrong, bid and ask scale together so the fraction stays
  sane while the raw dollar spread looks absurd and would falsely block.
- A spot-stream watchdog re-subscribes when ticks go silent >5s during market hours
  (gated by a market-closed check to avoid weekend re-subscribe spam).

**Why:** months of zero trades traced back to this single deadlock plus the watchdog gap.

**Critical safety coupling (do not break):** allowing candle-only trading is only safe if
order placement has a *real* reference price. `placeMarketOrder` derives relative SL/TP
from `lastSpot`; its old fallback was a synthetic `signal.stopLoss + 100` placeholder,
which produces a garbage stop distance (~always 100) and sends a malformed order.
**How to apply:** the `TradeSignal` carries `entryPrice` (the candle price its SL/TP were
computed from); order placement falls back to `entryPrice` when spot is absent, and
*refuses to send* if neither spot nor a positive `entryPrice` exists. If you ever add a
new TradeSignal construction site, set `entryPrice`, or candle-only execution silently
breaks again.
