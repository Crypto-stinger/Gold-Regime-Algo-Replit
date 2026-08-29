---
name: Multi-market edge scan & validation
description: Scan capability notes plus durable rules for judging cross-market edge claims before money follows them.
---

# Multi-market scan & edge validation

Capability: `listAllSymbols()` + `getHistoricalTrendbars()` — the historical API wire enum is NOT minutes (M1=1, M15=7, D1=12); the internal minute-valued enum is for live subscribe only. FX/index candles must be rescaled to a gold-like daily range before running the S/R engine (level rounding is 2dp — fine at $4000, fatal at 1.08). Scan candle data lives in dev `market_candles` only; keep out of prod. Dev tokens can go stale (prod refreshes them) — on CH_ACCESS_TOKEN_INVALID in a dev script, copy the broker-token settings rows from prod (read-only) into dev.

## Rule: exploratory scan results are NOT decision-grade
**Why:** estimated costs, normalization calibrated on the test sample, and many-market selection bias manufacture fake edges — a rigorous re-test reversed the exploratory scan's top-market ranking (in-sample winners lost out-of-sample; only the gold control held).
**How to apply:** any "market X looks profitable" claim must pass, before money or live wiring follows it: (1) real broker costs debited from realized P&L as CASH per trade (spread + slippage + commission with minimums + financing) — an entry-price offset is NOT a cost model when stops/targets are derived from the shifted entry, because target winners then keep their full per-unit P&L; (2) normalization frozen on data strictly before the test window; (3) judgment on the out-of-sample half only; (4) native session hours.

## Rule: cost measurements must be robust, not point samples
**Why:** short live spread samples are unstable — rollover spikes print several× the true spread, a quiet feed can print near-zero — and a single sample flipped a verdict between runs.
**How to apply:** floor the worst-case cost leg at broker-typical spreads, bracket best/worst, require the verdict to hold under both ends, and cross-check every DROP verdict at zero cost so it is independent of cost assumptions. Commission-rate conversion to price units is only exact for USD-notional symbols — refuse (fail loud) rather than guess for index CFDs or non-USD quotes.
