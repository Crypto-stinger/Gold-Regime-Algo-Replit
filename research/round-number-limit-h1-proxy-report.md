# Gold round-number limit screen — frozen H1 proxy

## Decision

**Do not promote round-number limit entries.** The frozen out-of-sample proxy
screen found that market entries filled on all **275 / 275** retained signals,
whereas only **140 / 275** were eligible to rest as round limits. Of those
eligible orders, **10 / 140 (7.14%)** filled and **130 / 140 (92.86%)** expired
unfilled; the other **135 / 275** were correctly reported as out-of-tolerance
no-signals. This is not evidence
that 4,000, 5,000, or any other round number is support or resistance.

The structured, record-level evidence is in
`research/round-number-limit-h1-proxy-report.json`. It includes both variants,
all no-signal/no-fill/expiry outcomes, execution assumptions, adverse
excursion, and the segment summaries.

## Reproduce

```sh
npm run research:round-number-limit:gold -- \
  --out research/round-number-limit-h1-proxy-report.json
```

The report verifies the SHA-256 of its input source:
`attached_assets/gold_import/XAUUSD60.csv`. Its frozen sample is
2023-01-01 through 2024-09-01 UTC. The proxy retains non-overlapping,
07:00–21:00 UTC H1 signals only when the three-hour close-to-close move is at
least $12; it uses a $20 stop and $30 target before applying the already-frozen
round-limit execution model.

## Scope boundary

This is an H1 OHLC research proxy, not a V16 replay and not M5/tick-level fill
evidence. Its conclusion is limited to **rejecting promotion on the available
proxy evidence**. It neither changes live V16 entries/risk, funds data, places
orders on the primary account, nor allows BTC context to authorize a Gold
trade. The existing independent-evidence task remains the only route to any
future reconsideration.