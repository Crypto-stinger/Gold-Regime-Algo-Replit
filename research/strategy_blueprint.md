# Strategy Blueprint

This is a working blueprint for replicating the architecture of a strong algorithmic portfolio without copying proprietary strategy code.

## First Target

- Account model: 100K prop-firm challenge.
- Primary instrument: XAUUSD.
- First platform path: cTrader demo, because credentials and environment are already present locally.
- Initial firm profile: FTMO 2-Step Phase 1, with Hola Prime 2-Step Prime/Pro modelled as alternatives.

## Portfolio Shape

1. Regime filter
   - Daily trend uses the last completed daily close versus EMA50.
   - Unknown or flat trend means no trade.

2. Strategy modules
   - `xau_trend_tiered_support_bounce`: buys support bounces in an uptrend.
   - `xau_trend_tiered_breakout`: buys resistance breaks in an uptrend.
   - `xau_trend_tiered_resistance_rejection`: sells resistance rejections in a downtrend.
   - `xau_trend_tiered_breakdown`: sells support breaks in a downtrend.

3. Risk tiers
   - 0.25% for weak or countertrend ideas.
   - 0.50% for normal aligned ideas.
   - 0.75% only for repeated support/resistance levels.
   - The risk governor currently caps actual per-trade risk at 0.50% for demo discipline.

4. Time filters
   - No new trades from 12:00 to 15:59 UTC.
   - Friday close and news blackout should be added before broker execution.

5. Stop conditions
   - Stop before prop-firm daily loss is threatened.
   - Stop after 3 consecutive losses.
   - Stop when rolling 20-trade profit factor falls below 1.30.
   - Keep one open position per symbol until demo data proves otherwise.

## Evidence Required Before Scaling

- 30-50 demo trades minimum.
- Journal every generated intent, approval/rejection, and actual broker result.
- Compare the same trades against FTMO and Hola Prime rule profiles.
- Validate spread, slippage, commission, swap, and timezone handling.

## Rule Sources

- FTMO trading objectives: https://ftmo.com/en/trading-objectives/
- FTMO platform support: https://ftmo.com/en/faq/which-platforms-can-i-use-for-trading/
- FTMO daily loss explainer: https://academy.ftmo.com/lesson/maximum-daily-loss/
- Hola Prime 2-Step Prime: https://holaprime.com/forex/faq/hola-prime-challenges/hola-prime-2-step-prime-challenge/
- Hola Prime 2-Step Pro: https://holaprime.com/forex/faq/hola-prime-challenges/hola-prime-2-step-pro-challenge/
- Hola Prime daily loss: https://holaprime.com/forex/faq/trading-conditions/how-does-the-daily-loss-limit-work/
- cTrader Open API endpoints: https://help.ctrader.com/open-api/proxies-endpoints/

