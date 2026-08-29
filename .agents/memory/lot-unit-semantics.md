---
name: Lot-unit semantics (oz vs broker lots)
description: Backtest engines size in OUNCES, live trader in cTrader volume units; the margin-cap formula is correct per-unit-system — do not "fix" by adding contractSize twice.
---

Three unit systems coexist and are each internally consistent:

- **Backtest engines** (`backtest.ts`, `rsi-backtest.ts`): internal trade `lotSize` is in **ounces**. P&L = `(exit − entry) × lotSize`. Margin cap `maxLots = balance × leverage / price` is correct in oz units (notional = oz × price). Adding `contractSize=100` here would double-count and make the cap 100× too tight. NOTE (July 2026): the `config.lotSize` INPUT is now broker lots — the fallback path converts `config.lotSize × 100` to oz.
- **Live trader**: volume in cTrader units (10000 = 1 broker lot = 100 oz). P&L = `priceDiff × volume / 100`. Sizing: `ounces = risk$ / stopDistance`, `volume = oz × 100`. No software margin cap — broker enforces margin; risk-based sizing keeps usage tiny.
- **xau-calc engine**: broker lots with explicit `contractSize=100` in margin math (`price × contractSize × lots / leverage`). Already matches the "prop-safe" formula.

**Why:** An external/AI review (July 2026) flagged the margin cap as "unsafe for gold, missing contractSize" based on the shorthand formula in replit.md. The code is correct — the critique assumed broker-lot units where the backtest uses ounces.

**How to apply:** Before "fixing" any sizing/margin formula, first identify which unit system that file uses. User-facing convention (Chairman decision, July 2026): everything shown to the user is cTrader broker lots 0.01–1.0 (0.01 = 1 oz); engines keep their internal units.
