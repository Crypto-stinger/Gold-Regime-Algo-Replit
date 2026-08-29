---
name: Multi-symbol live trading plumbing
description: Operational invariants for running the live bot on a non-gold market.
---

- Switching markets is operator-only: an env var picks the symbol, gold is the default, and an unrecognized value must fall back to gold LOUDLY. Nothing autonomous may change the traded symbol.
- **Why:** gold-tuned point distances and 2-decimal price assumptions silently mis-trade another market; a typo must never trade an unintended instrument.
- **How to apply:** every new market needs its own profile (broker name aliases, a plausible price band for spot-scale calibration, native-unit point-distance overrides, min stop distance, spread cap) validated by that market's own backtests before money follows. Risk/safety keys are never per-symbol — loss caps, streak brakes, and the safety gate stay per-account.
- Spot wire scale and price precision are per-symbol and DIFFERENT numbers; calibrate scale against the profile's price band and take precision from broker symbol details (see ctrader-digits-vs-spotscale).
- cTrader volumes are centi-units everywhere (min/step/lotSize included). ALL order paths — including operator test orders — must quantize to the broker's real min/step grid; gold's min (100) is invalid on FX (commonly 100000). Lots display divides by the broker lotSize, never a hardcoded gold constant.
- Trades are tagged with their symbol in the DB (old rows backfill as gold); safety aggregations intentionally stay account-global.
- The normalized `spot` stream is primary-market only; read-only multi-market views consume `spotRaw` and calibrate each symbol independently. Subscribe watchlist symbols through the idempotent per-symbol broker path, never a mixed raw batch.

**Why:** Including an already-subscribed primary symbol in a cTrader batch can reject the whole request, leaving every dashboard price uncalibrated. Forwarding secondary FX/index quotes through the primary stream also makes the live Gold engine inspect implausible prices.

**How to apply:** New read-only market consumers must use the raw multi-symbol event and cannot update the live trader's price state. Treat one secondary subscription failure as isolated so candle fallback and other markets continue.
