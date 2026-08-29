# Strategy & Version History

> Current production strategy plus full version history and resolved issues. See [`replit.md`](../replit.md) for the high-level overview and the current active strategy summary.

## Active Strategy — V12 Learning Mode (current production baseline, June 2026)
**Purpose**: deliberately permissive config so the live demo bot trades far more often and the AI builds a real dataset (wins AND losses) to learn from. The backtest-derived champions (V9–V11) were too selective to trade in the current market, so we relaxed the gates to collect data, then will use that data to design a bespoke strategy.

Deltas applied over V11 (auto-applies via `_v12Applied` flag in `locked-params.ts`; logged to `param_changelog`):
- **Regime opened up**: `midpointBandPct` 0.05→**0.02** (shrinks the "no-trade" midpoint dead zone — was 57% of all skips), `expansionThreshold` 1.06→**1.02**, `compressionThreshold` 0.008→**0.020**, `minRangeATR` 1.5→**1.0**, `maxTrendATRRatio` 5→**8**.
- **Signal more sensitive**: `wickRatio` 0.30→**0.20**.
- **Timing wide open**: `sessionMode` London→**Asian+London+NewYork** (~24h), `entryWindowBars`→**0** (no window restriction), news blackout 30/90→**15/15 min**, `gapFilterEnabled`→**false**.
- **Throughput up, risk kept honest**: `maxTradesPerDay` 5→**12**, `maxConsecutiveLosses` 3→**10**, `riskPerTradePct` 10→**2** (`reducedRiskPerTradePct`→1). Smaller per-trade stake means the 8% daily-loss backstop no longer halts the bot after one swing → MORE trades with cleaner, comparable data, not blatant gambles.
- **Kept**: `rewardRatio` **4:1** (user requirement — min 3:1, 4:1 preferred). **HARD LIMITS unchanged**: leverage 10, maxDrawdownPct 25, startingBalance 3000 (enforced in `getLockedParams`/`updateLockedParams`).
- **Reversible**: revert by adding a `_v13` tune block (same pattern) or via Settings.

## Superseded — V9 Champion (prior backtest baseline)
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
- **May 2026 — Live execution pipeline (22 signals → 0 saved trades over 90 days)**: Five-part fix. (1) Token manager now persists expiry + auto-refreshes within 3-day window; `startProactiveTokenRefresh()` every 6h; `inFlightRefresh` dedupes concurrent refreshes. (2) `onExecution()` fill detection broadened (see landmine in `replit.md`). (3) Duplicate-order prevention (see landmine in `replit.md`). (4) V11 param tune (currently reverted — see above). (5) Reconcile-as-authority for `executeSignal` (see landmine in `replit.md`).
- **May 2026 — cTrader OAuth endpoints**: Replaced dead `connect.spotware.com` URLs with current `id.ctrader.com` + `openapi.ctrader.com`. Added `CTRADER_OAUTH_REDIRECT_HOST=gold-regime-algo.com` secret.
- **May 2026 — AI Chat vision refused images**: Model was reflexively saying "I cannot view images" even though Replit AI proxy supports vision + gpt-4o is multimodal. Fix: `buildChatSystemPrompt()` explicitly tells AI it has vision + image-attached messages get a bracketed prefix confirming the image is visible. Verified by direct API test.
- **May 2026 — Daily Analysis keyLevels hallucinated `support: 0`**: Now computed server-side in `getDailyAnalysis()` from H4 8-bar range with breakout extension + NaN/empty fallbacks. LLM's `keyLevels` is always overridden.
- **Apr 2026 — AI Deep Optimize leverage drift**: Leverage removed from AI-tunable parameter space (was 5-30, now hard-locked at 10). Risk widened to 1-10%. AI prompt rewritten to enforce hard constraints. Any result >25% DD auto-archived immediately.
