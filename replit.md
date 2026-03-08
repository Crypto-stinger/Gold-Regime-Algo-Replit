# Gold Regime Lab v2 — XAUUSD Backtest & Monitor

## Overview
A backtesting and monitoring application for the Gold Regime Playbook v2 strategy, which trades XAUUSD (Spot Gold) using:
- **3-state regime classifier**: Range / Trend / No-Trade
- H4 timeframe for market structure and regime detection
- H1 timeframe for trade execution
- Midpoint no-trade band filter
- Wick/body rejection validation for range entries
- Trend acceptance confirmation for breakout entries
- Session filter (London + New York hours)
- Event blackout loader (suppress entries around news)
- Real CSV data upload support (H1/H4/Daily) or synthetic data generation
- ATR-based dynamic stop losses, configurable R:R (default 4:1)
- **Gap filter**: Detects large open-vs-previous-close gaps (relative to ATR), blocks entries for configurable cooldown bars
- **Session Opening Range Bias**: Uses first H1 candle of active session as directional filter — only allows trades aligned with ORB direction
- **Live market data fetching**: Twelve Data API (XAUUSD H1/H4/Daily + Asian indices) and Finnhub (earnings calendar)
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
- `server/backtest.ts` — Main V2 backtest engine
- `server/regime-engine.ts` — ATR, EMA, BB Width calculators, 3-state regime classifier
- `server/filters.ts` — Session filter, event blackout, midpoint block, wick/body rejection validators
- `server/synthetic-data.ts` — Synthetic H1 generator with regime switching, candle aggregation
- `server/data-fetcher.ts` — Twelve Data (XAUUSD + Asian indices) + built-in economic event calendar + Finnhub earnings
- `server/routes.ts` — API endpoints: market data fetch + backtest + export (CSV/JSON/TXT)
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
| POST | `/api/market/fetch-all` | Fetch XAUUSD H1/H4/Daily + generate economic events |
| POST | `/api/market/fetch-asian` | Fetch Asian market indices (separate to avoid rate limit) |
| POST | `/api/market/fetch-events` | Generate/fetch economic events only |
| GET | `/api/market/status` | API key status + cached data counts |
| GET | `/api/market/asian` | Get cached Asian market snapshots |
| GET | `/api/market/events` | Get cached economic events |
| POST | `/api/ai/analyze` | Run AI analysis on latest backtest + market context |
| POST | `/api/ai/chat` | Ask AI advisor a specific question about strategy |

## Environment Variables

| Key | Service | Purpose |
|-----|---------|---------|
| `TWELVE_DATA_API_KEY` | Twelve Data | XAUUSD prices + Asian market quotes (free: 8 calls/min, 800/day) |
| `FINNHUB_API_KEY` | Finnhub | Earnings calendar enrichment (optional — built-in events work without it) |
| `SESSION_SECRET` | Internal | Express session secret |
| `AI_INTEGRATIONS_OPENAI_API_KEY` | OpenAI (Replit AI Integrations) | Powers the AI Strategy Advisor |
| `AI_INTEGRATIONS_OPENAI_BASE_URL` | OpenAI (Replit AI Integrations) | OpenAI API base URL |

## V3.2 Backtest Engine (Optimized + Position Sizing)

**Optimized defaults**: rewardRatio=2.0, rangeWidthBars=8, midpointBandPct=0.10, atrStopMultiplier=2.0, compressionThreshold=0.022, expansionThreshold=1.05, retestBuffer=12.0, wickRatio=0.6, maxTradesPerDay=5, riskPerTradePct=1.5, trailingStopEnabled=false, trailingStopTriggerR=1.0, leverage=1, maxDrawdownPct=25

1. Takes H1, H4, Daily candle data (real CSV or synthetic)
2. Enriches H1 bars with: H1 ATR, H4 ATR, H4 BB Width, Daily EMA, Daily Close
3. For each H1 bar: session filter → event blackout → regime classification
4. Range computed from H4 bars offset by 2 (excludes current period to allow breakout detection)
5. ATR baseline: 50-bar lookback for stable expansion detection
6. Regime classifier: ATR expansion vs 50-bar avg, BB compression, price vs H4 range, midpoint band
7. Range entries: rejection candle at H4 support/resistance with wick/body ratio validation
8. Trend entries: price outside prior range with ATR expansion + acceptance (bar holds beyond level)
9. ATR×multiplier stop loss, SL×rewardRatio take profit
10. **Position sizing**: Risk% of current balance per trade → lot size = (balance × riskPct) / stopDistance (compounds gains)
11. **Trailing stop to breakeven**: Optional — when unrealized profit reaches triggerR × risk distance, stop moves to entry price
12. Max 2 trades/day, 1 position at a time
13. Tracks balance, equity curve, drawdown, regime counts, monthly returns
14. **Diagnostics** — blockedBySession/News/Gap/Midpoint/RetestDistance/WickRatio/Compression/Expansion/MaxTradesPerDay + buy/sell candidates + accepted counts (all 13 counters)
15. **Enhanced trade records** — atrAtEntry, rangeHigh/Low/Mid, wickSize, bodySize, wickToBodyRatio, signalType
16. **Persistent storage** — all backtests saved to PostgreSQL for AI learning across sessions

## Design

- Gold color theme (primary: `43 84% 45%` amber/gold)
- Dark mode supported
- Responsive sidebar layout (15rem width)
- All interactive elements have `data-testid` attributes
