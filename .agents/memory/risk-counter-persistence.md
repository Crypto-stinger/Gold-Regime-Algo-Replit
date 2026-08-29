---
name: Risk counters must survive restarts
description: In-memory live-trader risk counters (loss streaks) are wiped by the 1-2h prod restarts, silently disabling guards.
---

The rule: every risk guard counter in the live trader must be restorable from the DB at startup, and every persistent brake needs a decay/release path.

**Why:** the consecutive-loss circuit breaker was in-memory only; production restarts every 1–2h reset it to 0, so a 5-trade overnight stop-out streak (Jul 28–29, ~-$3.4K) never tripped maxConsecutiveLosses. dailyPnl/tradesToday were already restored from DB — the streak wasn't.

**How to apply:** streak is restored via a trailing-losses DB query (last 12h; closed rows' pnl ALREADY includes partial_pnl — never add partial_pnl again or a net loss can classify as a win). The streak decays 12h after the last loss (effectiveConsecutiveLosses) because blocked entries mean no win can ever clear it — a persistent brake without decay deadlocks trading. Both entry paths (legacy + SR) must use the decay-aware getter.

Related live incident context: the AI chat directly applied loosening param changes in prod (avoidHoursEnabled off, srMinTouches 1) — loosening changes should go through the proposals/approval flow (follow-up task exists).
