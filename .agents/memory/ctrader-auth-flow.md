---
name: cTrader OAuth + Account Authentication Flow
description: Official cTrader Open API authentication flow and the account ID discovery step that our code previously skipped.
---

# cTrader Open API Authentication Flow (Official)

Per the cTrader Open API documentation, the correct sequence is:

1. **OAuth redirect** — Send user to `https://id.ctrader.com/my/settings/openapi/grantingaccess/?client_id={clientId}&redirect_uri={redirectUri}&scope={scope}`
2. **Receive authorization code** — cTrader redirects back with `?code=...` query param
3. **Exchange for access token** — GET `https://openapi.ctrader.com/apps/token?grant_type=authorization_code&code={code}&redirect_uri={redirectUri}&client_id={clientId}&client_secret={clientSecret}`
4. **App authentication** — Send `ProtoOAApplicationAuthReq` with `clientId` + `clientSecret`
5. **Account discovery** — Send `ProtoOAGetAccountListByAccessTokenReq` with `accessToken`. Response contains `ctidTraderAccountId` for each account.
6. **Account authentication** — Send `ProtoOAAccountAuthReq` with `ctidTraderAccountId` + `accessToken`

## The "Stupid cTrader Thing" — Account Number vs API ID

The visible account number and the API `ctidTraderAccountId` are two DIFFERENT numbers. **You cannot authenticate directly with the visible number.** `ProtoOAGetAccountListByAccessTokenRes` returns the mapping (visible traderLogin → ctidTraderAccountId) — always resolve through it.

## What We Got Wrong

Our code did: App Auth → Account Auth (skipping discovery). It passed `CTRADER_ACCOUNT_ID` (the visible number) directly to `ProtoOAAccountAuthReq`, which cTrader rejected with `CH_CTID_TRADER_ACCOUNT_NOT_FOUND`.

## Correct Approach

After app auth, call `getAccounts()` to resolve the visible number to the API ID, then update `config.accountId` with the resolved `ctidTraderAccountId` before calling `authenticateAccount()`.

## Redirect URLs

cTrader's developer portal stores a list of redirect URLs. The first one is always the Playground URL (`https://openapi.ctrader.com/apps/{appId}/playground`) and must never be used for production. For Replit, use a deployed domain like `https://gold-regime-monitor.replit.app/oauth/callback` — the dev UUID domain is too long and gets truncated in cTrader's UI.
