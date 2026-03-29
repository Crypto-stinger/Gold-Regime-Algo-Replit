# Gold Regime Lab v3 — XAUUSD Backtest & Monitor

## Overview
This project is a backtesting and monitoring application specifically designed for XAUUSD (Spot Gold) trading strategies. Its primary purpose is to provide a robust platform for developing, testing, and optimizing gold trading strategies, offering both a proprietary Gold Regime Classifier and an imported RSI mean-reversion strategy. The system aims to give traders an edge by providing sophisticated backtesting capabilities, AI-driven optimization, and real-time market insights.

Key capabilities include:
- **Two Strategy Engines**: A 3-state Gold Regime Classifier (Range/Trend/No-Trade) and an RSI cTrader Bot.
- **Advanced Backtesting**: Supports real CSV data upload, historical data management, and a comprehensive suite of configurable parameters, including sophisticated risk management controls.
- **AI-Powered Optimization**: Features an "AI Auto-Tuner" for automated parameter optimization and a "Hill-Climb Optimizer" to refine top-performing strategies.
- **Live Market Analysis**: Provides real-time XAUUSD pricing, regime state detection, key S/R levels, and economic event integration.
- **Persistent Data**: Stores all fetched market data and backtest results in a PostgreSQL database for continuous learning and historical analysis.
- **Integration with cTrader**: Allows exporting optimized strategies directly into cTrader's C# format.

The business vision is to empower gold traders with a data-driven approach to strategy development and risk management, leveraging AI to uncover optimal trading parameters and adapt to changing market conditions.

## User Preferences
I want the agent to use simple language and provide detailed explanations. I prefer an iterative development approach, where the agent asks for confirmation before making major changes. I would like the agent to prioritize the Return/DD ratio in optimizations and ensure that any suggested configurations adhere to a maximum drawdown percentage. I prefer a consistent communication style and for the agent to consider all risk management parameters and diagnostic counters when analyzing strategies.

## System Architecture

The application is built with a clear separation between frontend and backend, ensuring scalability and maintainability.

**Frontend**:
- **Technology Stack**: React, TypeScript, Vite, TailwindCSS for styling, and shadcn/ui for UI components.
- **UI/UX Decisions**: A gold color theme (primary: `43 84% 55%` amber/gold) is used throughout. The app uses permanent dark mode — dark CSS variables are set directly on `:root` and `class="dark"` is hardcoded on the `<html>` element (no theme toggle, no light mode). The layout features a responsive sidebar for navigation. All interactive elements include `data-testid` attributes for easier testing.
- **Charting**: Recharts library is used for various data visualizations like equity curves (AreaChart), monthly P&L (BarChart), and regime breakdowns (PieChart).
- **Form Management**: `react-hook-form` integrated with `zod` and shadcn Form components provides robust form validation and state management.
- **Routing**: `wouter` is used for client-side navigation.

**Backend**:
- **Technology Stack**: Express.js, TypeScript, and PostgreSQL for persistent data storage.
- **Core Logic**:
    - `backtest.ts`: Houses the main regime backtest engine. Uses full (unfiltered) H4 and Daily data for ATR/BB/EMA warmup calculations, while only filtering execution-timeframe data (H1/M15/M1) by the backtest date range. The startIdx is advanced to the first bar within startDate so trades are only counted within the selected range.
    - `rsi-backtest.ts`: Implements the RSI cTrader bot backtest logic.
    - `regime-engine.ts`: Contains core financial calculations (ATR, EMA, BB Width, RSI) and the 3-state regime classifier.
    - `filters.ts`: Manages session filters, event blackouts, and trade entry validators.
    - `data-fetcher.ts`: Handles data acquisition from external APIs and internal event generation.
    - `ai-advisor.ts`: Implements the OpenAI-powered strategy advisor, capable of running backtests via tool calling, performing iterative optimization, and providing contextual analysis with server-side conversation memory. Includes a **persistent optimization journal** (`optimization_journal` DB table) that records every AI suggestion, the before/after backtest stats, and whether the change improved or worsened performance — creating a learning loop across sessions.
    - `risk-validator.ts`: Assesses strategy configurations against safety parameters and assigns a risk rating.
    - `ctrader-export.ts`: Generates cTrader C# source code for strategies.
- **Data Pipeline**: On startup, all historical candle data (M1, M15, H1, H4, Daily) is loaded from PostgreSQL into memory. The `ensureDataReady()` function efficiently fetches only new or stale data from external APIs, ensuring an up-to-date in-memory cache without redundant API calls.
- **AI Features**:
    - **AI Auto-Tuner**: Automatically optimizes parameters to maximize Return/DD ratio through iterative backtesting.
    - **Hill-Climb Optimizer**: Refines existing top strategies by mutating parameters and saving improvements.
    - **AI Advisor**: Utilizes OpenAI's GPT-4o for conversational analysis, parameter suggestions, risk warnings, and the ability to execute backtests directly. It tracks all 10 risk control parameters and 19 diagnostic counters for comprehensive assessment.
- **Risk Management**: A comprehensive suite of risk controls is implemented in the backtest engine, including max drawdown, daily loss limits, consecutive loss pauses, reduced sizing after losses, and ATR-based risk scaling. These are integral to strategy evaluation and optimization.
- **Persistent Storage**: All backtest results, configurations, and historical market data are stored in a PostgreSQL database, enabling continuous learning for the AI and historical review.

## External Dependencies

-   **Twelve Data**: Used for fetching real-time and historical XAUUSD prices across multiple timeframes (M1, M15, H1, H4, Daily) and Asian market indices.
-   **Finnhub**: Optionally used for enriching the economic event calendar with earnings data.
-   **PostgreSQL**: The primary database for persistent storage of market data, backtest results, and saved strategies.
-   **OpenAI API**: Utilized by the AI Advisor for natural language processing, strategy analysis, parameter suggestions, and tool-calling capabilities (specifically `gpt-4o`).
## Dynamic Locked Params with AI Proposal Flow

**Problem Solved**: LOCKED_PARAMS were hardcoded across multiple files. AI couldn't propose improvements, and changes required code edits.

**Solution**: Locked params are now stored in the PostgreSQL `locked_params` table and loaded dynamically. AI can propose changes via `propose_locked_params` tool, which creates a pending proposal. The user reviews proposals with a before/after comparison in the Admin page and approves or rejects them. On approval, the live trader reloads params automatically.

### Key Files:
- `server/locked-params.ts`: Central module — `getLockedParams()`, `updateLockedParams()`, default values
- `server/storage.ts`: DB tables `locked_params` (current values) and `locked_params_proposals` (proposal history)
- `server/routes.ts`: API endpoints `GET/PUT /api/locked-params`, `GET/POST /api/locked-params/proposals/:id/(approve|reject)`
- `server/ai-advisor.ts`: `propose_locked_params` tool definition + handler, locked params injected into chat context
- `server/live-trader.ts`: Uses `getLockedParams()` on startup, has `reloadLockedParams()` method
- `client/src/pages/admin-sync-page.tsx`: Approval UI with performance comparison, parameter diff table
- `client/src/pages/backtest-page.tsx`: Form defaults loaded from `/api/locked-params` API

### Flow:
1. AI runs backtests and finds better params → calls `propose_locked_params`
2. Proposal saved to DB with status "pending"
3. Admin page shows pending proposals with before/after stats comparison
4. User clicks Approve → params applied to DB, live trader reloaded
5. User clicks Reject → proposal marked rejected, no changes

## Trading Costs (cTrader Realism)

The backtest engine models real-world trading costs to match cTrader execution:
- **spreadPoints**: Bid/Ask spread in price points (default $0.30 for XAUUSD)
- **slippagePoints**: Execution slippage in price points (default $0.10)
- **commissionPerLot**: Per-lot commission in dollars (default $0)

Entry fills: BUY at close + halfSpread + slippage, SELL at close - halfSpread - slippage.
Exit fills: exits also incur halfSpread against the position.
Commission deducted from PnL after trade close.

These params are in locked_params defaults, the backtest form UI (Trading Costs card), AI advisor tool definitions, and the AI system prompt. The AI is instructed to always include spread/slippage in backtests for realistic results.

## AI Price Structure Analysis (Goldviewfx Method)

The AI advisor's system prompt includes structural price reading methodology inspired by the Goldviewfx analyst approach:
- **Higher lows in bearish trends** = early signal that selling momentum is fading and buyers are stepping in earlier
- **Structural shift checklist**: bearish trend → fails to make new low → consecutive higher lows → compression/tightening → breakout (and reverse for bullish-to-bearish)
- **Regime integration**: when regime shows "range" after a trend, the AI checks whether higher lows or lower highs are forming to predict breakout direction
- **Directional bias**: price position relative to range midpoint + swing low/high pattern determines bullish/bearish lean
- **Philosophy**: "Trends don't reverse randomly — they transition." The AI waits for structural confirmation before committing to a directional view.

## Bulletproof Locked Bot (v3.1)

**Problem Solved**: Users were accidentally changing critical regime parameters, destroying bot performance.

**Solution**: Export a "Locked" (bulletproof) version where regime-critical parameters are HARDCODED as private constants and cannot be changed without full C# recompilation.

### Locked Parameters (Hardcoded, Cannot Change):
- Expansion Threshold: 1.2 (was causing only 1-2 trades when accidentally set to 1.78)
- Compression Threshold: 0.018
- ATR Stop Multiplier: 3.0
- Reward:Risk Ratio: 4:1
- Range Width Bars: 10
- Entry Window Bars: 2 (London open first 2 hours)
- Wick Ratio: 0.6
- Midpoint Band %: 0.08
- Session Mode: London+NewYork
- Session ORB Enabled: true

### Safe Parameters (Still Adjustable in cTrader):
- Lot Size, Risk %, Leverage (for position sizing)
- Max Drawdown, Max Daily Loss (for account protection)
- Max Consecutive Losses (for risk management)
- News filters, Gap filters (for market conditions)
- Trailing stop, Retest buffer (minor entry tweaks)

### Download Locked Version:
1. **Strategy Page** → "Download Locked (Bulletproof)" button
2. **Direct Link** → `/api/strategies/export/recommended-locked.algo`
3. **Source Code** → `/api/strategies/export/recommended-locked-source`

### Why This Works:
- Regime classifier (compression/expansion detection) is locked, so it always triggers correctly
- Entry window (2 hours after London open) is locked, preventing timezone confusion
- Reward ratio is locked at proven 4:1, not accidentally changed to 12.8
- The bot will produce expected 10+ trades in backtest period, not 1-2

### Testing:
- Bangkok timezone backtest now produces 10 trades (previously 2 with wrong params)
- Bot trades at hours 11 and 13 UTC (7:00-9:00 London open in UTC)
- Returns 115.5% with 5% max drawdown as designed

## Cloud Live Trading Engine (v3.2)

**Problem Solved**: Exporting .algo files and importing to cTrader caused parameter mismatches. Cloud-based trading eliminates this entirely.

### Architecture:
- `server/ctrader-api.ts` — WebSocket client for cTrader Open API (binary Protobuf protocol)
  - Connects to `wss://demo.ctraderapi.com:5035` or `wss://live.ctraderapi.com:5035`
  - Uses `protobufjs` with hand-defined message schemas matching cTrader proto definitions
  - ProtoMessage wrapper (payloadType + payload bytes + clientMsgId) for all messages
  - Handles app auth → account auth → symbol lookup → spot/trendbar streaming → order execution
  - Auto-reconnect with heartbeat, request correlation via clientMsgId
- `server/live-trader.ts` — Live trading engine using regime-engine.ts
  - All parameters hardcoded (same as bulletproof locked version)
  - Risk management enforced server-side (max drawdown, daily loss, consecutive losses)
  - Real-time regime classification on H1/H4 bars
  - Trade signal generation and execution
- `client/src/pages/live-trading-page.tsx` — Dashboard UI
  - Connection credentials form, start/stop controls
  - Real-time regime, price, P&L display
  - Open positions panel, trade log terminal
  - Locked parameters display

### API Routes:
- `POST /api/live-trading/discover-accounts` — List accounts linked to access token
- `POST /api/live-trading/connect` — Connect to cTrader with credentials
- `POST /api/live-trading/disconnect` — Disconnect
- `POST /api/live-trading/start` — Start live trading engine
- `POST /api/live-trading/stop` — Stop live trading engine
- `GET /api/live-trading/status` — Get connection and trader state
- `GET /api/live-trading/positions` — Get open positions
- `POST /api/live-trading/close-position` — Close a position
- `GET /api/live-trading/logs` — Get trade logs
- `GET /api/live-trading/credentials-status` — Check if env secrets are configured

### Auto-Connect & Strategy Mind (v3.3):
- `CTRADER_AUTO_TRADE=true` env var enables automatic connection and trading on server boot
- `GET /api/live-trading/analysis` — Full strategy analysis endpoint returning:
  - Current regime classification with reasoning
  - Indicator values (ATR H1/H4, BB Width, expansion/compression status)
  - H4 range levels (support, resistance, midpoint, dead zone)
  - Price position relative to range
  - Entry conditions checklist (9 conditions with pass/fail status)
  - Plan of action (what the bot is waiting for)
  - Expected entry setup (price, side, SL, TP, distance away)
  - Performance metrics (balance, P&L, drawdown)
  - Last H1 candle wick analysis
  - 50-bar H1 chart data for visualization
- `client/src/pages/strategy-mind-page.tsx` — Strategy Mind page displaying all analysis data
- VM deployment configured for 24/7 persistent WebSocket connections

### Required Credentials (stored as Replit secrets):
- CTRADER_CLIENT_ID and CTRADER_CLIENT_SECRET (from app registration at openapi.ctrader.com)
- CTRADER_ACCESS_TOKEN (OAuth2 token for account)
- CTRADER_ACCOUNT_ID (ctidTraderAccountId — NOT the login number; use discover-accounts to find it)

### Key Protocol Details:
- cTrader Open API uses binary Protobuf over WebSocket (NOT JSON, NOT TCP with length prefix)
- Account login numbers (e.g., 6086049) differ from ctidTraderAccountId (e.g., 44442153)
- XAUUSD symbol ID = 41 on Raw Trading Ltd / IC Markets
- Balance returned as integer cents (divide by 100)
- Spot bid/ask are raw integers; cTrader reports `digits=2` for XAUUSD but the actual encoding uses 5 decimal places (auto-calibrated on first tick by checking price falls in $1000–$15000 gold range)
- Spot events are delta updates: bid or ask may be 0 when unchanged; keep last known raw values
