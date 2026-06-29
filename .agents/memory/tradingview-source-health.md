---
name: TradingView analyst source health
description: How to tell when a goldviewfx-fetcher learning/consensus source is silently dead, and how to pick a working replacement.
---

# TradingView analyst source health

A TradingView analyst source in `goldviewfx-fetcher.ts` can silently produce 0 ideas
even though nothing errors: its profile/ideas-search pages return **HTTP 200 with full
HTML**, but the page contains **zero scrape-able `XAUUSD` chart links** (the author
simply isn't publishing gold ideas indexed via that path, or TradingView changed the
markup). The fetch logs it as non-fatal and moves on, so the AI just never learns from it.

**Why:** FXProfessor sat permanently at 0 ideas in production for exactly this reason —
its pages loaded fine but matched no `XAUUSD` links. Replaced with KlejdiCuni (June 2026).

**How to verify / replace:**
- Check the live per-source idea counts: `SELECT source, COUNT(*), MAX(fetched_at) FROM analyst_ideas GROUP BY source` against the **production** DB, or read the `[analyst:diversity]` log line / `GET /api/analyst-source-diversity`.
- A source at 0 across multiple fetch cycles is dead — don't trust "the page loaded" as proof it works.
- To find a replacement, fetch `https://www.tradingview.com/ideas/search/<handle>/?sort=recent` and count matches of the `/chart/XAUUSD/<id>-...` link patterns the fetcher uses. Pick a **named, reputable** analyst whose idea pages resolve to real ~500-char content attributed "by <handle>" — beware loose handle matches (e.g. a search for `XAU_Master` resolves to the unrelated `XAU_Mastermiind`).
- Use the AbortController pattern for timeouts when testing in the code-execution sandbox; `AbortSignal.timeout` is not defined there.
