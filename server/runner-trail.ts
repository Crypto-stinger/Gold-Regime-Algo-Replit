/**
 * Shared "let winners run" runner-trail math.
 *
 * BOTH the backtest engine (sr-backtest.ts) and the live trader
 * (live-trader.ts managePositions) MUST use these helpers so the live ATR
 * trail behaves exactly like the backtest that validated it:
 *   - the anchor is the best price reached in COMPLETED 15-minute bars since
 *     TP1 (seeded at the TP1 price), never a polled tick price;
 *   - the stop is anchor -/+ mult x ATR, rounded to cents, tighten-only.
 *
 * ── REAL-DATA MULTIPLIER REVIEW (Aug 2026, srRunnerTrailAtrMult = 2.5) ──
 *
 * Reviewed 11 closed runner trades (tp1_done=true) from production:
 *
 *   Exit type breakdown:
 *     - 8  BE-stop exits: price hit TP1, runner ran a few bars, then reversed
 *          back to the break-even stop. Expected market behaviour — the trail
 *          never had an opportunity to move above BE. Not a multiplier issue.
 *     - 1  Genuine ATR trail stop-out: Trade #86 (buy XAUUSD)
 *          Entry 4076.06 → Peak anchor 4178.94 → Exit 4165.80
 *          Inferred ATR at exit ≈ 5.25 pts
 *          Profit returned at exit: 13.14 pts = exactly 2.5x ATR (by construction)
 *          Runner premium vs fixed-TP exit: +$412 (+3.6x better than fixed TP)
 *     - 1  Loss (reversed below entry after TP1 partial banked)
 *     - 1  AI-managed close before trail fired
 *
 *   Verdict: KEEP 2.5x. Reasons:
 *     1. n=1 genuine trail exit is insufficient to override the 69-trade
 *        backtest that already tested 1.5x and 3.5x and picked 2.5x.
 *     2. The one real trail exit was a large winner. Tightening to 1.5x would
 *        have added only ~5 pts to the exit price — too small to justify the
 *        added shakeout risk on noisy m15 bars (ATR ≈ 5 pts).
 *     3. The 8 BE-stops confirm the trail is NOT prematurely stopping runners
 *        that have further to go; those trades simply ran out of momentum.
 *     4. Revisit when ≥10 genuine trail stop-outs are available for a
 *        statistically meaningful comparison.
 */
import type { Candle } from "@shared/schema";

export type TradeSide = "buy" | "sell";

/** Fold one completed bar's extreme into the trail anchor. */
export function updateRunnerExtreme(
  side: TradeSide,
  prevExtreme: number,
  barHigh: number,
  barLow: number,
): number {
  return side === "buy"
    ? Math.max(prevExtreme || barHigh, barHigh)
    : Math.min(prevExtreme || barLow, barLow);
}

/** Trail stop from the current anchor: extreme -/+ mult x ATR, 2dp. */
export function computeTrailStop(
  side: TradeSide,
  extreme: number,
  atr: number,
  atrMult: number,
): number {
  const raw = side === "buy" ? extreme - atrMult * atr : extreme + atrMult * atr;
  return +raw.toFixed(2);
}

/**
 * Recompute the anchor from completed bars (live path). Equivalent to the
 * backtest's incremental per-bar update because max/min are associative.
 * `sinceMs` should be the START of the bar in which TP1 happened — the
 * backtest includes that bar's extreme in the anchor.
 */
export function runnerExtremeFromBars(
  side: TradeSide,
  tp1Price: number,
  bars: Candle[],
  sinceMs: number,
): number {
  let extreme = tp1Price;
  for (const b of bars) {
    if (new Date(b.timestamp).getTime() < sinceMs) continue;
    extreme = updateRunnerExtreme(side, extreme, b.high, b.low);
  }
  return extreme;
}
