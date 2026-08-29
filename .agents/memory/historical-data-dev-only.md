---
name: Historical backtest data stays in dev, not prod
description: Why deep XAUUSD history (2008+) is loaded only into the dev DB and deliberately kept out of production.
---

# Deep historical price data lives in DEV only

Deep XAUUSD history (daily + hourly, back to 2008; user has silver too but only gold was loaded) is imported into the **dev** `price_data` table only. Do NOT load it into production unless the user explicitly asks for a deliberate, curated push.

**Why:** In production the AI Advisor, Auto-Tuner, Hill-Climb and Deep Optimize all run `runBacktest` over the candles held in `getCachedData()`, which is loaded from ALL rows of `price_data` (no recency cap). Loading 2008–2024 gold (a regime that tops out ~$2,500) into prod would make those tools fit the strategy to an old, lower-priced market that no longer exists (today ~$3,000–4,000) and generate more of the restrictive, backtest-driven param proposals that fight V12/V14 Learning Mode (the "trade often on live data" philosophy). Live regime/indicator calc is unaffected because it reads the recent tail of the arrays, not the old head.

**How to apply:** Keep historical CSVs dormant. The importer is a standalone one-off (`server/scripts/import-historical-gold.ts`) — it is NOT wired into server boot or deploy, so republishing never loads it. Dev already has continuous 2008→present coverage (deep history merged with the app's live-fetched recent cache) for risk-free mechanics validation. Only push a curated subset to prod when designing a bespoke strategy FROM history, or combining with accrued real live win/loss data.
