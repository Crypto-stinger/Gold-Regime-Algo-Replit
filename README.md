# Gold Regime Lab — Project Handoff Export

**Snapshot date:** 25 August 2026  
**Timezone for the project review:** Europe/London  
**Export purpose:** Preserve the current source and provide an honest statement of project maturity.

## Executive status

**Stage: research prototype / operational trading platform shell.**

This project is **not proven production-capital-ready** and should not be represented as an autonomous profitable trading system.

The project has a functioning application structure around:

- XAUUSD market data and technical analysis
- React/Vite web interface
- Express/TypeScript backend
- PostgreSQL persistence
- cTrader Open API connectivity
- broker-backed trade reconciliation work
- risk and FTMO safety rails
- backtesting and research scripts
- AI market commentary, daily reviews, and durable reference knowledge

The main unresolved issue is the strategy-learning loop. The system stores substantial AI commentary and review history, but it does not yet reliably turn clean broker-backed trade evidence into tested, approved improvements to the live strategy.

## Local desktop launch

Use [Launch Gold Regime Lab.bat](C:/Users/nigel/OneDrive/Desktop/Launch%20Gold%20Regime%20Lab.bat) from the Desktop.

The local launcher:

- loads the project `.env` without printing secrets;
- disables Replit login locally with `AUTH_MODE=disabled`;
- returns a local desktop user so the dashboard opens directly;
- forces `CTRADER_AUTO_TRADE=false`, `CTRADER_ENABLED=false`, and `BOT_EXECUTION_MODE=observe`;
- disables startup background jobs with `STARTUP_JOBS=disabled`;
- starts the dashboard at `http://localhost:5000`.

Production/Replit auth is unchanged. The domain `gold-regime-algo.com` should continue to be treated as the Replit-connected production surface unless deliberately changed.

## Current live strategy

The primary strategy is **V16 S/R Bounce-or-Breakout**, selected by:

```text
strategyMode = "sr_bounce"
```

The intended configuration is:

- XAUUSD
- Daily support/resistance levels
- 90-day level lookback
- Minimum 2 touches
- 4-point level tolerance
- 3-point bounce zone
- 3-point bounce stop buffer
- 2-point breakout buffer
- Adaptive target, 10–40 points
- 33% partial take-profit at +10 points
- Break-even after TP1
- 0.5% risk per trade
- Maximum 10 trades per day
- Four-hour level cooldown
- $500 daily profit banking halt
- $2,000 daily loss halt
- News, spread, rollover, Friday-close, drawdown, and broker-safety rails

The older hourly regime strategy is intended to be bypassed while V16 S/R mode is active.

## Evidence available at export

The V16 backtest previously recorded:

- 54 trades
- 63% win rate
- Profit factor 2.82
- Approx. +$19,760 result
- Approx. 1.65% maximum drawdown

That historical result is not sufficient proof of live profitability.

The recent primary-account ledger reviewed on 25 August showed:

- 3 recent closed trades
- 1 win and 2 losses
- Net P&L: approximately **-$390.52**
- Average win: approximately **+$22.13**
- Average loss: approximately **-$206.33**

The recent winner was reduced by partial-profit and break-even behaviour, while the losses were materially larger.

## Critical unresolved finding

Production logs recorded a live **1-touch breakout**, while the saved V16 configuration requires **2 touches**.

The current workspace source appears to enforce the two-touch rule, so the discrepancy may be caused by:

- a production deployment that predates the current source;
- a runtime/persisted-parameter mismatch; or
- a logic path that bypasses the expected filter.

This must be resolved before changing V16 parameters or relying on its live results.

## Learning Data Bank — actual state

The production database snapshot reviewed on 25 August contained:

- 1,726 `ai_learnings` rows
- 54 `learned_knowledge` snapshots
- 42 `daily_reviews`
- 1,245 `trade_decisions`
- 77 `live_trades`
- 28 `strategy_changelog` entries

The largest learning categories were:

- `ai_suggestion`: 668
- `regime_behavior`: 359
- `system_issues`: 217
- `entry_timing`: 157

The latest durable knowledge document contained reasonable general observations about:

- trading from higher-timeframe range edges;
- sweep-and-reclaim behaviour;
- H4 acceptance and retests;
- avoiding mid-range chop;
- London-to-early-New-York timing;
- not widening stops.

However, this document is currently **advisory context for the AI**, not a validated V16 adaptation mechanism. The daily-review tuning list does not cover the main V16 S/R parameters, and the system is designed not to self-apply unproven strategy changes.

Therefore the correct description is:

> The project has a durable AI journal and research memory, but not yet a closed evidence → hypothesis → out-of-sample test → approved strategy-promotion loop.

## What is working

- Current source is organised as a full-stack TypeScript application.
- V16 configuration and strategy history are persisted.
- cTrader authentication, account discovery, symbol handling, orders, fills, and reconciliation have received substantial safety work.
- FTMO-style hard limits remain part of the design.
- Trade P&L and profit-protection persistence have been addressed in several areas.
- AI knowledge is persisted rather than relying only on ephemeral chat uploads.
- Learned-edge output has safety checks against prompt injection and unsafe persisted instructions.
- Research scripts and tests exist for strategy, cost, news, symbol, broker, and safety behaviour.

## What is not complete

1. Production strategy/runtime parity is not proven.
2. Recent live trades are not consistently linked to the exact decision that created them.
3. Primary and research-account state is not yet fully isolated for clean experiments.
4. The V16 live sample is too small and has had data/reconciliation anomalies.
5. The backtest/live comparison has not been completed with a fully verified production configuration and broker cost model.
6. The learning bank does not yet generate and validate V16-specific hypotheses.
7. The AI can advise and propose, but it does not autonomously discover a reliable trading edge.
8. No claim of continuing profit or strategy superiority is justified by the current evidence.

## Export contents

This archive contains the current project source and supporting material, including:

- `client/` — React frontend
- `server/` — Express backend, trading engine, cTrader integration, AI, storage, tests, and research scripts
- `shared/` — shared schemas/types
- `public/` — public frontend assets
- `docs/` — project documentation
- `research/`, `scripts/`, and `server/scripts/` — research and validation utilities
- `package.json` and `package-lock.json`
- TypeScript, Vite, Tailwind, Drizzle, and Replit configuration
- `replit.md`
- durable project memory notes under `.agents/memory/`
- existing source-level assets that are not generated dependencies or old archive bundles

## Deliberately excluded

For security and portability, the export does **not** include:

- API keys, OAuth tokens, refresh tokens, passwords, session secrets, or `.env` files
- live PostgreSQL data or database credentials
- `node_modules/`
- generated `dist/` output and caches
- `.git/` history and internal Git metadata
- Replit platform skill bundles
- prior ZIP/TAR backups nested inside this export

The database row counts and findings above are a review summary only. They are not a database backup.

## Running the source

Requirements:

- Node.js compatible with the project toolchain
- npm
- PostgreSQL connection configured independently
- cTrader and AI credentials configured through a secure environment/secrets manager if those integrations are used

Typical development commands:

```bash
npm install
npm run check
npm run dev
```

The project includes additional test and research commands in `package.json`. Many integration tests need a reachable database and/or broker-related configuration. Never place credentials directly in source files or this README.

## Recommended next decision

Do not begin another open-ended feature or AI-learning build on the assumption that it will produce profit.

The only technically justified next step is a bounded viability audit:

1. prove the deployed V16 code and parameters;
2. reconcile recent trades with broker history;
3. replay the exact strategy with realistic costs;
4. compare it with a frozen baseline and untouched data;
5. produce a clear go/no-go conclusion.

If that audit cannot demonstrate a credible edge, retain this project as a monitoring/research prototype rather than continuing to fund it as an autonomous profit system.
