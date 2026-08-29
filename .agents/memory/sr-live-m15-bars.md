---
name: Live m15 bar aggregation
description: Correct finalization of in-process 15-min bars sampled from a 60s timer in the live trader
---
The live trader builds 15-minute bars by sampling `currentPrice` every 60s inside `checkForNewBar` and rolling on slot change (`utcHour*4 + floor(min/15)`).

**Rule**: when the slot rolls, the closed bar's close must be the LAST price observed inside the old slot (tracked separately), never the first price of the new slot — and the new-slot price must not be folded into the old bar's high/low. Stamp the bar at the closed slot's boundary time.

**Why:** the first version used the new slot's price as the previous close, which distorts bounce/breakout classification exactly at S/R levels (caught by architect review).

**How to apply:** any future in-process bar builder (m5, m30…) must accumulate → finalize-with-last-sample → then seed the new bar from the current price, in that order.
