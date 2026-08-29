# Integrations & Authentication

> External dependencies and auth setup. See [`replit.md`](../replit.md) for the high-level overview.

## External Dependencies
- **Twelve Data** — XAUUSD prices + Asian indices.
- **Finnhub** (optional) — earnings for economic calendar.
- **FRED** — GVZ (series GVZCLS). Needs `FRED_API_KEY`. CSV fallback.
- **CFTC SODA API** — COT for Gold COMEX (no key needed). Endpoint: `https://publicreporting.cftc.gov/resource/6dca-aqww.json`.
- **OpenAI API** — `gpt-4o` (via Replit AI proxy).
- **cTrader Open API** — WebSocket binary Protobuf, demo `wss://demo.ctraderapi.com:5035`.
- **PostgreSQL** — primary store (Neon).

## Authentication
- **Replit Auth** (OpenID Connect). All `/api/*` require auth except `/api/{login,logout,callback,auth/user}`. 401 if unauthenticated.
- Files: `server/replit_integrations/auth/`, `shared/models/auth.ts`, `client/src/hooks/use-auth.ts`, `client/src/pages/auth-page.tsx`.
- Auth strategy is **registered dynamically per `req.hostname`** — so `REPLIT_DOMAINS` env var on the deployment MUST include every hostname users will hit (custom domain + default `.replit.app`). Missing hostnames produce `invalid_interaction` errors from Replit's OIDC.
