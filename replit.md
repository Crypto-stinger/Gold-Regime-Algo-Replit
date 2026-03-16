# Gold Regime Lab v3 — XAUUSD Backtest & Monitor

## Overview
A backtesting and monitoring application for XAUUSD (Spot Gold) supporting two strategy engines:

### Strategy 1: Gold Regime Classifier
- **3-state regime classifier**: Range / Trend / No-Trade
- H4 timeframe for market structure and regime detection
- Multi-timeframe execution: H1 (default), M15, or M1 candles for entries/exits
- Midpoint no-trade band filter
- Wick/body rejection validation for range entries
- Trend acceptance confirmation for breakout entries
- ATR-based dynamic stop losses, configurable R:R (default 4:1)
- Gap filter, Session Opening Range Bias, Event blackout

### Strategy 2: RSI cTrader Bot
- Imported from cTrader C# bot code — RSI mean-reversion strategy
- RSI oversold (<30) = BUY, RSI overbought (>70) = SELL
- ATR-based stop loss (previous bar low/high ± ATR * multiplier)
- Dual exit modes: fixed R:R take profit OR close on opposite RSI signal (rsiRewardRatio=0)
- Max daily loss USD limit, one position at a time
- Configurable RSI period, overbought/oversold thresholds

### Shared Features
- Session filter (Asian, London, NewYork, Asian+London, London+NewYork, Asian+London+NewYork, All)
- Real CSV data upload support (H1/H4/Daily)
- **Live market data fetching**: Twelve Data API (XAUUSD M1/M15/H1/H4/Daily + Asian indices) and Finnhub (earnings calendar)
- **Persistent price database**: All fetched candles (all 5 timeframes) stored in PostgreSQL, auto-loaded on startup, accumulates over time — only new candles fetched each time
- **Auto-loading data pipeline**: On startup, loads all candles from DB into memory. Before each backtest, `ensureDataReady()` checks cache → loads from DB if empty → fetches only stale timeframes from API → auto-loads economic events and Asian market data. No manual fetch required.
- **AI Auto-Tuner**: Automated parameter optimization — AI runs multiple backtests iteratively, adjusting params to maximize Return/DD ratio
- **Top 5 Leaderboard**: Always-visible gold-themed leaderboard on advisor page showing the 5 best backtests by Return/DD ratio. Each entry has "Use" (implement config) and "Re-test" buttons. AI auto-saves winning configs to Strategy Library when R/DD ≥ 2 and results beat existing strategies.
- **Hill-Climb Optimizer**: Seeds from your top 5 existing backtests and mutates 14 parameters (reward ratio, ATR stop, risk%, compression, range width, midpoint band, retest buffer, expansion, wick ratio, leverage, entry window, ATR risk scale, etc.) in small steps trying to beat the current best. Only saves results that improve on or closely match the current best return %. Background job with live progress polling, auto-saves new-best strategies. Supports `maxDD` parameter to cap max drawdown in results (e.g., maxDD=20 only seeds/saves configs with DD ≤ 20%).
- **cTrader Export**: Per-strategy export (.algo.cs), bulk export (all strategies combined), and direct config-to-cTrader export from leaderboard entries. Download buttons on each leaderboard row for easy mobile access.
- **Champion Config (15,907% ret / 18.47% DD)**: RR=4:1, ATR Stop=3, Risk=1.75%, Lev=10x, Compression=0.022, Expansion=1.15, RangeWidthBars=7, MidpointBand=0.1, RetestBuffer=12, WickRatio=0.5, Session=London+NewYork
- **AI Settings Banner**: When implementing AI-suggested configs, the backtest page shows a prominent banner with a "Run Backtest Now" button for quick execution
- **Live Market Analysis**: AI can analyze current gold market conditions — regime state, ATR, key S/R levels, daily trend, upcoming events, entry suggestions with exact SL/TP levels
- **Live spot price**: Real-time XAUUSD price from Twelve Data /price endpoint, always shown in market snapshots
- **Time-of-day analysis**: Every backtest includes hourly and day-of-week performance breakdown; market snapshot includes historical volatility by hour/session/day
- **Built-in economic event calendar**: Auto-generates NFP, CPI, FOMC, PPI, Retail Sales schedules for event blackout filter
- **Asian market context**: Dashboard banner showing Nikkei 225, Hang Seng, China Large-Cap ETF data

## Architecture

- **Frontend**: React + TypeScript, Vite, TailwindCSS, shadcn/ui components
- **Backend**: Express.js, TypeScript, PostgreSQL persistent storage
- **Charts**: Recharts (AreaChart, BarChart, PieChart)
- **Forms**: react-hook-form + zod + shadcn Form components
- **Routing**: wouter

## Pages

| Route | Page | Description |
|-------|------|-------------|
| `/` | Dashboard | KPI cards (balance, return, win rate, PF, regime breakdown), equity curve, regime pie, monthly P&L, recent trades |
| `/backtest` | Run Backtest | CSV upload or synthetic data, all V2 config sliders, session/news filters |
| `/trades` | Trade Log | Full filterable trade table with regime/side/result filters, search, export |
| `/advisor` | AI Advisor | LLM-powered strategy analysis with chat interface, parameter suggestions, risk warnings |
| `/strategy` | Strategy Docs | V2 strategy documentation: 3-state regime, midpoint filter, entry rules, management |

## Key Files

### Shared
- `shared/schema.ts` — All types: BacktestConfig, Trade (V2: side, resultR, entryReason, exitReason), BacktestResult, BacktestStats, RegimeState, Candle, EnrichedCandle, UploadedData

### Server
- `server/ai-advisor.ts` — OpenAI-powered strategy advisor (analyzes backtest results + market context, suggests parameter tweaks)
- `server/backtest.ts` — Main regime backtest engine
- `server/rsi-backtest.ts` — RSI cTrader bot backtest engine (RSI entries, ATR stops, signal-based or fixed TP exits)
- `server/regime-engine.ts` — ATR, EMA, BB Width, RSI calculators, 3-state regime classifier
- `server/filters.ts` — Session filter, event blackout, midpoint block, wick/body rejection validators
- `server/synthetic-data.ts` — Synthetic H1 generator with regime switching, candle aggregation
- `server/data-fetcher.ts` — Twelve Data (XAUUSD + Asian indices) + built-in economic event calendar + Finnhub earnings
- `server/routes.ts` — API endpoints: market data fetch + backtest + export (CSV/JSON/TXT) + strategy CRUD + cTrader export
- `server/ctrader-export.ts` — Generates cTrader cBot C# source code from saved strategies (all 34 params, full regime/risk logic, risk warnings header)
- `server/risk-validator.ts` — Validates strategy configs against safe parameter definitions, computes risk rating (V-LOW/LOW/MED/HIGH/EXTREME)
- `server/pdf-export.ts` — Generates PDF strategy reports with performance summary, risk warnings, full parameter list, diagnostics
- `server/storage.ts` — PostgreSQL DatabaseStorage (backtest_results table with JSONB columns)

### Client
- `client/src/App.tsx` — Root app with SidebarProvider and routing
- `client/src/components/app-sidebar.tsx` — Navigation sidebar
- `client/src/components/export-menu.tsx` — Export dropdown (CSV/JSON/TXT via window.open)
- `client/src/components/theme-toggle.tsx` — Dark/light mode toggle
- `client/src/lib/csv-parser.ts` — CSV file parser for real OHLC data upload
- `client/src/pages/dashboard-page.tsx` — Main dashboard with V2 stats
- `client/src/pages/backtest-page.tsx` — Backtest config form with CSV upload + all V2 sliders
- `client/src/pages/trades-page.tsx` — Trade log with filters (regime, side, result, search)
- `client/src/pages/advisor-page.tsx` — AI Strategy Advisor with chat and full analysis UI
- `client/src/pages/strategy-page.tsx` — Strategy documentation v2

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/backtest` | Run backtest, body: `{ config, data?, useAutoData? }` |
| GET | `/api/backtests` | List backtest summaries |
| GET | `/api/backtest/:id` | Get full backtest result |
| DELETE | `/api/backtest/:id` | Delete backtest |
| GET | `/api/backtest/:id/export/csv` | Download trades as CSV |
| GET | `/api/backtest/:id/export/json` | Download full result as JSON |
| GET | `/api/backtest/:id/export/txt` | Download summary report as TXT |
| POST | `/api/market/fetch-all-timeframes` | Fetch all 5 timeframes (M1/M15/H1/H4/Daily) sequentially with rate limit delays |
| POST | `/api/market/fetch-lower-timeframes` | Fetch M15 + M1 only |
| POST | `/api/market/fetch-all` | Fetch XAUUSD H1/H4/Daily + generate economic events (legacy) |
| POST | `/api/market/fetch-asian` | Fetch Asian market indices (separate to avoid rate limit) |
| POST | `/api/market/fetch-events` | Generate/fetch economic events only |
| GET | `/api/market/status` | API key status + cached data counts |
| GET | `/api/market/asian` | Get cached Asian market snapshots |
| GET | `/api/market/events` | Get cached economic events |
| POST | `/api/ai/analyze` | Run AI analysis on latest backtest + market context |
| POST | `/api/ai/chat` | Ask AI advisor a specific question about strategy |
| GET | `/api/strategies` | List all saved strategies |
| POST | `/api/strategies` | Save a strategy (name, category, config, stats) |
| DELETE | `/api/strategies/:id` | Delete a saved strategy |
| GET | `/api/strategies/:id/export/ctrader` | Download strategy as cTrader cBot C# source (.algo.cs) |
| GET | `/api/strategies/:id/export/json` | Download strategy as JSON config file |
| POST | `/api/strategies/export/ctrader-from-config` | Generate cTrader .algo.cs from raw config+stats (for leaderboard exports) |

## Environment Variables

| Key | Service | Purpose |
|-----|---------|---------|
| `TWELVE_DATA_API_KEY` | Twelve Data | XAUUSD prices + Asian market quotes (free: 8 calls/min, 800/day) |
| `FINNHUB_API_KEY` | Finnhub | Earnings calendar enrichment (optional — built-in events work without it) |
| `SESSION_SECRET` | Internal | Express session secret |
| `OPENAI_API_KEY` | OpenAI | User's own API key — uses gpt-4o directly (priority over Replit integration) |
| `OPENAI_MODEL` | OpenAI | Override model name (optional, defaults to gpt-4o) |
| `AI_INTEGRATIONS_OPENAI_API_KEY` | OpenAI (Replit AI Integrations) | Fallback if OPENAI_API_KEY not set |
| `AI_INTEGRATIONS_OPENAI_BASE_URL` | OpenAI (Replit AI Integrations) | OpenAI API base URL |

## V3.3 Backtest Engine (Full Risk Management)

**Optimized defaults**: rewardRatio=2.0, rangeWidthBars=8, midpointBandPct=0.10, atrStopMultiplier=2.0, compressionThreshold=0.022, expansionThreshold=1.05, retestBuffer=12.0, wickRatio=0.6, maxTradesPerDay=5, riskPerTradePct=0.75, trailingStopEnabled=false, leverage=1, maxDrawdownPct=25, maxDailyLossPct=2.0, maxConsecutiveLosses=2, postLossCooldownBars=2, reduceSizeAfterLoss=true, reducedRiskPerTradePct=0.50, atrRiskScaleEnabled=true, atrRiskScaleThreshold=1.25, atrRiskScaleFactor=0.65, secondTradeRiskFactor=0.75

### Risk Management Controls (10 params)
- **Max drawdown circuit breaker**: Stops all trading when DD exceeds maxDrawdownPct
- **Daily loss cap**: Stops trading for the day when realized loss exceeds maxDailyLossPct% of starting balance
- **Consecutive loss pause**: After maxConsecutiveLosses in a row, sits out postLossCooldownBars bars
- **Reduced size after loss**: Uses reducedRiskPerTradePct instead of riskPerTradePct on the trade following a loss
- **2nd trade risk factor**: Multiplies risk by secondTradeRiskFactor on 2nd+ trade of the day
- **ATR risk scaling**: When current ATR > atrRiskScaleThreshold × avgATR, multiplies risk by atrRiskScaleFactor

### Diagnostics (19 counters)
blockedBySession, blockedByNews, blockedByGap, blockedByMidpointBand, blockedByRetestDistance, blockedByWickRatio, blockedByCompression, blockedByExpansion, blockedByMaxTradesPerDay, blockedByMaxDrawdown, blockedByDailyLossLimit, blockedByConsecutiveLossLimit, reducedSizeAfterLossCount, atrScaledRiskCount, secondTradeReducedRiskCount, buyCandidates, sellCandidates, acceptedBuyTrades, acceptedSellTrades

### AI Advisor (Enhanced with Tool Calling)
- **AI can run backtests directly**: Uses OpenAI function calling — the AI has a `run_backtest` tool it can call from the chat
- **Iterative optimization**: AI can run up to 8 backtests per conversation turn, analyzing results and tweaking params each time
- **Conversation history**: Server-side chat memory (30 message pairs), loads on page mount, clear button to reset
- **Two modes**: Chat tab (conversational + tool calling) and Full Analysis tab (structured JSON breakdown)
- Receives FULL backtest history (all saved runs with configs, stats, diagnostics, monthly returns)
- Compares runs chronologically to identify which parameter changes improved/worsened performance
- References specific past runs when making suggestions
- Tracks Return/DD ratio as primary optimization metric
- Knows all 10 risk control parameters and 19 diagnostics counters
- **Consistency**: Temperature=0.1 with explicit A-F grading tables for deterministic assessments
- **Data readiness gating**: All AI features (analysis, chat, quick prompts, auto-tune) are disabled when market data is not loaded; Advisor page shows clear data status banner with inline fetch button
- **Auto-tune is synchronous**: POST /api/ai/auto-tune waits for all iterations to complete before responding (no more fire-and-forget + polling); results display immediately in the UI upon completion

### Dashboard
- **Backtest History Log**: Clickable table of all saved results with key stats, delete capability, click-to-view
- All charts/diagnostics update when a historical run is selected
- Shows total saved count

### Engine Flow
1. Takes M1, M15, H1, H4, Daily candle data (real API/CSV or synthetic)
2. Enriches H1 bars with: H1 ATR, H4 ATR, H4 BB Width, Daily EMA, Daily Close
3. For lower TF execution (M15/M1): maps each bar to parent H1's enriched features
4. For each execution bar: session filter → event blackout → regime classification
4. Risk controls check: max drawdown → daily loss limit → consecutive loss cooldown
5. Position sizing: base risk% adjusted by after-loss reduction, ATR scaling, 2nd trade factor
6. Range entries: rejection candle at H4 support/resistance with wick/body ratio validation
7. Trend entries: price outside prior range with ATR expansion + acceptance
8. ATR×multiplier stop loss, SL×rewardRatio take profit
9. **Persistent storage** — all backtests saved to PostgreSQL for AI learning across sessions

## Design

- Gold color theme (primary: `43 84% 45%` amber/gold)
- Dark mode supported
- Responsive sidebar layout (15rem width)
- All interactive elements have `data-testid` attributes
