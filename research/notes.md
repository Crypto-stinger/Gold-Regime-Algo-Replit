# Research Notes: YouTube trading strategies with verifiable records

**Status:** complete
**Depth:** Standard

## Plan

- **Question:** Which strategies currently promoted on YouTube have enough independent evidence to justify a controlled Gold Regime Lab backtest?
- **Scope:** discretionary and systematic strategies for Gold, FX, indices, and liquid futures; YouTube claims, primary records, independent research, and failure modes.
- **Audience:** Chairman/operator deciding what is worth testing, not a retail tutorial audience.
- **Deliverable:** evidence-ranked shortlist, rejected claims, and precise next backtests; no live-enable recommendation from web research alone.

## Focus Areas

| # | Area | Status | Sources |
|---|---|---|---|
| 1 | Trend following / Turtle / managed futures | complete | 7 URLs; 3 fetched pages + snippets |
| 2 | Breakout and opening-range systems | complete | 7 URLs; 5 fetched pages + snippets |
| 3 | Mean reversion / VWAP / market profile | complete | 7 URLs; 3 fetched pages + snippets |
| 4 | YouTube record verification and scam filters | complete | 6 URLs; 3 fetched pages + snippets |
| 5 | Transferability to spot Gold and prop-firm constraints | complete | 6 URLs; 3 fetched pages + snippets |
| 6 | FTMO trader profiles, leaderboard, and analytics | complete | 4 official FTMO pages |

## Coverage Checklist

- [x] Which YouTube strategy claims have independently verifiable records?
- [x] What exact rules are sufficiently specified to reproduce?
- [x] Does evidence survive costs, slippage, out-of-sample testing, and regime changes?
- [x] Is the evidence for the same instrument/data type as our broker-traded market?
- [x] What failure modes would invalidate each candidate?
- [x] Which candidates merit a read-only backtest, and which should be rejected?

## Findings Log

### Trend following / Turtle / managed futures

- **Academic evidence, not a live record:** Moskowitz, Ooi, and Pedersen's *Time series momentum* (Journal of Financial Economics, May 2012) reports significant 1–12 month return persistence in each of 58 liquid equity-index, currency, commodity, and bond futures, with partial reversal at longer horizons. This supports a controlled futures-style trend/momentum backtest, not deployment or an inference about spot XAUUSD.
- **Out-of-sample evidence remains a backtest:** Babu et al.'s *Trends Everywhere* (JOIM, 2020; authors include AQR personnel) tests a sign-of-prior-12-month-excess-return signal on 156 assets, including 82 new assets. It reports gross results through December 2017 and expressly notes transaction costs and higher costs in alternative assets. Its claimed out-of-sample breadth is material but it remains paper research, not live CTA verification.
- **Turtle rules are a lead but the reviewed website is promotional:** TurtleTrader.com states 20-day (S1) and 55-day (S2) breakouts, ATR-like “N” volatility sizing, and a 2%-of-equity initial-risk example. The same page does not publish the complete operational specification needed for a faithful implementation (e.g., exit lookbacks, skipped-breakout rule, pyramiding/units, portfolio heat, data/roll conventions), and its “over $100m” historical-profit assertion has no independent audit on-page.
- **YouTube lead rejected as proof:** A Financial Wisdom video titled *TURTLE TRADERS STRATEGY* (published 2020-07-01 according to the search result) is educational content only. No verified continuous account statement, fund audit, or complete spot-Gold rule set was located.
- **Controlled research only:** A Gold Regime Lab study would need prespecified daily XAUUSD proxy/spot data, no-look-ahead Donchian definitions, spread/slippage/financing, ATR and equity-risk formula, trade timing, long/short policy, exits, pyramiding, and fixed in-/out-of-sample and walk-forward dates. Do not infer a live edge from these sources.

### Other strategy families

- **Opening-range breakout:** Research supports ORB as a hypothesis but the strongest detailed result was US-equity-specific, in-sample, and sensitive to the 5-minute window. No verified live ORB record or Gold-specific cost-aware study was found. It merits only a pre-registered broker-data benchmark.
- **RSI(2), VWAP, and market profile:** The reproducible RSI family found was SPY/equity based, while the VWAP academic material concerned execution tracking rather than directional alpha. No complete, credible Gold/spot record was established. Reject these for current Gold live use.
- **Record verification:** No YouTube creator in the review provided a linked, public, continuous record with complete rules, full history, and sufficient independent verification. Both Myfxbook verification badges help validate account history and trading privileges but do not make a strategy representative or transferable.

### FTMO lead

- **Leo (FTMO profile, March 2025):** A concrete GBPUSD research hypothesis: 15-minute price action around prior-session high/low traps, second/third hours of London and New York, limit entries, stop beyond local extreme, 3R or opposite-daily-extreme target, major-news avoidance, and no active interference. FTMO reports nearly $200,000 in rewards but does not disclose full history, drawdown, risk-per-trade, costs, or an independent audit. Treat it as a test lead only.
- **FTMO disclosures:** The public leaderboard is a dated performance snapshot without drawdown, rules, or complete history. Account MetriX can expose rich analytics when the owner shares an account, but it is not an audit or a strategy repository.
- **Gold-specific FTMO search:** Choon Chiat is the best structural fit because FTMO describes Gold-only, 30m-to-5m consolidation/SR scalping with Bollinger Bands, RSI, divergence, and no more than three trades per day. The published no-fixed-SL/TP approach is a safety blocker; formalize hard exits before any read-only test. Other Gold profiles were shorter, higher-frequency, or less reproducible and are secondary/rejected leads.

## Conflicts & Open Questions

YouTube performance screenshots and cherry-picked backtests must not be treated as proof. A profitable historical strategy record may still be unsuitable for spot Gold, cTrader execution, or FTMO-style drawdown limits. The full decision report is `research/report.md`; the machine-readable source registry is `research/sources.json`.

## Gaps

Independent verification may be impossible for creators who do not publish a continuous account record or fully specified rules. Those candidates are marked unverified rather than filled in with assumptions.