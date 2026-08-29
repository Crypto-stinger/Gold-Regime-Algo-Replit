---
name: Swing-engine live redesign readiness gate
description: Why the live engine swing-first redesign stays deferred — the live dataset has no real win/loss outcomes to design on.
---

# Swing-engine live redesign readiness gate

The "redesign the live trading engine toward an actual swing model" work is
**precondition-gated**: it may only happen once the live dataset contains enough
*real* wins AND losses to backtest a bespoke strategy. V12 Learning Mode exists
specifically to collect that dataset first; doing the redesign on thin data is
explicitly forbidden.

**Rule:** Before attempting the swing-engine redesign, verify the live dataset has
a meaningful count of trades with non-NULL, non-zero realized P&L (actual broker
fills that won or lost). If they're absent, defer — make no engine changes.

**Why:** An earlier snapshot looked phantom-dominated, but a later read (with P&L
backfill working) found ~19 trades with REAL broker P&L: ~63% win rate, net-positive
in R-terms — a genuine directional edge. Fill/P&L capture DOES function now. The
catch: historical realized R:R is CONTAMINATED — winners were closed early by the AI
during chat (see ai-chat-early-close.md), so raw win-size badly understates the edge.
The data exists but must be cleaned/regrown (un-interrupted trades) before designing
a swing model on it.

**Deeper blocker (revised):** Capture works; the true distortion was chat-driven
early closes cutting winners (ai-chat-early-close.md). The unblocker is (1) a hard
code guard so the AI can't close/flip open positions on chat, and (2) let winners
run to target, THEN collect clean trades. Only clean, un-interrupted outcomes should
feed a swing redesign.

**How to apply:** When this deferred task resurfaces, first re-run the readiness
check (count live_trades with real win/loss P&L). If still phantom-dominated,
the fill-capture problem must be solved before the swing redesign is even
possible. Any eventual engine change must respect HARD LIMITS (leverage 10, max
DD 25%, balance >= $3000) and go through the locked-params proposal/approval flow
— no silent engine changes.
