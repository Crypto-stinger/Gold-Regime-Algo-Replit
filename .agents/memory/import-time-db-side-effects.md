---
name: Import-time DB side effects break unit tests
description: Why "unit" tests hit PostgreSQL and how the SKIP_DB_INIT guard keeps them connection-free
---

`server/storage.ts` runs a top-level IIFE at import time that opens a DB
connection (`SELECT 1`) and creates tables. Any module that transitively imports
storage triggers this on load — even a pure unit test that never calls storage.

**Why:** the deal-decode unit test imports `ctrader-api` → `system-watchdog` →
`routes` → `storage`, so `npm test` printed `[DB] Connection check failed` /
`Failed to create tables` with no DB present, even though the test itself is
DB-free. An external reviewer flagged this as a portability defect.

**How to apply:** the startup DB IIFE is gated by
`SKIP_DB_INIT === "true" || NODE_ENV === "test"` (then `priceTableReady`
resolves immediately). `npm run test:unit` sets `SKIP_DB_INIT=true`. If you add
new import-time DB/network/OAuth side effects anywhere in the server import
graph, gate them the same way or the "unit" test lane stops being hermetic.
Integration tests instead run a fail-fast preflight
(`server/__tests__/_preflight-db.ts`) that checks `DATABASE_URL` reachability
before the DB-backed suites.
