---
name: cTrader xauDigits vs spot scale
description: Why spot-price decoding and SL/TP precision must use SEPARATE digit values for XAUUSD on cTrader
---

# Two different "digits" for cTrader XAUUSD — never conflate them

cTrader exposes two unrelated scaling concepts that both look like "digits":

1. **Spot price scale** — `ProtoOASpotEvent.bid/ask` arrive as integers scaled by 1e5
   (1/100000 of price unit). Gold ~4021.77 arrives as ~402177000, so decoding needs
   divide by 10^5. Auto-calibration finds this by testing which power of 10 lands the
   price in [1000, 15000]. For gold this is **5**.

2. **Symbol price precision** — `ProtoOASymbol.digits` is the number of decimals the
   price is quoted to. For XAUUSD this is typically **2** (cent precision). This drives
   the SL/TP `relStep = 10^(5 - digits)` used to round `relativeStopLoss`/
   `relativeTakeProfit` to a valid tick.

**The bug (fixed):** a single field `xauDigits` was used for BOTH. Symbol lookup set it
to 2 (correct precision), then the first spot tick's auto-calibration overwrote it to 5.
That made `relStep = 10^(5-5) = 1`, so SL/TP distances were no longer rounded to whole
cents → sub-cent stops like 4038.004 → broker rejects with
**"Relative stop loss has invalid precision."**

**Fix:** dedicated `spotScaleDigits` (calibrated, =5) for decoding spot prices; keep
`xauDigits` strictly as symbol price precision (from `symbol.digits`, default 2) for
`relStep`. Calibration must never touch `xauDigits`.

**Why it matters:** rounding SL/TP to a COARSER step is always accepted by the broker;
a FINER step than the symbol allows is rejected. So `relStep` must derive from price
precision, never from the spot integer scale.
