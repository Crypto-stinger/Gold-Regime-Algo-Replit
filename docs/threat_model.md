# Threat Model — Gold Regime Lab

## Project Overview

XAUUSD backtest + live trading platform. Single-user (owner-operator). Live execution via cTrader API (DEMO account). AI-driven analysis, distillation, and daily review. Hosted on Replit.

## Assets

- **cTrader account & funds** — demo balance (real money intent once live). Compromise = unauthorized trades or balance drain.
- **Trading strategy & parameters** — locked params, learned edge, backtest results. Leak = loss of IP / edge.
- **User sessions** — Replit Auth tokens, Express sessions. Compromise = dashboard access, param tampering.
- **Database** — PostgreSQL (Neon): live trades, trade decisions, P&L, market data, AI learnings. Integrity = compliance + audit trail.
- **External API keys** — OpenAI, FRED, cTrader OAuth. Leak = cost drain or unauthorized access.
- **cTrader OAuth refresh token** — long-lived. Leak = indefinite broker access until revoked.

## Trust Boundaries

- **Browser → API** — Replit Auth enforced server-side; frontend is untrusted.
- **API → PostgreSQL** — Drizzle ORM + pg parameterized queries; no raw SQL from user input.
- **API → cTrader** — TLS WebSocket to Spotware. Credentials via env secrets. Broker is trusted.
- **API → OpenAI** — TLS outbound. System prompt + 3-layer injection defense on user/analyst text.
- **API → TradingView / FRED** — HTTPS outbound. Scraped data is untrusted and sanitized before AI ingestion.
- **Public ↔ Authenticated** — all dashboard routes except auth flow require valid session.

## Scan Anchors

- Production entry: `server/index.ts` → Express on port 5000 (Replit internal reverse proxy)
- Highest-risk code: `server/ctrader-api.ts` (order placement, SL/TP amend, position close), `server/ai-advisor.ts` (LLM prompt assembly), `server/system-watchdog.ts` (health decisions, auto-reconnect), `server/live-trader.ts` (signal evaluation → market order)
- Public surfaces: `/api/auth/*` (Replit Auth), `/api/ctrader/connect` (requires session), `/api/locked-params` (requires session)
- Dev-only: `vite dev server` (never exposed in production build)

## Threat Categories

### Tampering

**Risk**: An attacker with a valid session could modify locked params or strategy settings to increase risk.

**Guarantees**:
- All parameter changes are logged to `param_changelog` and `locked_params_proposals`.
- Locked params enforce HARD LIMITS (leverage ≤ 10x, maxDD ≤ 25%, balance ≥ $3000) via Zod schema + server-side clamping + AI tool def constraints.
- No API route accepts unvalidated client-supplied SQL identifiers; Drizzle ORM uses only hardcoded table/column names.

### Information Disclosure

**Risk**: PII, secrets, or trading data leaking via logs, error messages, or overly broad API responses.

**Guarantees**:
- API keys (OpenAI, cTrader) are stored as Replit secrets, never in source or env exports.
- Stack traces and database error details are not returned to the client.
- cTrader tokens are masked in any log output.
- Dashboard API responses are scoped to the authenticated user; no user-enumerable IDOR paths exist (single-user app).

### Elevation of Privilege

**Risk**: LLM prompt injection causing the AI to alter trading behavior or leak secrets.

**Guarantees**:
- 3-layer defense on all external text (analyst ideas, news, chat uploads): (1) regex poison filter, (2) semantic intent classifier, (3) structural policy enforcer. Rejected poison is logged, not stored.
- AI chat tools that affect live trades (amend SL/TP, partial/full close) are explicitly gated; no blanket "execute trade" tool exists.
- The AI cannot override HARD LIMITS; `apply_locked_params` uses allow-lists that silently drop unlisted keys.

### Denial of Service

**Risk**: Disruption of trading signals or data feeds, preventing the bot from operating.

**Guarantees**:
- WebSocket to cTrader reconnects with exponential backoff + 3-attempt cap + 15-min cooldown.
- Market data auto-refresh with age-gated checks; stale data blocks trades rather than trading blind.
- System watchdog monitors cTrader health, data freshness, AI learning state; auto-reconnects and alerts.
- cTrader `pendingOrderInFlight` + `orderAttemptId` + 60s cooldown prevent duplicate orders during reconnect storms.

### Repudiation

**Risk**: No audit trail for who/what caused a trade, parameter change, or AI decision.

**Guarantees**:
- Every live trade, trade decision, parameter change, AI override, and daily review is timestamped and persisted to PostgreSQL.
- `trade_decisions` table records the full context (price, regime, bias, signal, reason) at decision time.
- `param_changelog` records before/after values on every locked-params update.

## Dependency Security Notes

- `protobufjs` and `ws` are production runtime dependencies — kept patched.
- `drizzle-orm` — upgraded to fixed version (identifier escaping fix). No `sql.identifier()` or `.as()` used with untrusted input; risk is theoretical only.
- `lodash` — only via `recharts` (dashboard charts), not server logic. Vulnerability is prototype pollution in `_.unset`/`_.omit` — not used by recharts.
- DevDependencies (`vite`, `esbuild`, `@babel/core`, `picomatch`, `postcss`) — all dev-only, stripped from production build.

## Secrets Inventory

| Secret | Purpose | Rotation | Notes |
|--------|---------|----------|-------|
| `AI_INTEGRATIONS_OPENAI_API_KEY` | LLM calls | Manual | Replit-managed |
| `CTRADER_CLIENT_ID` / `CTRADER_CLIENT_SECRET` | cTrader OAuth app | Manual | Replit-managed |
| `CTRADER_REFRESH_TOKEN` | Long-lived cTrader session | Manual | Must re-authorize on expiry |
| `FRED_API_KEY` | GVZ volatility data | Manual | Low sensitivity |
| `DATABASE_URL` / `PGPASSWORD` | Neon PostgreSQL | Auto (Neon) | TLS enforced |
| `SESSION_SECRET` | Express session signing | Manual | Replit-managed |
