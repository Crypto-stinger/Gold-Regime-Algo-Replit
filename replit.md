# Gold Regime Lab — XAUUSD Backtest & Monitor

## Overview
A backtesting and monitoring application for the Gold Regime Playbook strategy, which trades XAUUSD (Spot Gold) using:
- H4 timeframe for regime detection (Trend vs Range via ATR comparison)
- H1 timeframe for trade execution
- ATR-based stop losses
- Configurable reward:risk ratio (default 4:1)

## Architecture

- **Frontend**: React + TypeScript, Vite, TailwindCSS, shadcn/ui components
- **Backend**: Express.js, TypeScript, in-memory storage (MemStorage)
- **Charts**: Recharts (AreaChart, BarChart, PieChart)
- **Forms**: react-hook-form + zod + shadcn Form components
- **Routing**: wouter

## Pages

| Route | Page | Description |
|-------|------|-------------|
| `/` | Dashboard | Shows latest backtest stats, equity curve, regime pie chart, recent trades |
| `/backtest` | Run Backtest | Configure and run a XAUUSD simulation with sliders for all parameters |
| `/trades` | Trade Log | Full filterable trade table, monthly P&L bar chart |
| `/strategy` | Strategy Docs | Full strategy documentation with rules, tables, entry logic |

## Key Files

- `shared/schema.ts` — All TypeScript types: BacktestConfig, Trade, BacktestResult, BacktestStats
- `server/backtest.ts` — The backtest simulation engine (price generation, regime detection, strategy logic)
- `server/routes.ts` — API endpoints: POST /api/backtest, GET /api/backtests, GET /api/backtest/:id, DELETE /api/backtest/:id
- `server/storage.ts` — MemStorage implementation
- `client/src/App.tsx` — Root app with SidebarProvider and routing
- `client/src/components/app-sidebar.tsx` — Navigation sidebar
- `client/src/components/theme-toggle.tsx` — Dark/light mode toggle
- `client/src/pages/dashboard-page.tsx` — Main dashboard
- `client/src/pages/backtest-page.tsx` — Backtest configuration form
- `client/src/pages/trades-page.tsx` — Trade log with filters
- `client/src/pages/strategy-page.tsx` — Strategy documentation

## Backtest Engine

The simulation:
1. Generates realistic H1 XAUUSD candles using GBM with regime-switching (trend/range/neutral)
2. Builds H4 candles by grouping every 4 H1 candles
3. Calculates ATR(14) on H4 and compares to 20-period rolling avg to classify regime
4. On each H1 candle: checks current H4 regime, looks for breakout (trend) or mean-reversion (range) entries
5. Uses ATR×multiplier for stop loss, SL×rewardRatio for take profit
6. Tracks balance, equity curve, drawdown, monthly returns

## Design

- Gold color theme (primary: `43 84% 45%` amber/gold)
- Dark mode supported
- Responsive sidebar layout (15rem width)
- All interactive elements have `data-testid` attributes
