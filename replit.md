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

## Documentation Index
This README is the lean, always-current core. Detailed reference lives in `docs/`:
- [`docs/architecture.md`](docs/architecture.md) — Frontend/backend stack + file map, 15 trading safeguards, dynamic locked params, active-strategy visibility, trading costs, live-trade lifecycle, technical indicators.
- [`docs/features.md`](docs/features.md) — Page-by-page guide + AI features (Daily Market Analysis, Situation Reports, Daily Self-Review, Chat File Upload).
- [`docs/database-and-api.md`](docs/database-and-api.md) — Database tables + key API endpoints.
- [`docs/integrations-and-auth.md`](docs/integrations-and-auth.md) — External dependencies + Replit Auth setup.
- [`docs/strategy-and-history.md`](docs/strategy-and-history.md) — Active strategy details, V11 tune, full version history, resolved issues.

## System Architecture (summary)
**Frontend**: React + TypeScript + Vite + TailwindCSS + shadcn/ui, `wouter` routing, permanent dark mode (gold theme). **Backend**: Express.js + TypeScript + PostgreSQL (Neon). Key engines: `regime-engine.ts`, `backtest.ts`/`rsi-backtest.ts`, `live-trader.ts`, `ctrader-api.ts`, `ai-advisor.ts`, `ai-monitor.ts`, `system-watchdog.ts`. Full detail in [`docs/architecture.md`](docs/architecture.md).

### Risk Management — HARD LIMITS
**Leverage = 10x fixed. Max DD = 25% fixed.** Enforced everywhere (Zod schema, backtest form, server clamping, AI tool defs, auto-tuner, locked params). Starting balance defaults to $3,000 (cTrader demo allows $1,000 or $3,000).

**CRITICAL — leverage is margin-only**: Position sizing = `lotSize = riskAmount / stopDistance` (risk-based, no leverage multiplier). Margin cap = `maxLots = (balance × leverage) / price`. Matches live trader exactly. Do NOT multiply risk by leverage anywhere.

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

## Active Strategy — V12 Learning Mode (current production baseline, June 2026)
**Goal**: trade far more often so the AI accumulates a real dataset (wins AND losses) to learn from — the V9–V11 backtest champions were too selective to trade in the current market. Deliberately permissive: regime dead-zone shrunk (`midpointBandPct` 0.02), trends/ranges easier to qualify, `sessionMode=Asian+London+NewYork` (~24h), `entryWindowBars=0` (unrestricted), news blackout 15/15, gap filter off, `maxTradesPerDay=12`, `maxConsecutiveLosses=10`. **Risk kept honest** so results aren't gambles: `riskPerTradePct=2` (smaller stake → daily-loss backstop doesn't halt after one swing → MORE, cleaner trades), `rewardRatio=4:1` (min 3:1). **HARD LIMITS unchanged** (leverage 10, maxDD 25, balance 3000). Auto-applies via `_v12Applied` flag in `locked-params.ts`; logged + reversible. Once enough live data accrues, use it to backtest and design a bespoke strategy.

Full V12 deltas, prior champions (V9–V11), version history (V2→), and resolved issues are in [`docs/strategy-and-history.md`](docs/strategy-and-history.md).

## Known Open Issues (May 27, 2026)
1. **`gold-regime-algo.com` DNS not resolving** anywhere — domain stuck in registrar `clientHold` after ICANN verification expiry. User re-verified the ICANN email; awaiting registrar to lift suspension. Replit support needed. Workaround: `gold-regime-monitor.replit.app` (must be added to deployment's custom-domain list so `REPLIT_DOMAINS` includes it for Replit Auth).
2. **`entryWindowBars=0` (RESOLVED — non-bug)** — Investigated: `isWithinEntryWindow()` in `live-trader.ts` returns `true` whenever `entryWindowBars <= 0`, i.e. `0 = no entry-window restriction` (the MOST permissive setting), not a broken/reverted value. V12 Learning Mode intentionally sets it to 0. The V11 "07–15 UTC window" idea was a *restriction* we deliberately do not want while collecting learning data.
3. **Production deployment restarting every 1-2 hours** — `system: received signal terminated` in logs followed by clean restart. Not a crash. Likely Replit infra scaling/sleep cycle. Trade state lost on each restart but reconcile recovers open positions.
4. **DB connection timeouts during trade execution** — At least one trade attempt aborted by 3 simultaneous Neon query timeouts right after sizing was computed. Reconcile-as-authority fix should recover this, but worth confirming end-to-end.
5. **AI Scout vetoes nearly every check** — AI Monitor itself suggests relaxing the `no_trade` regime filter during 13-15 UTC peak hours when ATR_H1 is $13-15 + spreads <$0.15. Not yet implemented.
6. **Dev workspace cTrader errors** — `ACCESS_DENIED` / `CH_ACCESS_TOKEN_INVALID` on every dev workflow start. Expected and harmless — dev DB has no OAuth tokens (OAuth was only completed against production DB). Production bot is healthy. Don't try to "fix" by re-running OAuth in dev unless intentionally testing in dev.
