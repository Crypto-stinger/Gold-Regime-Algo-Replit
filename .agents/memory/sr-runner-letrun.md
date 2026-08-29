---
name: SR runner let-it-run lessons
description: Durable rules for tuning/validating post-TP1 runner exit behavior on the live gold bot
---

- **Never remove a broker take-profit to "let it run" — park it far away instead.** cTrader amend semantics for an omitted TP are ambiguous; SL-only amends elsewhere assume TP is untouched.
- **Live runner management must be behaviorally identical to the backtest that validated it**: same bar series (completed 15-min bars, not polled tick prices), same ATR period, same anchor/stop math — share the actual code between engines and keep a behavioral parity test, not just source checks.
- **All post-TP1 paths must apply the runner controls**, including edge branches like positions too small to split; a fallback that silently reverts to old behavior invalidates the evidence.
- **Tiny TP1 + immediate break-even inverts risk/reward** — winners stop out at $0 on the first wiggle while losers take the full stop.
- **Why:** correct calls were netting a fraction of their moves while losses ran full size.
- **How to apply:** any TP1/break-even/trail change must be re-swept on the standard validation window, keep engine parity, and ship as a pending operator proposal (loosening) — never direct apply.
