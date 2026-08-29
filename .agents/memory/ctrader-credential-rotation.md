---
name: cTrader credential rotation
description: Operational rule for recovering when a newly supplied cTrader refresh token is rejected.
---

When a cTrader refresh token is renewed through secure configuration, a previously persisted database token may still be selected first. The stored token should remain the normal primary because cTrader may rotate refresh tokens, but the configured token must be tried once if the stored token is explicitly rejected.

**Why:** Prioritizing the database value indefinitely can make a valid newly supplied secret appear broken. Prioritizing the environment value unconditionally is also unsafe because it can be an older token after rotation.

**How to apply:** Use persisted-first, configured-second fallback without logging token values. After OAuth authorization succeeds, persist the returned access/refresh pair and rerun broker checks before any repair or live trading action.

## Account-switch handover

An account switch must obtain its access token through the active token manager, retry exactly once after an explicit `CH_ACCESS_TOKEN_INVALID`, and build the replacement connection privately before it affects the current one.

**Why:** Reading a raw environment access token bypasses the persisted, rotated token and makes switching fail despite a healthy main connection. Stopping the existing runner first turns a rejected replacement token into an avoidable trading outage.

**How to apply:** Connect, resolve, subscribe, validate the account/balance, and start the candidate trader before stopping or disconnecting the current selected session. On every candidate failure, disconnect only the candidate and retain the original runner.