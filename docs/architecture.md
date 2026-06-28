# Architecture

> Detailed system architecture for Gold Regime Lab. See [`replit.md`](../replit.md) for the high-level overview, hard limits, and landmines.

## Stack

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

## 15 Trading Safeguards (all visible on dashboard conditions panel)
Market-open check, rollover gap (21-22 UTC), session filter, entry window, news blackout (±30min), spread anomaly (3× normal), max trades/day, consecutive-loss limit, max DD (25%), daily loss limit (2%), no duplicate positions, regime filter, gap filter, narrow-range filter (minRangeATR), extreme-ATR filter (maxTrendATRRatio).

## Dynamic Locked Parameters
`locked_params` table = single source of truth for live strategy. `/settings` page = full editor with collapsible groups + live changelog. AI advisor can both **propose** (user-approved) and **directly apply** via `apply_locked_params` tool when evidence-backed. Every change logged to `param_changelog` with source (`ai_advisor`, `backtest_apply`, `champion_apply`, `auto_tuner`, `user`), old/new values, rationale.

## Active Strategy Visibility
The active strategy is shown consistently across:
- **Strategy page** — sources from `/api/strategies/recommended` (catalogue-first, backtest fallback). Per-field diff vs active.
- **Strategy Mind page** — same recommended strategy with category badge + apply button.
- **Backtest page** — "Active Strategy" banner shows what params are pre-filled, by whom, when. Auto-selects the backtest whose config matches current locked params via `/api/active-strategy-summary` (not just newest). User selections preserved until reset. Duplicate backtests return existing DB record.
- **AI Advisor** — explicitly labels active strategy source.
- All cTrader export endpoints source from catalogue via `getRecommendedStrategyForExport()`.

## Trading Costs
Backtest models spread, slippage, commission to match cTrader execution.

## Live Trade Lifecycle
On fill, bot inserts to `live_trades` with `ctrader_position_id`. On close, matches by `ctrader_position_id` (deterministic) + in-memory `lastLiveTradeId` fallback. Manual trade entry via "+ Add Trade" on Live Trading page (POST `/api/live-trades`).

## Technical Indicators
Computed from H1 cache. Surfaced via `/api/technical-indicators` (frontend JSON) + `getMarketSnapshot()` (AI text context). Frontend 4-column card: Moving Averages (SMA50/200 with Golden/Death Cross), MACD histogram, DMI/ADX trend strength, Volume (current vs SMA20, OBV, VWAP). Plus ATR + RSI. Volume sourced from TwelveData → `price_data.volume`.
