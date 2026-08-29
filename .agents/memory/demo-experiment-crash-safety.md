---
name: Demo experiment crash safety
description: Durable ownership and recovery rules for isolated cTrader demo runners.
---

Every demo order must have a durable intent record with a unique broker label before submission. On any runner restart, only adopt a broker position if it either already has a persisted experiment position ID or exactly matches a durable order label; all other positions are fail-closed.

**Why:** broker acceptance, WebSocket delivery, database writes, and process lifetime are independent. A same-symbol/side match can silently claim a manual or another runner's position, while a missing recovery path can strand an accepted order outside the experiment P&L and risk limits.

**How to apply:** Preserve immutable experiment inception equity/time; reconcile missing closes from each trade's opening time and never synthesize a close without a broker deal. Any new runner, restart logic, or order-flow refactor must retain label-based recovery, hard-stop validation, post-fill risk revalidation, and a stop fence that waits for in-flight placement persistence.

The Demo Lab is also a quarantine/evidence pipeline: compare all approved ideas without changing the V16 control, then promote only individually validated, repeatable components—not an entire profile or its risk settings—through the normal live-safety gates.

**Why:** the useful result may be one entry filter, exit rule, or regime condition rather than a complete published profile; automatic profile promotion would import unknown assumptions and bypass the evidence threshold.

**How to apply:** Treat every result as a versioned proxy observation. A candidate can influence V16 only after separate validation with realistic costs, out-of-sample data, news controls, broker constraints, and explicit operator approval.

For the isolated demo experiments, sizing mode is intentionally broker-max: use the validated broker maximum volume rather than an artificial per-trade percentage cap, while retaining hard stops and account-level pause/flatten controls.

**Why:** the user explicitly chose the demo accounts as the risk sandbox so the experiments can produce meaningful execution evidence rather than being suppressed by undersizing or the broker's minimum-volume grid.

**How to apply:** Never carry broker-max sizing into V16 or any live account. Keep demo-only host routing, one open position, daily entry limits, daily/total loss pauses, protective-order confirmation, label ownership, and emergency stop active.

For pending-order experiments, every pre-fill order intent remains an unresolved broker state until its cancellation or protected fill is reconciled—not evidence that nothing was placed.

**Why:** a process can die between broker acceptance and the post-submit database update. Ignoring the earlier intent states lets a label-matched pending order survive a restart and makes a duplicate replacement entry possible.

**How to apply:** Before considering a new signal, reconcile every unresolved order by durable identity. Adopt only a protected fill, restore a broker-confirmed pending order, or fault/block when ownership cannot be proved; do not infer cancellation from a missing response shape.

For OHLC replay of a resting limit, the candle that first makes the limit executable cannot also decide its stop/target or MAE: OHLC has no intrabar ordering.

**Why:** evaluating the full fill bar can credit a target (or loss) that occurred before the order existed, creating limit-entry lookahead bias precisely where the A/B study needs trustworthy execution modeling.

**How to apply:** Exclude the fill bar from exit/MAE evaluation unless finer-grained data proves ordering. On later bars, test exits and MAE at executable bid/ask prices, including the documented slippage convention; retain stop-first only when a post-fill bar reaches both exits.

Broker execution events can arrive after the client has updated its position cache but before the pending order has been persisted as an open experiment trade.

**Why:** generic “unknown broker position” detection then misclassifies a valid label-matched pending fill and pauses the demo runner before it can manage or report the trade.

**How to apply:** In every execution-event path, first reconcile/adopt unresolved label-matched pending orders (and verify their protective levels), then run generic unknown-position detection. Keep this ordering covered by an event-path test, not only polling/restart tests.

Research execution timing must mean the same thing in replay and at the broker: a completed candle is actionable only after it closes, and a resting order cannot fill at its expiry boundary.

**Why:** mismatched timestamp semantics silently change the resting window and bias fill/no-fill results.

**How to apply:** State the timing convention in the frozen assumptions, persist the evidence needed to audit it, and test both the candle-close start and the exact expiry cutoff.