---
name: Today's Plan live tracking
description: How the Dashboard "Today's Plan" card decides planned-vs-live and why status is computed on read
---

The Dashboard "Today's Plan" card persists only the AI's plan levels (`trade_plans`, one row per UTC day). The live status (mode `live`/`planned`/`none`, phase, P&L) is computed on-the-fly in `GET /api/trade-plan/active`, NOT stored.

**Why:** the production deployment restarts every 1–2 hours and loses in-process state; persisting status transitions would go stale across restarts. Computing from (current price + open position + saved plan) at request time is always correct and restart-safe.

**How to apply:** when extending this feature, keep transitions derived at read time. The card flips to "live" purely because an open position exists (broker `currentPositions` first, DB open `live_trades` fallback) — don't add a persisted "is_live" flag. Plans are only saved when the AI emits a coherent BUY/SELL (SL/TP on the correct side of entry), so an incoherent or WAIT plan intentionally leaves the card empty.
