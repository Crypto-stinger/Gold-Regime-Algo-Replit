# FTMO Leo GBPUSD Session-Trap Test

**Run date:** 23 August 2026
**Status:** **INSUFFICIENT EVIDENCE — read-only research only; do not switch live trading to GBPUSD.**

## Decision

FTMO's Leo profile supplied a specific, testable idea but not an audited
history. The unfiltered baseline below **lost in development and validation
even with zero execution costs**. The untouched holdout was only modestly
positive before costs and negative after the conservative cost model.

The workspace has no verified historical event archive for the mandatory
major-news exclusion, so this is not a complete performance test of the
declared news-filtered method. It is enough to deny live authorization: there
is no net, cost-aware evidence supporting a GBPUSD switch. GBPUSD stays
scan-only/read-only behind the existing `symbol-config` validation gate.

## Data and split

- Broker-derived development `market_candles` data: 12,672 GBPUSD M15 bars and
  284 daily bars.
- Available M15 span: 1 February–4 August 2026.
- Frozen chronological split:
  - **Development:** 1 February–22 May
  - **Validation:** 23 May–28 June
  - **Untouched holdout:** 29 June–4 August
- The strategy rules and costs were frozen before examining the holdout.

## Mechanical rule card

This formalization deliberately resolves every ambiguous phrase in the profile:

1. **Timing:** use a DST-aware local session clock. Evaluate only the second
   and third hours of London and New York: 09:00–11:00 in each market's local
   time, on 15-minute bars.
2. **Prior session:** the eight hours immediately before local 08:00 session
   open. This is the Asian range for London and the London range for New York.
3. **Trap:** a long requires a low at least 0.1 pip below the prior-session low
   and a close back above it; a short is the mirror at the prior-session high.
4. **Entry:** place one limit order at that prior-session boundary, valid only
   for the next M15 bar. At most one candidate is considered per session.
5. **Stop:** one pip beyond the extreme of the signal bar and preceding two
   M15 bars.
6. **Target:** the nearer of 3R and the prior completed daily opposite extreme.
   If the daily extreme is on the wrong side of entry, skip the trade.
7. **No management:** no break-even, trail, partial close, discretionary exit,
   or new signal while a position is open. The fixed stop/target remains until
   exit; an OHLC bar that can touch both resolves stop-first.
8. **Major news exclusion:** reject entries within ±30 minutes of a high-impact
   calendar event or a named FOMC, NFP/non-farm, inflation, CPI, or PCE release.
9. **Risk rails:** start with $100,000, risk 0.5% of balance per trade,
   1,000-unit research volume grid, maximum two entries a day, a simplified
   UTC cash-balance 5% daily-loss floor, and 10% total-loss floor. Before
   entry, reserve the expected stop loss plus costs so a normal stopped trade
   cannot cross those floors.

## Cost model

The base case debits **2.35 pips round trip** on every position:

- 1.20-pip spread,
- 0.40-pip slippage on each side,
- 0.35-pip round-trip commission.

This is deliberately conservative but not broker-confirmed. The project’s
previous single in-session quote was stale/cached and broker commission/swap
metadata is still unavailable. A zero-cost floor is included only to show
whether the price pattern itself survives; it is not a tradeable result.

## Results

### Base costs: 2.35 pips round trip

| Window | Trades | Win rate | Net P&L | Expectancy | PF | Peak-to-trough DD |
|---|---:|---:|---:|---:|---:|---:|
| Development | 31 | 22.6% | -$9,761.90 | -0.655R | 0.45 | 11.15% |
| Validation | 13 | 7.7% | -$8,409.63 | -1.343R | 0.12 | 8.41% |
| Untouched holdout | 21 | 28.6% | -$6,862.80 | -0.667R | 0.47 | 7.73% |

The development rail rejected 21 later fills once the expected loss could
cross the static 10% total-loss floor. Peak-to-trough drawdown can exceed that
static floor after an earlier gain; it is reported as a diagnostic, not a
trailing account rule.

### Zero-cost floor

| Window | Trades | Win rate | Net P&L | Expectancy | PF | Peak-to-trough DD |
|---|---:|---:|---:|---:|---:|---:|
| Development | 52 | 21.2% | -$5,512.29 | -0.212R | 0.73 | 10.04% |
| Validation | 13 | 7.7% | -$4,418.92 | -0.691R | 0.25 | 4.42% |
| Untouched holdout | 21 | 28.6% | +$1,426.47 | +0.143R | 1.19 | 3.57% |

The holdout's 21-trade, zero-cost result is not sufficient to overturn the
losses in the pre-specified validation window, and it becomes negative under
costs. It is not positive edge evidence.

## Regime and failure evidence

- **High-volatility prior-day regime was consistently weak:** base-cost
  expectancy was -0.870R in development, -1.748R in validation, and -0.853R
  in holdout. This is a risk clue, not a tuned filter.
- **Normal regime did not rescue it:** base-cost expectancy was -0.907R,
  -0.747R, and -0.440R across development, validation, and holdout.
- **The pattern is execution-sensitive:** a +0.143R zero-cost holdout becomes
  -0.667R after 2.35 pips round-trip costs.
- **Fill attrition was material:** 34 of 86 development candidates, 10 of 23
  validation candidates, and 10 of 31 holdout candidates never revisited the
  limit on the next M15 bar.
- **Data quality was enforced:** eight validation-session candidates were
  excluded because the stored feed did not contain all 32 contiguous M15 bars
  required for the prior eight-hour range. No incomplete prior range is used.
- **Losses dominated exits:** base-cost results had 24 stops / 7 targets in
  development, 12 / 1 in validation, and 15 / 6 in holdout.

## News-data limitation

The engine implements and unit-tests the stated major-news blackout, but this
workspace retains only the current/future `econ_calendar_cache` feed, not a
verified historical February–August 2026 event archive. Consequently zero
candidates were removed for news in this run. An unfiltered loss does **not**
prove that the declared news-filtered strategy loses: the missing filter could
have removed losses or wins. This report therefore labels the figures an
**unfiltered baseline**, not a rejection of the complete hypothesis.

The account rails are also a research approximation, not a claim to reproduce
FTMO's account timezone or mark-to-market daily-equity rule. They reset at UTC
midnight and use realized cash balance. This is sufficient to limit the
backtest's risk budget, but it should not be represented as an exact FTMO rule
simulation.

The London/New York session clock itself is regression-tested around both DST
transitions, including the March period when US and UK clocks differ.

## Reproduction and safety boundary

```bash
npm run test:ftmo-gbpusd-session-trap
npm run research:ftmo-gbpusd-session-trap
```

The runner performs read-only `SELECT`s from `market_candles`; it does not
write market data, alter locked parameters, set `TRADE_SYMBOL`, or modify
`symbol-config`. GBPUSD retains `validated: false`, so the live trader refuses
to start with it even if an operator changes the environment variable.