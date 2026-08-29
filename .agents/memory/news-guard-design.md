---
name: News guard design
description: Impact-aware pre-news entry pause with Mon/Fri widening; fail-safe rules
---
The live pre-news entry guard is impact-aware: high-impact calendar events always pause new entries inside the blackout window; on Mondays/Fridays (UTC) medium-impact events count too and the window widens by `newsGuardMonFriExtraMin`.

**Why:** Chairman's directive — Monday opens carry weekend-gap risk, Fridays carry NFP/position-squaring risk. The old check blocked on ALL cached events (including low-impact earnings), which was noise.

**How to apply:**
- The guard MUST fail safe: no calendar data, or any evaluation error → never block, log once (throttled). A dead feed must not freeze the bot.
- Pure logic lives in `evaluateNewsGuard`/`buildNewsRiskSummary` (server/news-guard.ts) taking events + now injected — keep it pure so tests stay DB-free.
- The economic calendar is REAL now: ForexFactory weekly JSON (`nfs.faireconomy.media/ff_calendar_*.json`, free, no key) with actual release times + impact, refreshed daily via autoRefreshIfStale. The recurring generator (NFP/CPI/FOMC estimates) remains only as fallback outside the real feed's ~1-week coverage window or when the feed is down (logged as FALLBACK ACTIVE).
- ForexFactory feed quirks: `nextweek.json` can 404 and the CDN 429s on rapid repeat hits — per-URL failures are non-fatal, and the last good real payload is reused up to 7 days before downgrading to estimates. Real times beat estimates (e.g. NFP 12:30 UTC in summer, not 13:30 — DST drift the generator can't know). Impact "Holiday" rows are dropped.
- New locked params must be plumbed through all of: DEFAULT_LOCKED_PARAMS, SAFETY_DIRECTION, the 3 allow-lists, Admin settings-page paramGroups, and (if AI-tunable) daily-review TUNABLE.
- Backtests share the SAME guard (`evaluateNewsGuard` from server/backtest.ts, driven by run params) — never let the backtester grow its own news logic or tuning drifts from live. Backtest events lacking impact metadata default to "high" so old uploaded CSVs still block.
- Replit workflow cap is 10 per project — combine related test commands into one workflow with `&&` instead of adding new ones.
