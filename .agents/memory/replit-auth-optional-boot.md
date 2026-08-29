---
name: Replit OIDC auth must be optional to boot outside Replit
description: AUTH_MODE gating so npm start does not crash on replit.com/oidc discovery offline
---

`setupAuth()` used to run OIDC discovery (`fetch https://replit.com/oidc`)
unconditionally, so `npm start` crashed with `getaddrinfo EAI_AGAIN replit.com`
outside Replit / offline (reviewers running the exported zip hit this).

**Why:** Replit Auth is only meaningful inside Replit's network; forcing it at
startup makes the whole app un-bootable anywhere else, blocking local review.

**How to apply:** `replitAuthEnabled()` gates on `AUTH_MODE`
(`disabled` | `replit`) and otherwise auto-enables only when `REPL_ID` +
`SESSION_SECRET` + `DATABASE_URL` are all present. When disabled: `setupAuth()`
early-returns, `isAuthenticated()` passes through, `registerAuthRoutes()` serves
a 401 stub (no passport/session installed). Production keeps auth on via
auto-mode; set `AUTH_MODE=replit` explicitly to fail closed against env drift —
index.ts warns loudly if prod ever runs auth-disabled. Do NOT reintroduce an
unconditional OIDC call at import/startup.
