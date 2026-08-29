# FTMO Gold Demo Experiment

## What & Why

Run several FTMO-inspired Gold strategies with real-time market data and real demo orders on separate cTrader demo accounts. The experiment is intended to produce our own execution evidence—fills, spread, slippage, holding time, drawdown, rule adherence, and behaviour across market conditions—without interrupting or contaminating the existing Gold/V16 account.

The four initial experiment profiles are:

1. **Choon Chiat consolidation scalp** — Gold-only, 30-minute context and 5-minute execution, support/resistance consolidation bounce, Bollinger Band and RSI confirmation, optional divergence, and a maximum of three entries per day.
2. **One-market Gold swing** — Gold-only, European-afternoon/US-session window, directional setup with dynamic protective stop management, and a low-turnover target.
3. **Surgical Gold scalp** — Gold-only, 09:00–14:00 platform-time focus, level-rejection entry, short holding period, and strict low-risk exits.
4. **Machine-like Gold scalp** — Gold-only, 16:00–20:00 CET focus, liquidity/volume-aware short-term execution, and a fixed-size proxy subject to broker-volume validation.

The FTMO articles do not provide complete rules for all four profiles. Therefore, each runner is a versioned **operational proxy**. The system must show the assumptions used and must never imply that a proxy is an exact reconstruction of the featured trader.

## Done looks like

- The existing V16 account remains connected and trading independently.
- Each FTMO Gold profile can be assigned to a separate, explicitly allowlisted cTrader demo account.
- A runner cannot start against the V16 account, a real account, an unallowlisted account, or an account whose broker metadata is incomplete.
- Each runner has independent strategy identity, parameters, open-position ownership, P&L, daily counters, stop state, and evaluation history.
- All four profiles can place demo orders only with a mandatory protective stop and a predeclared exit policy.
- No runner can reconcile, amend, close, or attribute another runner’s positions.
- The monitoring view shows live status, account, profile/version, signals, orders, fills, costs, open risk, P&L, drawdown, trade frequency, and rule violations.
- The evaluation view compares the profiles using the same time window and records net results, win/loss, expectancy, MAE/MFE, session performance, slippage, and broker failures.
- A runner automatically pauses on its own safety threshold, broker uncertainty, account mismatch, stale prices, malformed volume, or missing protective orders.
- The experiment can be stopped or reset without touching V16 trades, V16 parameters, or the primary live-trading history.
- No strategy parameters or risk limits are changed automatically because of short-term performance. A new proxy version is created for any intentional change.

## Out of scope

- Changing the existing V16 strategy, its locked parameters, or its account.
- Running any experiment on a live/real-money account.
- Claiming that an FTMO profile has been exactly reproduced when its rules are incomplete.
- Treating a positive demo result as authorization for live execution.
- Automatically increasing risk, removing stops, removing targets, or loosening account-level limits.
- Creating cTrader demo accounts or changing broker credentials inside the application.
- Building a general multi-broker execution framework.

## Architecture

### Experiment registry

Create a persistent registry of named experiment profiles. Each record contains:

- stable strategy ID and human-readable profile name;
- immutable profile version and assumption summary;
- assigned cTrader demo account ID;
- broker environment and demo-only status;
- validated symbol metadata snapshot;
- risk, volume, session, news, entry, exit, and maximum-trade settings;
- lifecycle state: stopped, starting, running, paused, faulted, or completed.

Profile versions are append-only for evaluation. Editing a running profile is forbidden; a changed rule set creates a new version.

### Isolated runner manager

Add a manager that owns one cTrader API connection and one strategy runtime per experiment account. It must not reuse the singleton `activeCTraderAPI` or `activeLiveTrader` used by V16. The manager starts and stops runners independently and exposes an aggregate status without merging their position state.

Each runner has:

- its own account-authenticated API;
- its own symbol metadata and quote subscription;
- its own candle aggregation and signal state;
- its own order confirmation and broker reconciliation;
- its own database identity on every decision, order, fill, and close;
- an explicit ownership tag carried through local state and broker order metadata where supported.

If the broker does not provide a reliable ownership tag, a runner must use an account-per-profile boundary and refuse to manage any position it cannot prove belongs to itself.

### Account safety

Only account IDs explicitly assigned to the experiment registry may be used. The primary V16 account is excluded by default and cannot be assigned through the experiment UI or API. The runner must validate the broker-reported account identity and demo environment after authentication and before subscribing or trading.

The demo-only guard must fail closed when the environment flag, account classification, account assignment, or broker response is missing or contradictory. No fallback may route an experiment to the primary account.

### Strategy contracts

All profiles implement the same execution contract:

- receive validated M5 and M30 Gold candles plus current bid/ask;
- emit either no signal or a complete signal with side, entry, stop, target/exit policy, volume, reason, profile version, and timestamp;
- reject signals without a finite positive price, valid broker volume, protective stop, or declared exit;
- obey the profile session and maximum-three-entry rule where applicable;
- pass through the existing news guard and stale-price guard;
- use the account-level risk budget before order placement.

The Choon proxy is the first-class reference implementation. The other three are explicitly labelled proxies whose missing entry details are supplied by fixed, versioned assumptions rather than inferred at runtime. A proxy cannot use discretionary text such as “strong rejection” without a deterministic candle/level rule stored with the version.

### Risk and protective exits

Demo status does not justify unsafe execution. Each runner starts with conservative caps:

- at most one open Gold position per experiment account;
- at most three new entries per account per UTC day;
- risk capped at 0.25% of the experiment account's validated starting equity per position;
- runner-level daily loss stop at 1% and total experiment drawdown stop at 2% of starting equity;
- a global emergency stop for all experiment runners, independent of V16;
- no new order when the broker quote, volume grid, account balance, or order response is uncertain;
- every order must be confirmed with its protective stop before the runner is considered active;
- failure to confirm a protective stop pauses the runner and raises an operator alert.

The exact risk values are stored in the profile version and cannot be altered while running. Stop movement may only tighten risk and must be attributable to the same runner.

### Persistence and monitoring

Existing global `live_trades` and `trade_decisions` rows must not be used as the only ownership boundary. Experiment records and trades need a strategy/account scope so dashboard totals cannot merge demo experiments with V16.

Persist:

- signal and decision reason;
- intended entry, stop, target, and volume;
- broker request/response and timestamps;
- confirmed position ID and account ID;
- fill price, bid/ask at decision, spread, slippage, and fees when available;
- partials, stop amendments, close details, and broker deal IDs;
- current and realized P&L;
- MAE/MFE, holding time, session, news state, and rule-adherence flags;
- pause/fault reason and operator action.

The operator view must make the account/profile mapping visible and show a clear banner that all results are demo results.

### Evaluation and action policy

The monitor evaluates each runner on a rolling basis and at fixed daily boundaries. It reports evidence; it does not rewrite a strategy from a short sample.

Automatic action is limited to:

- pause the affected runner;
- prevent new orders;
- close or flatten only when its declared safety policy requires it;
- mark the run faulted when broker ownership or data integrity is uncertain;
- preserve all evidence and create an operator-visible review item.

Parameter changes, profile reinterpretations, and account reassignment require a stopped runner and a new profile version. The V16 runner is never changed by experiment evaluation.

## Data flow

1. Operator assigns a profile version to a separate demo account.
2. The manager authenticates and validates the account, environment, XAUUSD metadata, price precision, and volume grid.
3. The runner subscribes to its account’s Gold quotes and builds the required M5/M30 candle state.
4. The strategy evaluates only closed candles and current validated bid/ask.
5. News, stale-price, account-risk, daily-count, and ownership gates run before any order request.
6. The runner submits a demo order with a protective stop and records the request.
7. Broker confirmation is reconciled to the same account and owned position ID.
8. Management events and broker deals update only the runner’s scoped records.
9. Monitoring aggregates evidence by profile version and account.
10. A safety event pauses only the affected runner and leaves V16 untouched.

## Error handling

- Authentication, account mismatch, demo-status uncertainty, symbol-resolution failure, stale quotes, invalid prices, invalid volume, rate limits, broker rejection, and missing protective stops fail closed.
- A disconnected runner must not submit orders from cached signals.
- A runner must reconcile its own open positions after reconnect before it can manage or place another order.
- Unknown or unowned broker positions are never closed by an experiment runner.
- Database writes for decisions and fills are idempotent by account, profile version, broker request/order ID, and position ID.
- A monitoring failure must not make the strategy trade blind; it pauses the runner if required telemetry cannot be persisted.

## Testing

- Unit-test each profile contract with deterministic candle and quote fixtures.
- Test Choon entry/exit rules, hard-stop enforcement, maximum-three-entry limit, and session/news gates.
- Test account allowlisting, demo-only rejection, primary-account rejection, and account/profile mismatch.
- Test simultaneous runners with independent cTrader stubs and prove no cross-position management or P&L attribution.
- Test broker reconnect, duplicate events, partial fills, stop-confirmation failure, malformed quotes, and invalid volume.
- Test database scoping, idempotent fills, drawdown pauses, daily resets, and dashboard aggregation.
- Run existing safety, broker, partial-P&L, loss-streak, multi-symbol, and price-safety suites without changing their expectations.
- Perform a controlled manual demo-order smoke test on one separate account before enabling more than one runner.

## Implementation steps

1. Add the experiment registry and scoped persistence model, including profile versions, account assignments, decisions, orders, fills, and evaluation snapshots.
2. Add explicit demo-account discovery, allowlisting, validation, and separate cTrader connection lifecycle.
3. Extract a reusable strategy execution contract and implement the Choon reference proxy plus the three versioned FTMO profile proxies.
4. Add isolated order placement, confirmation, protective-stop enforcement, reconciliation, and runner-level risk brakes.
5. Add monitoring, evaluation, pause/fault actions, and operator-visible account/profile mapping.
6. Add unit, integration, and failure-mode tests, then run a one-account demo smoke test before scaling to the remaining profiles.

## Relevant files

- `server/ctrader-api.ts`
- `server/routes.ts`
- `server/live-trader.ts`
- `server/storage.ts`
- `shared/schema.ts`
- `server/price-safety.ts`
- `server/param-safety.ts`
- `server/news-guard.ts`
- `server/__tests__/runner-manage-positions.test.ts`
- `server/__tests__/multi-symbol.test.ts`
- `server/__tests__/price-safety.test.ts`
- `server/__tests__/loss-streak.test.ts`
- `research/sources/ftmo-choon-chiat.md`
- `research/sources/ftmo-gold-one-market.md`
- `research/sources/ftmo-gold-surgical-scalper.md`
- `research/sources/ftmo-gold-machine-scalper.md`