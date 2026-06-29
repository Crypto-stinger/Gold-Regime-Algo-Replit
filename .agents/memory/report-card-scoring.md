---
name: Bot report-card self-scoring
description: Design intent of the performance score that motivates the daily-review AI
---

The bot grades itself with a 0–100 "report card" (server/performance-score.ts), surfaced on the dashboard and injected into the daily self-review AI prompt as a reward signal it should grow over time.

**Rule:** The score must reward *durable* performance (steady profit, win rate, low drawdown, day-to-day consistency — no single lucky day carrying it) and must FALL when drawdown rises or one day dominates. The AI is explicitly told never to chase the score by taking more risk.

**Why:** User wanted a simple "scoreboard / reward" so the bot can measure itself, but explicitly rejected tightening risk params or adopting strict prop-firm rules for the $3k account. The score is purely additive measurement — it must never become an incentive to break the HARD LIMITS (leverage 10, maxDD 25, balance>=3000) or override the V12 Learning Mode strategy.

**How to apply:** If you adjust the scoring weights or add components, keep risk-control penalties intact and keep the anti-gaming framing in the daily-review prompt. Score reads full closed live_trades history (large limit) so it is lifetime, not a rolling window.
