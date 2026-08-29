---
name: Gold trend-filter validation
description: A conservative MA/ATR breakout-retest candidate was profitable in earlier data but failed its later out-of-sample window.
---

Do not enable the basic Gold trend-continuation candidate live. It showed attractive in-sample selectivity and drawdown, but its later out-of-sample check was decisively negative; full-window results are not sufficient evidence.

**Why:** A strategy that appears to solve missed trend moves in a historical aggregate can still fail in the next regime. Enabling it would replace one known weakness with unvalidated loss risk.

**How to apply:** Treat the read-only comparison script as a baseline for future variants. Require a fresh, untouched out-of-sample segment and realistic costs before proposing any live strategy or parameter change.