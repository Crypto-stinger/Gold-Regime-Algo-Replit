---
name: cTrader demo gateway routing
description: How to distinguish transient demo-gateway routing failures from OAuth and account-authentication failures.
---

`CANT_ROUTE_REQUEST` can occur at the initial application-authentication step on `demo.ctraderapi.com` even after OAuth succeeds and fresh access/refresh tokens are saved. It may clear without changing credentials.

**Why:** cTrader demo and live gateways are separate; a valid token does not prove that the demo gateway is currently routing this application. Testing the exact application-auth step against both gateways distinguished a transient demo-route failure from an OAuth failure.

**How to apply:** Check the phase in the logs. If demo WebSocket opens but application auth returns `CANT_ROUTE_REQUEST`, do not immediately re-authorize or blame account IDs. Retry after a short interval and verify the gateway directly; never switch to the live gateway merely as a workaround without confirming the account environment.