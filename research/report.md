# YouTube Trading Strategy Review

**Reviewed:** 23 August 2026  
**Decision standard:** YouTube is a lead source, not proof. No strategy is eligible for live use from a video, screenshot, leaderboard rank, or single backtest.

## Executive decision

I did not find a YouTube creator whose strategy passed all of these tests:

1. a continuous, public, independently verified real-account record;
2. complete and unambiguous entry, exit, sizing, and risk rules;
3. net results including spread, commission, financing, slippage, and gaps;
4. evidence covering losing periods and multiple market regimes;
5. transferability to the exact cTrader spot/CFD instrument we trade.

That is a positive finding, not a failure of the search. It means we avoid buying into an unverified result.

## FTMO Gold-specific candidates

The FTMO search found several Gold trader profiles. They are useful leads, but all are selected success stories rather than complete independent audits.

FTMO is materially more credible than a video-only claim: it is the platform hosting the trading accounts and can report account-level balances, equity, trades, and objective-limit outcomes. Its profiles should therefore receive higher provenance priority than screenshots or creator self-reports. The remaining limitation is evidence scope, not necessarily fabrication: FTMO's public stories are promotional selections and generally omit the full account population, uninterrupted history, exact rules, costs, and independent audit.

### Best fit to formalize: Choon Chiat's Gold consolidation scalping

FTMO describes Choon Chiat as a Gold-only scalper who:

- uses 30-minute top-down context and 5-minute execution;
- focuses on consolidation between support and resistance;
- looks for a bounce from support/resistance;
- confirms with Bollinger Bands, RSI, and sometimes price divergence;
- reports a 1:1 risk/reward approach;
- usually takes no more than three trades per day;
- reports roughly a 70% win rate and repeated approximately $10,000 profits on a $100,000 FTMO account.

This is the best **structural fit** for our preference for a small number of selective Gold trades. It is not yet a safe strategy specification: FTMO says he does not set fixed stop-loss or take-profit values, and the article gives no complete trade log, drawdown, risk-per-trade, or independent audit [19].

**Decision:** **formalize and backtest only after adding mandatory hard stops, exits, and account-level risk rules. Never emulate the no-SL/no-TP behaviour.**

### Secondary candidate: one-market Gold swing approach

Another FTMO profile reports an XAUUSD-only swing trader who made $30,007.32, or 15%, on a $200,000 account over 10 trading days and 54 trades. The article describes European-afternoon/US-session focus, dynamic stop adjustment, average winners of $1,288.88 versus average losers of $596.46, and a worst day of about -2.5%. It does not disclose the entry rules, full history, or independent audit [20].

**Decision:** **use only as a risk/exit benchmark**, not as a complete strategy to copy. The short 10-day sample and 54-trade frequency also do not match our preferred 2–3 high-quality trades per day.

### Reject as primary emulation candidates

- **“Surgical Scalping on Gold With a 91.67% Win Rate”:** only February 2–3 are discussed; the article omits timeframe, SL, TP, sizing, trade count, and exact setup. It also reports a $9,541.09 drawdown on a $200,000 account. This is a headline and risk anecdote, not a reproducible system [21].
- **“The Machine-Like Scalper”:** 249 Gold trades in 12 trading days, seconds-to-hours holding times, fixed approximately 0.51 lots, and manual intervention despite “mechanical” wording. Costs, full rules, and independent audit are absent. It conflicts with our low-frequency preference [22].

### Gold-profile ranking

| Rank | FTMO Gold lead | Reproducibility | Fit to our preference | Current decision |
|---|---|---:|---:|---|
| 1 | Choon Chiat consolidation scalp | Medium, but unsafe exits | High | Formalize and read-only backtest |
| 2 | One-market Gold swing approach | Low | Medium | Exit/risk benchmark only |
| 3 | Surgical Gold scalp | Very low | Low | Reject |
| 4 | Machine-like Gold scalp | Low | Very low | Reject |

These rankings are **research priority**, not performance rankings. FTMO profiles are subject to selection bias: they feature successful accounts and do not show the population of failed or unfeatured attempts.

## Best lead from FTMO: Leo's GBPUSD session-trap method

FTMO's March 2025 profile of trader Leo is the clearest rule-based lead found. FTMO reports nearly $200,000 in rewards and describes:

- GBPUSD only;
- 15-minute chart;
- the second and third hours of the London and New York sessions;
- price-action “traps” around the previous session high or low and stop-loss hunting;
- limit entries;
- stop beyond a local low/high;
- take-profit at 3:1 R or the opposite daily extreme;
- avoidance of FOMC, NFP, and inflation releases;
- normally intraday holding, with occasional overnight holds when a trade is progressing;
- no active interference after entry.

**Original verdict:** **worth a controlled GBPUSD hypothesis test; not proven and not live-ready.**

Why it is not proven: the FTMO page does not disclose the trader's drawdown, full trade history, risk-per-trade, account equity curve, audit, all failed attempts, or net execution costs. The “nearly $200,000” figure is FTMO's promotional profile, not an independently audited strategy record [1].

The exact formalisation must be fixed before testing. In particular, “trap,” “local extreme,” “second/third hour,” and “opposite daily extreme” cannot be left to discretionary interpretation. GBPUSD is already scan-only in our project, so this lead must remain behind the existing broker-symbol, cost, and out-of-sample validation gates.

**Test update (23 August 2026): INSUFFICIENT EVIDENCE — no live
authorization.** The frozen, read-only 15-minute session-trap baseline is
documented in `research/ftmo-gbpusd-session-trap.md`.
It used DST-aware London/New York second/third hours, an eight-hour prior
session range, next-bar limit fills, local-extreme stops, the nearer of 3R and
the prior daily opposite extreme, 0.5% risk with 5%/10% account rails, and
2.35-pip round-trip base costs. Development, validation, and untouched
holdout all lost after costs (PF 0.45, 0.12, and 0.47 respectively). Validation
also lost at zero cost (PF 0.25); the small zero-cost holdout gain did not
survive costs. The engine has a major-news exclusion, but the workspace has no
verified historical calendar archive for the tested period. The result is
therefore an unfiltered baseline, not a rejection of the complete
news-filtered hypothesis. **GBPUSD remains scan-only/read-only; the absence of
positive, cost-aware evidence does not authorize a live switch.**

## Strongest research family: time-series momentum / trend following

Peer-reviewed research finds return persistence across liquid futures in equity indices, currencies, commodities, and bonds. A broader study reports the same general effect across 156 assets. These are substantially better evidence than YouTube screenshots because the instruments, sample windows, and test methodology are disclosed [5–6].

However:

- the evidence is mainly futures/forwards, not broker OTC XAUUSD;
- the results are not a verified YouTube trader record;
- some results are gross of costs;
- Turtle websites omit several choices needed for faithful reproduction;
- our own simple Gold MA/ATR trend-continuation candidate passed an earlier window but failed later out-of-sample, so “trend following works” is not permission to enable another Gold trend filter.

**Verdict:** **research-worthy as a slower, fully specified multi-market hypothesis; not a copy-trade recommendation.** For Gold, it needs a fresh broker-data walk-forward test with no reuse of the failed parameter set.

## Opening-range breakout

ORB has genuine academic and recent rule-based research support. A 2026 paper reports a detailed US-equity test with a 5-minute opening range, relative-volume and selection filters. But the strongest reported result is in-sample, highly filter-dependent, and the paper itself shows much weaker results for 15-, 30-, and 60-minute variants. A peer-reviewed ORB paper supports the general idea but does not expose enough detail in the accessible record to reproduce it [7–9].

YouTube searches returned titles claiming “365 days of backtests” and very high monthly income. Neither supplied a continuous broker record, full rules, realistic fills, or a representative out-of-sample period [10–11].

**Verdict:** **possible research candidate for US30/USTEC or another validated broker symbol; reject as evidence for Gold until independently tested.**

## RSI(2), VWAP, and market profile

RSI(2)/short-term mean reversion has a concrete equity-ETF rule family. Connors Research reports high SPY win rates for related RSI variants, and a YouTube video repeats an RSI(2) SPY rule. But this is publisher backtesting, not audited live performance; the underlying effect is tied to equity-ETF session and portfolio behaviour.

The strongest cost research found supports short-term reversal in equities when turnover and implementation are controlled. The VWAP paper located concerns execution tracking, not proof that VWAP predicts direction. No credible, complete, independently verified Gold market-profile rule set was found [12–15].

**Verdict:** **reject for current Gold live use; only test on the original equity-style data context if there is a separate reason to do so.**

## What FTMO actually provides

FTMO's material is useful, but narrower than “published proven strategies”:

- The leaderboard shows names, account size, profit/gain, equity, and a date snapshot, but not drawdown, complete history, rules, or audit [2].
- Account MetriX can expose equity/drawdown periods, MFE/MAE, SL/TP efficiency, time-of-day, sizing, and instrument statistics for an account. That is valuable evidence if the complete export is available, but the tool itself is not an independent audit [3].
- FTMO says it monitors for gambling, all-in behaviour, coordinated manipulation, and strategies that depend on unrealistic market conditions. It recommends risk discipline but does not publish a universal risk-per-trade rule [4].
- The FTMO Leo profile is therefore a useful rule lead, not a verified strategy record.
- The Gold-specific profiles above are also leads, not verified strategy records. Choon Chiat is the best one to formalize because its frequency and market focus fit the project, but its published no-fixed-SL/TP behaviour must not be copied.

## Verification filter for future YouTube candidates

I will discard a candidate unless the presenter can provide:

- a direct public account/system link;
- both Myfxbook **Track Record Verified** and **Trading Privileges Verified** where applicable;
- broker/server identity and account type;
- uninterrupted history through losses, not only a recent winning window;
- complete trade-level history and balance/equity curve;
- exact rules frozen before replication;
- net costs and clear real-versus-demo disclosure;
- evidence that the account shown is the same strategy and person featured in the video.

Even both Myfxbook badges verify account-history matching and trading ability; they do not prove that the strategy will work on our broker or that the account is representative [16]. CFA and NFA performance-presentation guidance reinforces the need for complete, fair, cost-aware, non-misleading records [17–18].

## Recommended next tests

### Test A — FTMO Leo GBPUSD hypothesis

Use only read-only broker data. Freeze:

- 15-minute bars;
- London/New York session windows in UTC with DST handling;
- previous-session high/low trap definition;
- local-extreme stop placement;
- 3R or opposite-daily-extreme exit;
- news exclusion;
- no discretionary post-entry management;
- risk and one-account heat limits consistent with the project.

Require a warm-up period, development/validation/holdout splits, broker bid/ask costs, slippage, and adverse excursion. Do not switch live execution merely because this test is positive.

### Test A2 — FTMO Choon Chiat Gold hypothesis

Formalize the 30-minute-to-5-minute consolidation bounce using support/resistance, Bollinger Bands, RSI, and divergence. Before testing, define the level algorithm, confirmation candle, session/time-zone, maximum three entries per day, fixed hard stop, fixed exit, and account-level risk. The original no-SL/no-TP behaviour is explicitly excluded. Use broker bid/ask costs, slippage, adverse excursion, news/session splits, and an untouched holdout.

### Test B — slow trend-following benchmark

Implement a deliberately simple, pre-registered Donchian/time-series-momentum benchmark across the approved markets, with portfolio heat and correlation limits. Test Gold separately from FX/indices and compare against buy/hold and the existing V16 system. This is a benchmark, not a proposed replacement.

### Test C — session ORB benchmark

Test only on a market whose broker symbol, tick/volume grid, session hours, and cost model are already validated. Pre-register one opening window and one volatility filter; do not search many windows and select the winner. Reserve a final holdout that is never used for tuning.

## Bottom line

**Use FTMO Choon Chiat as the first Gold-specific formalization lead, not as proof. Use FTMO Leo for GBPUSD research only. Use trend following as the strongest academically supported family, not as a Gold deployment decision. Treat ORB as a secondary benchmark. Reject generic RSI/VWAP/“high win rate” YouTube claims for Gold.**

Nothing from this review should alter the current live strategy or risk limits. The next step is controlled backtesting against our own broker data and execution costs, with hard exits added before testing the Choon Chiat lead.

## Sources

1. [FTMO Leo profile](https://ftmo.com/en/blog/top-ftmo-trader-leo-trading-is-the-hardest-way-to-make-easy-money/) — FTMO profile, 2025 — Tier 3 — `research/sources/ftmo-leo-profile.md`
2. [FTMO Leaderboard](https://ftmo.com/en/leaderboard/) — FTMO, accessed 2026 — Tier 1 — `research/sources/ftmo-leaderboard.md`
3. [FTMO Account MetriX](https://ftmo.com/en/blog/account-metrix-a-tool-for-analyzing-and-improving-your-trading/) — FTMO, 2025 — Tier 1 — `research/sources/ftmo-account-metrix.md`
4. [FTMO trading behaviour](https://ftmo.com/en/blog/why-ftmo-monitors-certain-patterns-in-trading-behaviour/) — FTMO, accessed 2026 — Tier 1 — `research/sources/ftmo-trading-behaviour.md`
5. [Time Series Momentum](https://www.sciencedirect.com/science/article/pii/S0304405X11002613) — 2012 — Tier 1 — `research/sources/research-trend-following-01-timeseries-momentum.md`
6. [Trends Everywhere](https://www.aqr.com/-/media/AQR/Documents/Insights/Journal-Article/AQR-Trends-Everywhere_JOIM.pdf?sc_lang=en) — 2020 — Tier 2 — `research/sources/research-trend-following-03-trends-everywhere.md`
7. [ORB profitability study](https://ideas.repec.org/a/eee/finlet/v10y2013i1p27-33.html) — 2013 — Tier 1 — `research/sources/research-breakouts-01-repec.md`
8. [US equity ORB study](https://concretumgroup.com/wp-content/uploads/2026/02/A-Profitable-Day-Trading-Strategy-For-The-U.S.-Equity-Market.pdf) — retrieved 2026 — Tier 2 — `research/sources/research-breakouts-02-concretum.pdf.md`
9. [Data-snooping technical rules](https://onlinelibrary.wiley.com/doi/10.1111/0022-1082.00163) — 1999 — Tier 1 — `research/sources/research-breakouts-05-wiley.md`
10. [ORB backtest YouTube lead](https://www.youtube.com/watch?v=NTUi-l1enF0) — date unavailable — Tier 3 — `research/sources/research-breakouts-snippets.md`
11. [Break/retest ORB YouTube lead](https://www.youtube.com/watch?v=hAn0h5Tx_dA) — date unavailable — Tier 3 — `research/sources/research-breakouts-snippets.md`
12. [Connors RSI mean-reversion test](https://connorsresearch.com/connors-research-traders-journal-volume-1-does-mean-reversion-still-work/) — data through 2017 — Tier 3 — `research/sources/research-mean-reversion-01-connors.md`
13. [Short-term reversal trading costs](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=1605049) — 2011 — Tier 1 — `research/sources/research-mean-reversion-02-trading-costs.md`
14. [VWAP tracking research](https://www.tandfonline.com/doi/abs/10.1080/24725854.2019.1688896) — 2020 — Tier 1 — `research/sources/research-mean-reversion-03-vwap.md`
15. [RSI(2) YouTube lead](https://www.youtube.com/watch?v=VcHBNTit9i4) — 2026 — Tier 3 — `research/sources/research-mean-reversion-snippets.md`
16. [Myfxbook verification](https://www.myfxbook.com/help/knowledge-base/verification/) — accessed 2026 — Tier 1 — `research/sources/research-youtube-verification-01-page.md`
17. [CFA performance presentation](https://www.cfainstitute.org/standards/professionals/code-ethics-standards/standards-of-practice-iii-d) — updated 2024 — Tier 1 — `research/sources/research-youtube-verification-02-page.md`
18. [NFA promotional-material guidance](https://www.nfa.futures.org/members/member-resources/files/promo-material-guide.pdf) — revised 2025 — Tier 1 — `research/sources/research-youtube-verification-03-page.md`
19. [FTMO Choon Chiat Gold scalping profile](https://ftmo.com/en/blog/top-ftmo-trader-choon-chiat-scalping-strategy-with-very-high-win-rate/) — accessed 2026 — Tier 3 — `research/sources/ftmo-choon-chiat.md`
20. [FTMO one-market Gold swing profile](https://ftmo.com/en/blog/mastering-one-market-win-rate-61-on-gold-delivered-a-30007-profit/) — 2025 — Tier 3 — `research/sources/ftmo-gold-one-market.md`
21. [FTMO surgical Gold scalping profile](https://ftmo.com/en/blog/surgical-scalping-on-gold-with-a-91-67-win-rate/) — 2026 — Tier 3 — `research/sources/ftmo-gold-surgical-scalper.md`
22. [FTMO machine-like Gold scalper profile](https://ftmo.com/en/blog/the-machine-like-scalper-a-24-5-return-in-12-days-on-gold/) — 2025 — Tier 3 — `research/sources/ftmo-gold-machine-scalper.md`
