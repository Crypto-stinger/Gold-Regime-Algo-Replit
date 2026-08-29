---
name: Heikin Ashi trend-bot verdict
description: Mechanical HA 5/15-min trend-following backtested as a losing/break-even standalone strategy on 2026 gold minute data.
---

The Chairman trades manually off Heikin Ashi 5-min charts and asked for a bot version. A full sweep (server/ha-backtest.ts + server/scripts/run-ha-backtest.ts, 14 variants: confirm bars 2–4, strong-candle filter, exit after 1–3 opposite flips, 5-min vs 15-min, ATR stops 1.5–2.5) on real M1 data (2026-03-22→07-30, $100K, 0.5% risk) found:

- Every 5-min variant lost money (PF 0.24–0.89); best 15-min variants only break even (PF ~1.01, ~30% WR).
- V16 S/R baseline over the SAME window: +$7,488, 48.8% WR, PF 1.69, 41 trades.
- Architect review verified no lookahead/cost-model artifact after normalizing the daily-loss rail (gross-loss, like V16) and exit slippage (half, like V16).

**Why:** HA flip exits on 5-min churn ~800–950 trades in 4 months; spread+whipsaw eat the edge. The Chairman's manual success comes from discretion (which flips to act on), not the mechanical rule.

**How to apply:** don't build a standalone HA entry engine. The promising direction is HA 15-min colour as a confirmation FILTER on V16 S/R entries (only take bounces aligned with the HA trend) — untested as of 2026-07-31.
