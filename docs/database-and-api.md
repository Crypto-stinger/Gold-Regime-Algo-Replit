# Database & API

> Schema and endpoint reference. See [`replit.md`](../replit.md) for the high-level overview.

## Database Tables
- `users`, `sessions` — Replit Auth (mandatory, do not drop).
- `price_data` — OHLCV candles (M1/M15/H1/H4/D1).
- `locked_params`, `param_changelog` — live strategy config + audit.
- `backtest_results` (with `archived`, `archive_reason`, `label`), `saved_strategies` (with `category`), `strategy_changelog`.
- `live_trades` — source of truth for real trades (auto-recorded on fill/close + manual entry). Cols: id, opened_at, closed_at, side, entry_price, exit_price, volume, stop_loss, take_profit, pnl, status, regime, source, ctrader_position_id, notes.
- `market_observations`, `trade_decisions`, `ai_learnings` — continuous learning.
- `daily_reviews` — AI daily self-review. Cols: id, created_at, review_date (unique, per-day dedup), summary, no_trade_reason, loss_analysis (JSONB), profit_analysis (JSONB), day_stats (JSONB), proposed_adjustment (JSONB), proposal_id (links to `locked_params_proposals`), report (JSONB), status. Unique index `uniq_daily_reviews_date`.
- `trade_plans` — persisted AI "Today's Plan" so the Dashboard card draws fixed entry/SL/TP lines and tracks them live through the day. Cols: id, created_at, plan_date (unique per UTC day), direction (BUY/SELL), entry_low, entry_high, stop_loss, take_profit, risk_per_trade, regime, reasoning, raw (JSONB). Upserted by `/api/ai/daily-analysis` when a coherent BUY/SELL plan is produced (string levels parsed to numbers; SL/TP must sit on the correct side of entry or the plan is skipped). Unique index `uniq_trade_plans_date`.
- `situation_reports` — AI session situation reports + self-grades. Cols: id, created_at, report_type (`london_open`/`london_close`/`ny_open`/`ny_close`/`on_demand`), session, slot_date (per-day dedup key, NULL for on_demand), price, bias, regime, confidence, predicted_range_low/high, key_levels (JSONB), report (JSONB), graded, graded_against_id, actual_high/low/close, accuracy_score, grade_notes. Partial unique index on `(report_type, slot_date)`.
- `gvz_data`, `cot_data`, `sge_data`, `analyst_ideas` — external context. `analyst_ideas` holds TradingView ideas from two tiers of sources (see `goldviewfx-fetcher.ts`): the 4 frozen **consensus voters** (goldviewfx, projectsyndicate, vasilytrader, unitedsignals) that drive the directional 4-source consensus, PLUS additional **learning-only** analysts (fxprofessor, tradingshot, investroy) that broaden the self-distillation pool WITHOUT voting on direction. The distillation loop (`strategy-learner.ts`) reads all sources automatically.
- `ai_scout_settings` — bot config including cTrader OAuth tokens (key/value).

## Key API Endpoints
`/api/ai-monitor/{status,decisions,observations,learnings}`, `/api/locked-params/changelog`, `/api/technical-indicators`, `/api/active-strategy-summary`, `/api/system/health`, `/api/strategies/recommended`, `/api/backtests/archived`, `/api/backtest/:id/{archive,restore,label}`, `/api/strategy-changelog`, `/api/ai/daily-analysis`, `/api/trade-plan/active` (GET — today's persisted plan + live tracking state: mode `live`/`planned`/`none`, phase, current price, candles), `/api/ai-optimize`, `/api/live-trades`, `/api/situation-reports` (GET, `?from&to&type`), `/api/situation-reports/:id` (GET), `/api/situation-reports/generate` (POST, on-demand), `/api/analyst-ideas` (GET, consensus-source ideas), `/api/analyst-consensus` (GET, 4-source directional vote), `/api/analyst-source-diversity` (GET — per-source idea counts + last-fetched, tagged consensus vs learning, for auditing source breadth), `/api/analyst-ideas/refresh` (POST).
