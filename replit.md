# Gold Regime Lab v3 — XAUUSD Backtest & Monitor

## Overview
This project provides a comprehensive backtesting and monitoring application for XAUUSD (Spot Gold) trading strategies. It integrates a proprietary Gold Regime Classifier and an RSI mean-reversion strategy, offering advanced backtesting capabilities, AI-driven optimization, and real-time market insights. The platform aims to give gold traders a data-driven edge by facilitating strategy development, risk management, and adaptation to market changes through AI-powered tools and continuous learning. Key features include two strategy engines, AI optimization (Auto-Tuner, Hill-Climb), live market analysis, persistent data storage in PostgreSQL, and direct integration with cTrader for strategy export and cloud live trading.

## User Preferences
I want the agent to use simple language and provide detailed explanations. I prefer an iterative development approach, where the agent asks for confirmation before making major changes. I would like the agent to prioritize the Return/DD ratio in optimizations and ensure that any suggested configurations adhere to a maximum drawdown percentage. I prefer a consistent communication style and for the agent to consider all risk management parameters and diagnostic counters when analyzing strategies.

## System Architecture
The application employs a decoupled frontend-backend architecture.

**Frontend**:
-   **Technology**: React, TypeScript, Vite, TailwindCSS, shadcn/ui for components, `wouter` for routing, `react-hook-form` with `zod` for forms.
-   **UI/UX**: Features a permanent dark mode with a gold color theme, responsive sidebar navigation, and `data-testid` attributes for testing.
-   **Charting**: Recharts is used for equity curves, monthly P&L, and regime breakdowns.

**Backend**:
-   **Technology**: Express.js, TypeScript, PostgreSQL for data persistence.
-   **Core Logic**: Includes dedicated modules for regime backtesting (`backtest.ts`), RSI backtesting (`rsi-backtest.ts`), core financial calculations and regime classification (`regime-engine.ts`), data filtering (`filters.ts`), and external data acquisition (`data-fetcher.ts`).
-   **AI Features**:
    -   **AI Advisor (`ai-advisor.ts`)**: Uses OpenAI (GPT-4o) for conversational analysis, parameter suggestions, risk warnings, and tool-calling to execute backtests. It maintains a persistent optimization journal for continuous learning.
    -   **AI Auto-Tuner**: Automates parameter optimization to maximize Return/DD ratio.
    -   **Hill-Climb Optimizer**: Refines strategies by mutating parameters and saving improvements.
-   **Risk Management**: Comprehensive risk controls (max drawdown, daily loss limits, etc.) are integrated into the backtest engine and enforced during live trading.
-   **Data Management**: Historical candle data is loaded from PostgreSQL into memory on startup, with `ensureDataReady()` fetching only new data from external APIs.
-   **cTrader Integration**: `ctrader-export.ts` generates cTrader C# code. The `ctrader-api.ts` module handles WebSocket communication with the cTrader Open API (binary Protobuf) for live trading. Dashboard shows connected account info (ID, balance, leverage, bid/ask) with account switching capability.
-   **Cloud Live Trading Engine (`live-trader.ts`)**: Executes strategies with hardcoded, bulletproof parameters directly in the cloud, enforcing server-side risk management.
-   **Dynamic Locked Parameters & Settings Page**: Critical strategy parameters are stored in the PostgreSQL `locked_params` table. A dedicated Settings page (`/settings`) provides full access to all trading parameters organized in collapsible groups, with real-time editing and a change log. The AI advisor has full authority to both propose changes (requiring user approval) and directly apply changes via the `apply_locked_params` tool when it has evidence-backed rationale. All changes (user and AI) are logged in the `param_changelog` table with source, changed keys, old/new values, and rationale.
-   **Trading Costs**: The backtest engine accurately models real-world trading costs (spread, slippage, commission) to match cTrader execution.
-   **AI Price Structure Analysis**: The AI advisor's system prompt incorporates structural price reading methodologies (e.g., Goldviewfx) to provide informed directional bias and strategy recommendations. An automated fetcher updates the AI with daily analyst ideas.
-   **AI Continuous Learning System (`ai-monitor.ts`)**: Runs autonomously during market hours. Records hourly market observations to `market_observations` table. Logs every trade decision (entry or skip with reason) to `trade_decisions` table. Performs hourly AI reviews that generate learnings stored in `ai_learnings` table. Learnings are fed back into the AI advisor's prompts, creating incremental intelligence. Categories: regime_behavior, entry_timing, risk_management, market_structure, spread_patterns, news_impact, session_patterns, price_action.
-   **15 Trading Safeguards**: Market open check (weekends), rollover gap (21-22 UTC), session filter (shared with backtest), entry window, news blackout (±30 min), spread anomaly (3x normal), max trades/day, consecutive loss limit, max drawdown (25%), daily loss limit (2%), no duplicate positions, regime filter, gap filter, narrow range filter (minRangeATR), extreme ATR filter (maxTrendATRRatio). All visible on dashboard conditions panel.
-   **New DB Tables**: `market_observations` (hourly snapshots), `trade_decisions` (every entry/skip with context), `ai_learnings` (accumulated AI insights with confidence scores and reinforcement counts).
-   **Activity Log Page (`/logs`)**: Unified logging page with 4 tabs — Trade Decisions, Market Observations, AI Learnings, and Parameter Changes. Searchable and filterable. Shows entry/skip decisions with expandable details, market snapshots, AI insights with confidence scores, and full parameter change audit trail with source badges.
-   **Trade Loss Analysis (Strategy Mind)**: When losses occur, the Strategy Mind page shows a detailed breakdown for each loss: what the AI expected when entering, what went wrong (price action analysis), and what was learned. Entry decisions now record full reasoning including regime, price levels, range boundaries, ATR, and expected price movement.
-   **Leverage Display**: Dashboard and Live Trading pages show leverage with proper fallback — uses broker-reported leverage when connected, falls back to configured leverage from locked params with "(config)" label when unavailable.
-   **Backtest Date Range**: Dashboard header shows test period dates and duration (e.g., "Jan 1 — Mar 30 (12w 5d)"). History table shows configured date range for each backtest.
-   **Backtest Strategy Implementation**: Dashboard backtest history rows have Implement (pre-fills backtest form with config), Save as Strategy (saves to strategy library), and Delete actions. Header "Implement Strategy" button applies selected backtest's config.
-   **Daily Market Analysis (`/api/ai/daily-analysis`)**: Comprehensive AI-powered analysis aggregating market snapshot, GoldViewFX (Mr Gold) analyst insights, Asian markets, news events, locked params, and AI learnings. Returns structured JSON with market overview, analyst bias, automated trading plan (entry/SL/TP/warnings), and manual trading plan (bias/entry idea/key levels/risk management). Accessible via "Analyze Market" button on dashboard, displayed in a full-screen overlay panel (`market-analysis-panel.tsx`) with Automated Plan and Manual Plan tabs. The Mr Gold section displays expandable analyst ideas with chart images (og:image) and embedded YouTube videos from GoldViewFX TradingView posts. A Risk Disclaimer is shown at the bottom of all analysis content.
-   **Technical Indicators Engine (`regime-engine.ts`)**: Core indicator calculations including `calcSMA` (Simple Moving Average), `calcMACD` (Moving Average Convergence Divergence — 12/26/9), and `calcADX` (Average Directional Index with +DI/-DI — period 14). These are computed from cached H1 candle data and surfaced via both `/api/technical-indicators` (structured JSON for frontend) and `getMarketSnapshot()` (text for AI advisor context). Frontend displays indicators in a dedicated card within the Market Analysis panel, showing SMA 50/200 with Golden/Death Cross, MACD histogram with momentum direction, ADX trend strength, plus ATR and RSI.
-   **API Endpoints**: `/api/ai-monitor/status`, `/api/ai-monitor/decisions`, `/api/ai-monitor/observations`, `/api/ai-monitor/learnings`, `/api/locked-params/changelog`, `/api/technical-indicators`.

## External Dependencies
-   **Twelve Data**: For real-time and historical XAUUSD prices and Asian market indices.
-   **Finnhub**: Optionally for enriching the economic event calendar with earnings data.
-   **PostgreSQL**: Primary database for all persistent data (market data, backtest results, strategies, locked parameters, analyst ideas).
-   **OpenAI API**: Used by the AI Advisor for natural language processing, strategy analysis, and tool-calling (specifically `gpt-4o`).
-   **cTrader Open API**: For cloud live trading, utilizing WebSocket communication with a binary Protobuf protocol.