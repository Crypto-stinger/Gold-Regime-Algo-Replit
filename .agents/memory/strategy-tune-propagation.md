---
name: Strategy tune propagation to the live bot
description: How strategy parameter changes reach the production trading bot (separate DB), and why they are coded as versioned flag blocks rather than SQL.
---

# Pushing a strategy change to the live (production) bot

**Dev and production run SEPARATE Neon databases.** The live trading bot runs in the *production* deployment. Editing the dev DB (SQL, the Settings UI, or the `/api/locked-params` PUT) does **not** touch production.

The ONLY supported way to change the production strategy is the **versioned-tune mechanism** in `server/locked-params.ts`:

- Add a new `_vNApplied`-guarded block in `getLockedParams()` that merges the new param values when the flag is absent, sets the flag, logs via `logStrategyChange`/`param_changelog`, and persists.
- It auto-applies **once** (idempotent on the flag), is logged, and is **reversible** by adding a later `_v(N+1)` block (or via Settings).
- It takes effect on production when `getLockedParams()` next runs there — i.e. after **deploy + restart**, when the live trader initializes (production has valid cTrader OAuth tokens, so it connects and the trader boots).

**Why not SQL:** a SQL update only hits whichever DB you're connected to (dev), and bypasses the changelog/HARD-LIMIT enforcement and the reversible-version trail. Always ship strategy changes as a code-level version block, then `suggest_deploy`.

**How to apply:** when changing the live strategy, write a new `_vN` block, verify it in dev by running `npx tsx -e "import('./server/locked-params.ts').then(m=>m.getLockedParams())"` (this exercises the real apply path against the dev DB), then deploy. HARD LIMITS (leverage=10, maxDrawdownPct=25, startingBalance>=3000) are force-clamped in `getLockedParams`/`updateLockedParams` and cannot be overridden by any tune.
