# Gold gamma proxy validation — research protocol and current finding

**Status (2026-08-24): INSUFFICIENT EVIDENCE — research only.** No dated,
machine-readable historical GC gamma-level export is present in the project.
There is therefore no honest out-of-sample result, no feed-purchase
recommendation, and no permission for gamma to influence V16 or a demo runner.

## Instrument and timestamp contract

The study accepts only individual **COMEX Gold futures (`GC`)** contracts,
not a continuous or back-adjusted series. CME specifies one GC contract as
**100 troy ounces**, quoted in US dollars and cents per troy ounce, with a
minimum price fluctuation of **$0.10/oz ($10/contract)**. CME Globex runs
Sunday–Friday **5:00 p.m.–4:00 p.m. America/Chicago**, with its daily
60-minute 4:00–5:00 p.m. CT break (displayed by CME as 6:00 p.m.–5:00 p.m.
ET). It lists monthly contracts for 26 consecutive months plus June and
December contracts in the nearest 72 months; GC trading terminates at 12:30
p.m. CT on the third-last business day of the contract month.

Gold options are options on those GC futures. The Gold options rulebook maps
the January/February, March/April, May/June, July/August,
September/October, and November/December option cycles to their respective
February, April, June, August, October, and December underlying GC months.
A vendor export must provide:

- the dated underlying contract (for example `GCZ6`), the option expiry,
  strike, source URL, and a snapshot identifier;
- `observed_at` and the later `available_at`, both ISO-8601 UTC. A level is
  unavailable to the test until `available_at`; each must include a UTC clock
  time and `Z` suffix—date-only and local-time posts are rejected;
- GC and XAUUSD reference prices captured with the snapshot. Both are
  USD/troy-ounce quotes, but they are different markets. The proxy is mapped
  as `XAU reference + (GC level − GC reference)` rather than declaring their
  prices identical;
- the exchange session represented in the export. Preserve the source's
  `America/Chicago` session and daylight-saving conversion, then normalize to
  UTC before joining cTrader candles. Do not hard-code a UTC rollover hour:
  CME's daily pause shifts with US daylight saving time.

All rows of one vendor snapshot must have the same observed time, availability
time, source, source URL, and dated GC contract. A malformed or staggered row
discards the whole snapshot rather than activating a partial surface.

At every GC roll, record the individual contract and use its own matching
option expiries. The rollover convention is intentionally non-synthetic:
switch only when a newly available vendor snapshot explicitly names the next
dated GC contract; do not calculate a continuous roll, back-adjust a strike,
or transfer a level from one contract to another. If two sources share the
latest `available_at`, the validator fails closed rather than blending their
surfaces. A snapshot expires after 36 hours; an old Friday level is not
silently carried through an unobserved Monday session.

Sources consulted:

- [CME Gold futures contract specifications](https://www.cmegroup.com/markets/metals/precious/gold.contractSpecs.html)
- [CME Gold options contract specifications](https://www.cmegroup.com/markets/metals/precious/gold.contractSpecs.options.html)
- [CME Rulebook Chapter 115: Gold Options](https://www.cmegroup.com/rulebook/COMEX/1a/115.pdf)
- [MenthorQ Gold futures and gamma guide](https://menthorq.com/guide/gold-futures-and-gamma-levels-explained/)

MenthorQ publicly describes Gold gamma coverage, but its public material did
not supply a timestamped historical GC-level export suitable for this test.
SpotGamma does not have a public unattended API path. Neither is silently
scraped or used as evidence.

An additional public-source screen on 24 August 2026 did not change that
finding. The public Options Analysis Suite GC page describes a daily-after-close
snapshot, but does not expose an archived export with the required
`available_at` provenance. CME advertises historical Greeks and implied
volatility access through its API/DataMine products, but no entitled export was
available in this workspace. FlashAlpha documents an `as_of` field and
historical per-strike GEX, but its public example is an equity symbol and no
contract-specific GC export with option expiry, strike surface, and actual
availability timestamp was obtained. These are procurement leads, not study
observations.

## Test design

`server/scripts/validate-gold-gamma.ts` loads the existing XAUUSD candle
history and runs the immutable V16 S/R engine with its existing modeled costs:
**$0.30 spread plus $0.10 slippage per ounce**. In both arms it applies the
same `evaluateNewsGuard()` blackout (high-impact events, with the established
Monday/Friday widening). Historical calendar coverage is reported by the
runner; it must be interpreted as recurring-event context where a historical
real-time calendar export is unavailable.

The first half of available 15-minute XAUUSD dates is descriptive/in-sample
only. The later half is the out-of-sample decision window. The candidate is
not a new strategy:

1. It observes a reaction-zone trade when V16 enters within $3 of a valid
   mapped gamma level.
2. It separately labels that entry as trend or range from the eight completed
   15-minute bars before entry (directional efficiency ≥0.65 is trend).
3. Its only filter hypothesis is to avoid buying into an externally labelled
   call-wall/resistance or selling into a put-wall/support. Gamma-flip and
   zero-gamma levels are never execution rules.

The report prints sample size, P&L, profit factor, max drawdown, and
false-positive rate for reaction-zone trades and avoided baseline entries.
The filter runs the full engine again, so its portfolio metrics include
path-dependent daily limits and cooldowns. The avoided-entry row is explicitly
the baseline counterfactual and exposes avoided winners as false positives.

## Run recorded on 2026-08-24

The supplied study input contains only its CSV header: **0 valid observations,
0 rejected observations**. The validator still ran the costed, news-guarded
V16 baseline over the available XAUUSD M15 history, then stopped short of any
gamma conclusion:

| Window | V16 + existing news guard | Gamma reaction | Avoided entries |
| --- | --- | --- | --- |
| Descriptive / 2026-02-01–2026-05-13 | 41 trades, +$16,099, PF 3.05, max DD $1,711 | 0 trades — N/A | 0 — N/A |
| OOS / 2026-05-14–2026-08-24 | 46 trades, +$6,577, PF 1.59, max DD $3,670 | 0 trades — N/A | 0 — N/A |

Both reaction-zone and avoided-entry false-positive rates are **N/A**, not
0%, because their denominators are zero. The command reports this as
`INSUFFICIENT / NOT CLEARED`; calculating a filtered P&L or PF from absent
levels would manufacture evidence.

## Predeclared gate

No result may be considered for an operator-approved, still-controlled next
experiment unless all OOS conditions hold:

| Requirement | Threshold |
| --- | ---: |
| Distinct valid vendor snapshots | at least 60 |
| Distinct valid OOS snapshots | at least 30 |
| Gamma reaction-zone trades | at least 20 |
| Avoided baseline entries | at least 10 |
| Candidate PF improvement | at least +0.15 |
| Candidate net P&L improvement | at least +10% |
| Candidate max drawdown | no higher than baseline |
| Avoided-entry false positives (baseline winners avoided) | at most 45% |

Passing these thresholds does **not** change a parameter or authorize an
order. It only creates evidence for a separate operator decision. Until then,
the output must remain **INSUFFICIENT / NOT CLEARED**.

The +10% P&L rule requires a positive baseline and a positive candidate; a
smaller loss is not treated as a passing percentage improvement.