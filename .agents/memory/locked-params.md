---
name: locked_params storage shape and gotchas
description: Schema, lazy-load behavior, and the entryWindowBars semantics for the locked_params table.
---

# locked_params — shape & gotchas

- **Schema is key/value JSONB**, NOT a flat columns-per-param table. Row of interest has `key='current'`, with all params inside the `value` jsonb. Query like `value->>'riskPerTradePct'`, never `params->>...` (there is no `params` column).
- **`getLockedParams()` is lazy + in-memory cached.** It only runs (and thus applies any pending `_vNApplied` tune) the first time something needs params. In the dev workspace the live trader never starts (cTrader ACCESS_DENIED — no OAuth tokens in dev DB), so the version block may never fire from a normal request. All `/api/*` routes sit behind a global auth guard, so `curl` gets `Unauthorized` and can't trigger it. To force the real apply path in dev: `npx tsx -e "import('./server/locked-params.ts').then(async m=>{console.log(await m.getLockedParams())})"`.
- **`entryWindowBars <= 0` means NO entry-window restriction** (most permissive). `isWithinEntryWindow()` in `live-trader.ts` returns `true` when it's <=0. A value of `0` in production logs (`Entry Window: 0 bars`) is intentional/permissive, not a reverted or broken tune.
