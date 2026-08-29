---
name: Daily-cap validation
description: Reducing V16 S/R from ten daily entries to three did not improve its later out-of-sample return quality.
---

Keep the V16 S/R maximum at ten entries for now. The direct three-entry-cap comparison reduced trade count and modestly reduced later drawdown, but it materially reduced later net P&L and profit factor, so it failed the agreed enablement rule.

**Why:** A lower number of trades is not an edge on its own. Enforcing a preferred frequency when it discards profitable qualifying signals can reduce account performance.

**How to apply:** Treat a daily cap change as an isolated A/B test. Enable it only if untouched later data shows better net P&L and profit factor with no worse drawdown, using the same costs and all other locked parameters unchanged.