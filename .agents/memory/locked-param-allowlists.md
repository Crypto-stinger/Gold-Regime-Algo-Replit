---
name: Locked-param allow-lists (silent param drops)
description: Why an AI/UI attempt to change a locked trading param can be silently rejected as "unknown key".
---

# Locked-param allow-lists

Any code path that writes locked params filters the incoming keys through an
`allowedKeys` Set and DROPS anything not listed. There are THREE such allow-lists
that must stay in sync when a new tunable param is added:

- ai-advisor.ts `apply_locked_params` tool handler (the AI chat path — pushes
  dropped keys into `rejectedKeys`, so the AI sees "Rejected unknown keys: X").
- routes.ts `PUT /api/locked-params` (the UI/general path).
- routes.ts `PUT /api/internal/apply-params` (internal apply path).

**Why:** a param can exist in the Zod schema AND in DEFAULT_LOCKED_PARAMS AND be
fully consumed by the live trader / backtest, yet still be un-settable because it
was never added to these allow-lists. Symptom: the AI reports "my param update
attempt was blocked" or a UI toggle silently does nothing.

**How to apply:** when adding a new tunable locked param, add its key to ALL THREE
allow-lists (leverage/maxDrawdownPct are force-pinned separately — do not add those
to a mutable path). This is how the Volume Profile filter keys
(volumeProfileEnabled/Period/Bins/ValueAreaPct, vpPocProximityPct) were unblocked.
