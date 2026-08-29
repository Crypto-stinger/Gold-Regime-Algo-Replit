# Gold gamma study input

This folder intentionally starts with **no observations**. Do not populate it
from screenshots, date-only social posts, a continuous GC chart, or a current
web page retroactively labelled as history.

Each CSV row is one level from a vendor export. `snapshot_id` groups all levels
published together. `observed_at` and `available_at` must be full ISO-8601 UTC
clock timestamps ending in `Z` (for example `2026-08-03T12:15:00Z`);
date-only and local-time values are rejected. `available_at` is when the
export could actually have been seen, and it must never be guessed from the
market date.

Required fields:

| Field | Requirement |
| --- | --- |
| `contract` | Individual dated COMEX Gold future, e.g. `GCZ6`; never a continuous symbol. |
| `expiry`, `strike` | The option expiry and strike from which the level was derived. |
| `level_type` | `call_wall`, `put_wall`, `gamma_flip`, `zero_gamma`, `support`, or `resistance`. |
| `level_price_gc`, `gc_reference_price`, `xau_reference_price` | USD/troy oz, captured at the same observation time. They make the GC→XAUUSD basis explicit. |
| `source`, `source_url` | Vendor/export provenance. |
| `observed_at`, `available_at` | UTC timestamp and timestamp of actual availability. |

All rows in one `snapshot_id` must share its observation time, availability
time, source, source URL, and dated GC contract. A malformed row discards its
whole snapshot, so a later partial surface cannot become active.

The study maps a level using:

```text
XAUUSD level = XAUUSD reference + (GC level − GC reference)
```

It uses the newest complete snapshot only after `available_at`, and drops it
after 36 hours. The only execution hypothesis tested is narrow: avoid a buy
within $3 of an externally labelled call-wall/resistance and avoid a sell
within $3 of an externally labelled put-wall/support. Gamma flips and
zero-gamma levels are measured as context but never used as a filter.

Run the study with:

```bash
SKIP_DB_INIT=true npx tsx server/scripts/validate-gold-gamma.ts
```

An empty or invalid file produces an explicit **INSUFFICIENT / NOT CLEARED**
result. It cannot change V16, locked parameters, the live trader, or demo
experiments.