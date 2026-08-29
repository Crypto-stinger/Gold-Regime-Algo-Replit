---
name: Today's Plan live tracking
description: How the Dashboard "Today's Plan" card decides planned-vs-live and why status is computed on read
---

The Dashboard "Today's Plan" card persists only the AI's plan levels (`trade_plans`, one row per UTC day). The live status (mode `live`/`planned`/`none`, phase, P&L) is computed on-the-fly in `GET /api/trade-plan/active`, NOT stored.

**Why:** the production deployment restarts every 1–2 hours and loses in-process state; persisting status transitions would go stale across restarts. Computing from (current price + open position + saved plan) at request time is always correct and restart-safe.

**How to apply:** when extending this feature, keep transitions derived at read time. The card flips to "live" purely because an open position exists (broker `currentPositions` first, DB open `live_trades` fallback) — don't add a persisted "is_live" flag. Plans are only saved when the AI emits a coherent BUY/SELL (SL/TP on the correct side of entry), so an incoherent or WAIT plan intentionally leaves the card empty.

**Always-live chart:** the chart renders whenever candle data exists, independent of whether a plan/trade is present (mode `none` still shows candles + a "Now" line). To make a lightweight-charts H1 feed feel live, pull the last candle's close (and high/low envelope) up to the live `currentPrice` so the candlestick visually ends at "now" and the Now price-line aligns — H1 OHLC alone lags up to an hour. Header live price and the chart share the `/api/trade-plan/active` query key (React Query dedupes), with the header falling back from the price-history tick stream to `currentPrice`.
