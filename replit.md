# Gold Regime Lab — XAUUSD Backtest & Live Trading Bot

## Overview
Backtest + live-trading platform for XAUUSD (spot gold). Proprietary regime classifier + RSI mean-reversion strategy, AI-driven optimization (Auto-Tuner, Hill-Climb, Deep Optimize), live cTrader cloud execution, continuous-learning AI advisor, persistent PostgreSQL storage.

## User Preferences
Simple language with detailed explanations. Iterative development — confirm before major changes. Optimize for Return/DD ratio. Respect max drawdown cap. Consider all risk parameters and diagnostic counters when analyzing strategies.

## Product Vision
- **Long-term**: Commercial mobile (Android/iOS, free, no ads) + desktop (Win/Mac).
- **Revenue**: 10% commission on profits only — no subs, no ads. Legal advice needed before launch (UK/EU/US financial licensing).
- **Mobile (consumer)**: Simplified — dashboard, P&L, regime, on/off toggle, AI chat. No raw sliders. Pick a risk level, bot trades.
- **Desktop/Web (power user)**: Full backtesting, parameter control, activity logs.
- **Current priority**: Steady, consistent profit with safe drawdown. Everything else waits for a 3-6 month live track record.
- **Daily self-review (core principle)**: The AI must never trade blindly. Every day it reviews that day's activity — why it did NOT trade, why each loss happened, why each profit happened — and makes small, evidence-backed adjustments to improve. Adjustments must respect HARD LIMITS, be incremental, logged, and reversible.
- **Simplicity rule**: Each page = one clear purpose. Ask "would a mobile user need this?" before adding.
- **Docs**: PDF user guide needed as platform grows.

## System Architecture

**Frontend**: React + TypeScript + Vite + TailwindCSS + shadcn/ui, `wouter` routing, `react-hook-form` + `zod`. Permanent dark mode (gold theme), `data-testid` on interactive elements. Recharts for equity/regime/P&L charts. `lightweight-charts@4.2.2` for the dashboard XAUUSD chart (candles, volume, key levels, SMA 50/200, Daily EMA50, H1/H4 toggle).

**Backend**: Express.js + TypeScript + PostgreSQL.
- `backtest.ts`, `rsi-backtest.ts` — backtest engines.
- `regime-engine.ts` — regime classification + technical indicators (SMA, MACD 12/26/9, ADX 14, OBV, VWAP, Volume SMA).
- `filters.ts` — entry/skip filters.
- `data-fetcher.ts` — external data acquisition.
- `live-trader.ts` — cloud live trading. Server-side risk enforcement. Exposes `manualTrade()` for AI execution.
- `ctrader-api.ts` — cTrader WebSocket Open API (binary Protobuf).
- `ctrader-token-manager.ts` — OAuth token lifecycle + proactive refresh.
- `ctrader-export.ts` — cTrader C# code generation.
- `ai-advisor.ts` — GPT-4o conversational analysis, parameter suggestions, tool-calling (run_backtest, apply_locked_params, execute_trade). Multi-iteration autonomous optimization (forced via `tool_choice` when prompt contains "optimize/keep going/find the best"). `MAX_TOOL_ITERATIONS=12`. Default backtest range: last 6 months. Persistent journal.
- `ai-monitor.ts` — Hourly autonomous market observations + trade-decision logging + learning generation. Writes to `market_observations`, `trade_decisions`, `ai_learnings`. Learnings feed back into AI advisor prompts.
- `system-watchdog.ts` — Event-driven health monitor (2-min checks: cTrader, live trader, data freshness, memory, error rate). Stderr interceptor groups/categorizes errors and feeds the watchdog bus. Auto-fixes: reconnect cTrader (5 attempts), seed price from cache, refresh stale data (3 attempts). Status at `/api/system/health`.

### Risk Management — HARD LIMITS
**Leverage = 10x fixed. Max DD = 25% fixed.** Enforced everywhere (Zod schema, backtest form, server clamping, AI tool defs, auto-tuner, locked params). Starting balance defaults to $3,000 (cTrader demo allows $1,000 or $3,000).

**CRITICAL — leverage is margin-only**: Position sizing = `lotSize = riskAmount / stopDistance` (risk-based, no leverage multiplier). Margin cap = `maxLots = (balance × leverage) / price`. Matches live trader exactly. Do NOT multiply risk by leverage anywhere.

### 15 Trading Safeguards (all visible on dashboard conditions panel)
Market-open check, rollover gap (21-22 UTC), session filter, entry window, news blackout (±30min), spread anomaly (3× normal), max trades/day, consecutive-loss limit, max DD (25%), daily loss limit (2%), no duplicate positions, regime filter, gap filter, narrow-range filter (minRangeATR), extreme-ATR filter (maxTrendATRRatio).

### Dynamic Locked Parameters
`locked_params` table = single source of truth for live strategy. `/settings` page = full editor with collapsible groups + live changelog. AI advisor can both **propose** (user-approved) and **directly apply** via `apply_locked_params` tool when evidence-backed. Every change logged to `param_changelog` with source (`ai_advisor`, `backtest_apply`, `champion_apply`, `auto_tuner`, `user`), old/new values, rationale.

### Active Strategy Visibility
The active strategy is shown consistently across:
- **Strategy page** — sources from `/api/strategies/recommended` (catalogue-first, backtest fallback). Per-field diff vs active.
- **Strategy Mind page** — same recommended strategy with category badge + apply button.
- **Backtest page** — "Active Strategy" banner shows what params are pre-filled, by whom, when. Auto-selects the backtest whose config matches current locked params via `/api/active-strategy-summary` (not just newest). User selections preserved until reset. Duplicate backtests return existing DB record.
- **AI Advisor** — explicitly labels active strategy source.
- All cTrader export endpoints source from catalogue via `getRecommendedStrategyForExport()`.

### Trading Costs
Backtest models spread, slippage, commission to match cTrader execution.

### Live Trade Lifecycle
On fill, bot inserts to `live_trades` with `ctrader_position_id`. On close, matches by `ctrader_position_id` (deterministic) + in-memory `lastLiveTradeId` fallback. Manual trade entry via "+ Add Trade" on Live Trading page (POST `/api/live-trades`).

### Pages
- **Dashboard** — Live stats first (P&L, regime, positions, trade counts, consecutive losses, bot status, GVZ/COT, open positions, recent bot activity). Then: market hours, account, price chart, strategy chart, Asian markets, GoldViewFX analyst insights. **No backtest content.**
- **Backtest** — Config form + KPI cards + equity curve + regime charts + monthly P&L + diagnostics + recent trades + history table. Auto-scroll to results. 36 sliders use `LockedSlider` (read-only by default, tap to edit, auto-lock after 4s — prevents accidental scroll edits on mobile).
- **Catalogue (`/catalogue`)** — 9 pre-built strategies in 3 risk classes (Low/Med/High). Each shows backtest stats + expandable params + one-click "Apply to Live". Stored in `saved_strategies.category`.
- **Live Trading** — Account info, positions, trade history, manual trade entry.
- **Strategy Mind** — Recommended strategy + per-loss breakdown (entry rationale, what went wrong, what was learned).
- **Activity Log (`/logs`)** — 4 tabs: Trade Decisions, Market Observations, AI Learnings, Parameter Changes. Searchable.
- **Reports (`/reports`)** — AI Situation Reports browser. Date / date-range filter, "Generate Report Now" button, collapsible report cards showing the full report + accuracy grade. See "AI Situation Reports" below.
- **Daily Review (`/daily-review`)** — AI daily self-review browser. Verdict cards per trading day (why it traded / didn't, loss analysis, profit analysis, summary) + at most one proposed param nudge with Approve/Reject. "Review Today Now" button. See "AI Daily Self-Review" below.
- **Settings (`/settings`)** — Full locked-params editor + changelog.

### AI Daily Market Analysis (`/api/ai/daily-analysis`)
Aggregates market snapshot + GoldViewFX (Mr Gold) + Asian markets + news + locked params + AI learnings. Returns market overview + analyst bias + automated trading plan (entry/SL/TP/warnings) + manual trading plan (bias/idea/levels/risk). "Analyze Market" button → full-screen overlay `market-analysis-panel.tsx` with tabs. Mr Gold section embeds analyst chart images (og:image) + YouTube videos from TradingView posts. Risk disclaimer always shown.

### AI Situation Reports (`server/situation-report.ts`)
Auto-generated AI market situation reports at 4 session events (UTC, weekdays): **London open 07:00, NY open 13:30, London close 15:30, NY close 20:00**. Each report reuses `getDailyAnalysis()` and stores a snapshot (price, bias, regime, confidence, predicted range from keyLevels support/resistance, full report JSON) in the `situation_reports` table.
- **Self-grading**: at each *close*, `gradeOpenReport()` scores the matching *open* report against actual H1 price action since open — biasScore (0-50, did price move the predicted way) + range-containment (0-50, how much of actual range fell inside predicted range) = accuracy/100. Grade written to the report row + a learning saved (`saveLearning` category `situation_forecast`) so future reports improve. Grading uses `getLatestUngraded`, so it's a no-op once graded.
- **Restart-safe scheduler** (`startSituationReportScheduler`): the production server restarts every 1-2h, so it does NOT rely on exact-minute uptime. Instead, an idempotent `reconcileToday()` runs on startup AND every 60s — for each slot already passed today it generates the report if missing (within a 90-min catch-up window so it never makes a misleadingly stale "open" snapshot), and for close slots ALWAYS re-attempts grading independently (transient failures retry next tick instead of being skipped forever). In-process `generatingSlots` lock + DB-level dedup prevent duplicates. Started in `server/index.ts` after `registerRoutes`.
- **On-demand**: POST `/api/situation-reports/generate` (type `on_demand`, `slot_date` NULL so it's excluded from per-day dedup and always inserts).
- **DB dedup**: partial unique index `(report_type, slot_date) WHERE slot_date IS NOT NULL`; `saveSituationReport` uses `INSERT ... ON CONFLICT DO NOTHING` (returns null when a scheduled report already exists that day).
- See `.agents/memory/restart-safe-scheduling.md` for the general restart-safe-job pattern.

### AI Daily Self-Review (`server/daily-review.ts`)
Core "never trade blindly" principle. Each trading day the AI reviews that day's activity and proposes AT MOST ONE small, evidence-backed, reversible param nudge. **PROPOSE-FOR-APPROVAL mode**: nothing auto-applies — the user taps Approve/Reject in the UI (later may graduate to autonomous once trusted).
- **Engine** `generateDailyReview({onDemand?, reviewDate?})`: gathers the day's `trade_decisions` (block_reason histogram + entry count), closed `live_trades` (wins/losses/dayPnl) via a bounded `[dayStart,dayEnd)` window, `getDailyAnalysis()` market context, current locked params, prior `daily_review` learnings → GPT-4o (`json_object`) returns `{noTradeReason, lossAnalysis[], profitAnalysis[], summary, adjustment?}`.
- **HARD LIMITS protected**: `TUNABLE` allowlist EXCLUDES leverage / maxDrawdownPct / startingBalance. `clampToStep()` enforces per-key `min/max/maxStep` (small reversible single-day change), rounds to the key's precision, drops no-ops. Invalid/missing/malformed adjustment → no proposal.
- **Proposal linkage**: a valid nudge creates a PENDING `locked_params_proposals` row (`source: daily_review`) and stores its `proposal_id` on the review. Approval reuses the EXISTING `/api/locked-params/proposals/:id/approve|reject` endpoints (which call `updateLockedParams`, log `param_changelog`, reload the live trader). No direct-apply path in this flow. A `daily_review` learning is saved for the feedback loop.
- **Restart-safe scheduler** (`startDailyReviewScheduler`, started in `server/index.ts`): runs 21:30 UTC weekdays (after the trading day closes). Idempotent `reconcileToday()` on startup + every 60s. Bounded catch-up: each tick (re)attempts today (once its window passed) AND the most recent prior weekday, so an outage spanning a 21:30 window doesn't permanently miss a day. Dedup layered: in-process `generatingDates` lock + `getDailyReviewByDate` + unique index `uniq_daily_reviews_date` + `ON CONFLICT(review_date) DO NOTHING`.
- **API**: GET `/api/daily-reviews` (`?from&to&limit`, params validated), GET `/api/daily-reviews/:id`, POST `/api/daily-reviews/generate` (on-demand). Each review enriched with its linked proposal's live status (`proposalStatus`).

### AI Chat File Upload
Paperclip + paste support. Images → GPT-4o vision. Text/CSV/JSON → appended to context. Limits: 5 files/msg, 4MB/image, 500KB/text.

### Technical Indicators
Computed from H1 cache. Surfaced via `/api/technical-indicators` (frontend JSON) + `getMarketSnapshot()` (AI text context). Frontend 4-column card: Moving Averages (SMA50/200 with Golden/Death Cross), MACD histogram, DMI/ADX trend strength, Volume (current vs SMA20, OBV, VWAP). Plus ATR + RSI. Volume sourced from TwelveData → `price_data.volume`.

### Database Tables
- `users`, `sessions` — Replit Auth (mandatory, do not drop).
- `price_data` — OHLCV candles (M1/M15/H1/H4/D1).
- `locked_params`, `param_changelog` — live strategy config + audit.
- `backtest_results` (with `archived`, `archive_reason`, `label`), `saved_strategies` (with `category`), `strategy_changelog`.
- `live_trades` — source of truth for real trades (auto-recorded on fill/close + manual entry). Cols: id, opened_at, closed_at, side, entry_price, exit_price, volume, stop_loss, take_profit, pnl, status, regime, source, ctrader_position_id, notes.
- `market_observations`, `trade_decisions`, `ai_learnings` — continuous learning.
- `daily_reviews` — AI daily self-review. Cols: id, created_at, review_date (unique, per-day dedup), summary, no_trade_reason, loss_analysis (JSONB), profit_analysis (JSONB), day_stats (JSONB), proposed_adjustment (JSONB), proposal_id (links to `locked_params_proposals`), report (JSONB), status. Unique index `uniq_daily_reviews_date`.
- `situation_reports` — AI session situation reports + self-grades. Cols: id, created_at, report_type (`london_open`/`london_close`/`ny_open`/`ny_close`/`on_demand`), session, slot_date (per-day dedup key, NULL for on_demand), price, bias, regime, confidence, predicted_range_low/high, key_levels (JSONB), report (JSONB), graded, graded_against_id, actual_high/low/close, accuracy_score, grade_notes. Partial unique index on `(report_type, slot_date)`.
- `gvz_data`, `cot_data`, `sge_data`, `analyst_ideas` — external context.
- `ai_scout_settings` — bot config including cTrader OAuth tokens (key/value).

### Key API Endpoints
`/api/ai-monitor/{status,decisions,observations,learnings}`, `/api/locked-params/changelog`, `/api/technical-indicators`, `/api/active-strategy-summary`, `/api/system/health`, `/api/strategies/recommended`, `/api/backtests/archived`, `/api/backtest/:id/{archive,restore,label}`, `/api/strategy-changelog`, `/api/ai/daily-analysis`, `/api/ai-optimize`, `/api/live-trades`, `/api/situation-reports` (GET, `?from&to&type`), `/api/situation-reports/:id` (GET), `/api/situation-reports/generate` (POST, on-demand).

## External Dependencies
- **Twelve Data** — XAUUSD prices + Asian indices.
- **Finnhub** (optional) — earnings for economic calendar.
- **FRED** — GVZ (series GVZCLS). Needs `FRED_API_KEY`. CSV fallback.
- **CFTC SODA API** — COT for Gold COMEX (no key needed). Endpoint: `https://publicreporting.cftc.gov/resource/6dca-aqww.json`.
- **OpenAI API** — `gpt-4o` (via Replit AI proxy).
- **cTrader Open API** — WebSocket binary Protobuf, demo `wss://demo.ctraderapi.com:5035`.
- **PostgreSQL** — primary store (Neon).

## Authentication
- **Replit Auth** (OpenID Connect). All `/api/*` require auth except `/api/{login,logout,callback,auth/user}`. 401 if unauthenticated.
- Files: `server/replit_integrations/auth/`, `shared/models/auth.ts`, `client/src/hooks/use-auth.ts`, `client/src/pages/auth-page.tsx`.
- Auth strategy is **registered dynamically per `req.hostname`** — so `REPLIT_DOMAINS` env var on the deployment MUST include every hostname users will hit (custom domain + default `.replit.app`). Missing hostnames produce `invalid_interaction` errors from Replit's OIDC.

## Critical Implementation Landmines (do not break these)
- **cTrader Market Orders**: MUST use `relativeStopLoss` (field 19) + `relativeTakeProfit` (field 20), values = `Math.round(distance × 100000)` (1/100000 price unit). Absolute SL/TP fields are LIMIT/STOP only. For XAUUSD distance-in-pips = `|price_diff| × 100` (pipPosition=2).
- **Protobuf Fallback Decoder**: cTrader uses deprecated proto "group" wire type (4) in some messages. Manual byte-level partial decoder extracts errorCode/description when standard decode fails.
- **cTrader OAuth endpoints**: Use `id.ctrader.com/my/settings/openapi/grantingaccess/` (auth) and `openapi.ctrader.com/apps/token` (GET, query params). The old `connect.spotware.com` URLs are dead.
- **Fill detection**: `onExecution()` must detect fills by `executionType ∈ {1,2,'ORDER_FILLED'}` OR (`deal.executionPrice > 0` AND `position.positionStatus === 1`). `executionType === 1` is `ORDER_ACCEPTED`, not `FILLED` (which is 2). Cancel/reject = `{4,6}`.
- **Duplicate-order prevention**: `pendingOrderInFlight` flag + `orderAttemptId` counter (so a stale 5s timeout cannot clobber a newer attempt) + 60s `ORDER_COOLDOWN_MS`. In-process `recordedFillPositionIds` Set + DB-level `getOpenLiveTradeByPositionId()` for at-most-once insertion. `evaluateEntry` short-circuits on both flags.
- **Reconcile-as-authority**: `executeSignal` treats reconcile-confirmed positions as authoritative. Inserts trade with broker-confirmed entry/SL/TP/volume even if no `EXECUTION_EVENT` arrives. Decisions marked `no_fill` when reconcile shows no position. Outcome statuses: `filled`, `rejected`, `no_fill`, `win`, `loss`.
- **Config sanitization on read**: All strategies/backtests loaded from DB are sanitized: `leverage=10`, `maxDrawdownPct=25`, `startingBalance >= $3000`. Old corrupted records auto-corrected at load time.
- **Historical P&L survives restarts**: `totalPnl` initializes from `cTraderBalance - startingBalance`.
- **Test trade**: `testTrade()` sends min-volume BUY bypassing filters. "Market closed" on weekends = pipeline success. Auto-closes if filled.

## Active Strategy — V9 Champion (current production baseline)
Result: **~13,308% return, 26 trades, 61.5% WR, 18.55% DD** in backtest. Key params:
- `entryWindowBars=0` (no window restriction)
- `atrRiskScaleFactor=0.65`
- `atrStopPeriod=14`, `expansionThreshold=1.15`, `compressionThreshold=0.022`
- ATR stop 2.75×, RR 4:1, session = London + New York
- News blackout ±30 min
- Trailing stop, EMA200 filter, regime-adaptive sizing, MRS-GARCH scaling — all **OFF by default** (can be re-enabled in Settings)
- Exits use exact stop/target prices (no spread double-counting)
- Auto-applies via `_v9Applied` flag in `locked-params.ts`

## V11 Live Tune (intended but currently reverted — needs re-apply)
Proposed deltas vs V9 in `locked-params.ts`: `midpointBandPct` 0.08→0.05, **`entryWindowBars` 0→8** (07-15 UTC window), `retestBuffer` 12→18, `wickRatio` 0.35→0.30, `maxTradesPerDay` 7→5, `maxConsecutiveLosses` 6→3. **Status**: locked_params currently shows `entryWindowBars=0` again — the V11 tune got reverted somewhere (possibly via AI `apply_locked_params` or champion apply). Needs investigation + re-apply.

## Version History (summarized)
**V2 (Opus tier 1)**: BB-width percentile, ADX(14) trend filter, D1 EMA200 filter, regime-adaptive sizing, breakeven at 1R, ATR stop unification, news blackout. Most filters now OFF by default since V8 champion (kept available in Settings).
**V3-V5**: Session refinement (avoid-hours, peak-hours filters), Volume Profile, SGE Premium — all disabled at regime level because they over-blocked signals (SGE blocked 72% of valid trends, VP blocked 93 range entries). Data still fed to AI advisor for context.
**V6-V7 (Tier 3-4)**: HMM (`server/hmm-engine.ts`, 3-state Gaussian) and MRS-GARCH (`server/mrs-garch.ts`, GARCH(1,1)) implemented in pure TypeScript. Both disabled at regime/sizing level — data computed for AI context only.
**V8**: Initial champion restoration. Superseded by V9.
**V9** (current): Root-caused 3 bugs that collapsed perf vs original champion — `entryWindowBars=0` (was 3), `atrRiskScaleFactor=0.65` (was 0.5), exit spread double-counting removed. Removed post-champion ADX trend filter + BB percentile range filter from `regime-engine.ts`.

**Tier-2 data feeds (GVZ, COT)**: Regime blocking disabled. GVZ was blocking 94% of range signals in 2026's high-vol market. COT was blocking 15% of trend signals. Both still displayed on dashboard + fed to AI advisor for directional context.

**Backtest archive**: Soft-archive only — never delete. Reason tracking. Archive panel on Backtest page with restore. 168 old invalid backtests (leverage>10 or DD>25%) archived with reason `invalid_leverage_or_drawdown`.

**AI Deep Optimize** (`/api/ai-optimize`): Multi-round loop. Each round: AI analyzes top/worst + prior learnings → generates 8 configs with hypotheses → runs backtests → saves results + learnings. Persists to `ai_learnings` (categories `optimization`, `backtest_insight`). 1-10 configurable rounds. Real-time UI on Backtest page.

## Resolved Issues (kept for future analysis)
- **May 2026 — Live execution pipeline (22 signals → 0 saved trades over 90 days)**: Five-part fix. (1) Token manager now persists expiry + auto-refreshes within 3-day window; `startProactiveTokenRefresh()` every 6h; `inFlightRefresh` dedupes concurrent refreshes. (2) `onExecution()` fill detection broadened (see landmine above). (3) Duplicate-order prevention (see landmine above). (4) V11 param tune (currently reverted — see above). (5) Reconcile-as-authority for `executeSignal` (see landmine above).
- **May 2026 — cTrader OAuth endpoints**: Replaced dead `connect.spotware.com` URLs with current `id.ctrader.com` + `openapi.ctrader.com`. Added `CTRADER_OAUTH_REDIRECT_HOST=gold-regime-algo.com` secret.
- **May 2026 — AI Chat vision refused images**: Model was reflexively saying "I cannot view images" even though Replit AI proxy supports vision + gpt-4o is multimodal. Fix: `buildChatSystemPrompt()` explicitly tells AI it has vision + image-attached messages get a bracketed prefix confirming the image is visible. Verified by direct API test.
- **May 2026 — Daily Analysis keyLevels hallucinated `support: 0`**: Now computed server-side in `getDailyAnalysis()` from H4 8-bar range with breakout extension + NaN/empty fallbacks. LLM's `keyLevels` is always overridden.
- **Apr 2026 — AI Deep Optimize leverage drift**: Leverage removed from AI-tunable parameter space (was 5-30, now hard-locked at 10). Risk widened to 1-10%. AI prompt rewritten to enforce hard constraints. Any result >25% DD auto-archived immediately.

## Known Open Issues (May 27, 2026)
1. **`gold-regime-algo.com` DNS not resolving** anywhere — domain stuck in registrar `clientHold` after ICANN verification expiry. User re-verified the ICANN email; awaiting registrar to lift suspension. Replit support needed. Workaround: `gold-regime-monitor.replit.app` (must be added to deployment's custom-domain list so `REPLIT_DOMAINS` includes it for Replit Auth).
2. **`entryWindowBars=0` in live locked_params** — V11 tune was reverted somehow. Production logs confirm `Entry Window: 0 bars`. Need to investigate change history and re-apply if intended.
3. **Production deployment restarting every 1-2 hours** — `system: received signal terminated` in logs followed by clean restart. Not a crash. Likely Replit infra scaling/sleep cycle. Trade state lost on each restart but reconcile recovers open positions.
4. **DB connection timeouts during trade execution** — At least one trade attempt aborted by 3 simultaneous Neon query timeouts right after sizing was computed. Reconcile-as-authority fix should recover this, but worth confirming end-to-end.
5. **AI Scout vetoes nearly every check** — AI Monitor itself suggests relaxing the `no_trade` regime filter during 13-15 UTC peak hours when ATR_H1 is $13-15 + spreads <$0.15. Not yet implemented.
6. **Dev workspace cTrader errors** — `ACCESS_DENIED` / `CH_ACCESS_TOKEN_INVALID` on every dev workflow start. Expected and harmless — dev DB has no OAuth tokens (OAuth was only completed against production DB). Production bot is healthy. Don't try to "fix" by re-running OAuth in dev unless intentionally testing in dev.
