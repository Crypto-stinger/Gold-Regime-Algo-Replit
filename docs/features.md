# Features & Pages

> Page-by-page and AI-feature reference. See [`replit.md`](../replit.md) for the high-level overview.

## Pages
- **Dashboard** — Live stats first (P&L, regime, positions, trade counts, consecutive losses, bot status, GVZ/COT, open positions, recent bot activity). Then: market hours, account, price chart, strategy chart, **Today's Plan card**, Asian markets, GoldViewFX analyst insights. **No backtest content.**
- **Backtest** — Config form + KPI cards + equity curve + regime charts + monthly P&L + diagnostics + recent trades + history table. Auto-scroll to results. 36 sliders use `LockedSlider` (read-only by default, tap to edit, auto-lock after 4s — prevents accidental scroll edits on mobile).
- **Catalogue (`/catalogue`)** — 9 pre-built strategies in 3 risk classes (Low/Med/High). Each shows backtest stats + expandable params + one-click "Apply to Live". Stored in `saved_strategies.category`.
- **Live Trading** — Account info, positions, trade history, manual trade entry.
- **Strategy Mind** — Recommended strategy + per-loss breakdown (entry rationale, what went wrong, what was learned).
- **Activity Log (`/logs`)** — 4 tabs: Trade Decisions, Market Observations, AI Learnings, Parameter Changes. Searchable.
- **Reports (`/reports`)** — AI Situation Reports browser. Date / date-range filter, "Generate Report Now" button, collapsible report cards showing the full report + accuracy grade. See "AI Situation Reports" below.
- **Daily Review (`/daily-review`)** — AI daily self-review browser. Verdict cards per trading day (why it traded / didn't, loss analysis, profit analysis, summary) + at most one proposed param nudge with Approve/Reject. "Review Today Now" button. See "AI Daily Self-Review" below.
- **Settings (`/settings`)** — Full locked-params editor + changelog.

## AI Daily Market Analysis (`/api/ai/daily-analysis`)
Aggregates market snapshot + GoldViewFX (Mr Gold) + Asian markets + news + locked params + AI learnings. Returns market overview + analyst bias + automated trading plan (entry/SL/TP/warnings) + manual trading plan (bias/idea/levels/risk). "Analyze Market" button → full-screen overlay `market-analysis-panel.tsx` with tabs. Mr Gold section embeds analyst chart images (og:image) + YouTube videos from TradingView posts. Risk disclaimer always shown.

## AI Situation Reports (`server/situation-report.ts`)
Auto-generated AI market situation reports at 4 session events (UTC, weekdays): **London open 07:00, NY open 13:30, London close 15:30, NY close 20:00**. Each report reuses `getDailyAnalysis()` and stores a snapshot (price, bias, regime, confidence, predicted range from keyLevels support/resistance, full report JSON) in the `situation_reports` table.
- **Self-grading**: at each *close*, `gradeOpenReport()` scores the matching *open* report against actual H1 price action since open — biasScore (0-50, did price move the predicted way) + range-containment (0-50, how much of actual range fell inside predicted range) = accuracy/100. Grade written to the report row + a learning saved (`saveLearning` category `situation_forecast`) so future reports improve. Grading uses `getLatestUngraded`, so it's a no-op once graded.
- **Restart-safe scheduler** (`startSituationReportScheduler`): the production server restarts every 1-2h, so it does NOT rely on exact-minute uptime. Instead, an idempotent `reconcileToday()` runs on startup AND every 60s — for each slot already passed today it generates the report if missing (within a 90-min catch-up window so it never makes a misleadingly stale "open" snapshot), and for close slots ALWAYS re-attempts grading independently (transient failures retry next tick instead of being skipped forever). In-process `generatingSlots` lock + DB-level dedup prevent duplicates. Started in `server/index.ts` after `registerRoutes`.
- **On-demand**: POST `/api/situation-reports/generate` (type `on_demand`, `slot_date` NULL so it's excluded from per-day dedup and always inserts).
- **DB dedup**: partial unique index `(report_type, slot_date) WHERE slot_date IS NOT NULL`; `saveSituationReport` uses `INSERT ... ON CONFLICT DO NOTHING` (returns null when a scheduled report already exists that day).
- See `.agents/memory/restart-safe-scheduling.md` for the general restart-safe-job pattern.

## AI Daily Self-Review (`server/daily-review.ts`)
Core "never trade blindly" principle. Each trading day the AI reviews that day's activity and proposes AT MOST ONE small, evidence-backed, reversible param nudge. **PROPOSE-FOR-APPROVAL mode**: nothing auto-applies — the user taps Approve/Reject in the UI (later may graduate to autonomous once trusted).
- **Engine** `generateDailyReview({onDemand?, reviewDate?})`: gathers the day's `trade_decisions` (block_reason histogram + entry count), closed `live_trades` (wins/losses/dayPnl) via a bounded `[dayStart,dayEnd)` window, `getDailyAnalysis()` market context, current locked params, prior `daily_review` learnings → GPT-4o (`json_object`) returns `{noTradeReason, lossAnalysis[], profitAnalysis[], summary, adjustment?}`.
- **HARD LIMITS protected**: `TUNABLE` allowlist EXCLUDES leverage / maxDrawdownPct / startingBalance. `clampToStep()` enforces per-key `min/max/maxStep` (small reversible single-day change), rounds to the key's precision, drops no-ops. Invalid/missing/malformed adjustment → no proposal.
- **Proposal linkage**: a valid nudge creates a PENDING `locked_params_proposals` row (`source: daily_review`) and stores its `proposal_id` on the review. Approval reuses the EXISTING `/api/locked-params/proposals/:id/approve|reject` endpoints (which call `updateLockedParams`, log `param_changelog`, reload the live trader). No direct-apply path in this flow. A `daily_review` learning is saved for the feedback loop.
- **Restart-safe scheduler** (`startDailyReviewScheduler`, started in `server/index.ts`): runs 21:30 UTC weekdays (after the trading day closes). Idempotent `reconcileToday()` on startup + every 60s. Bounded catch-up: each tick (re)attempts today (once its window passed) AND the most recent prior weekday, so an outage spanning a 21:30 window doesn't permanently miss a day. Dedup layered: in-process `generatingDates` lock + `getDailyReviewByDate` + unique index `uniq_daily_reviews_date` + `ON CONFLICT(review_date) DO NOTHING`.
- **API**: GET `/api/daily-reviews` (`?from&to&limit`, params validated), GET `/api/daily-reviews/:id`, POST `/api/daily-reviews/generate` (on-demand). Each review enriched with its linked proposal's live status (`proposalStatus`).

## AI Chat File Upload
Paperclip + paste support. Images → GPT-4o vision. Text/CSV/JSON → appended to context. Limits: 5 files/msg, 4MB/image, 500KB/text.
