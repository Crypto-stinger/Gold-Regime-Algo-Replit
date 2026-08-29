---
name: cTrader DEAL_LIST payload type
description: The ProtoOADealListReq/Res payload-type numbers must be 2133/2134; a wrong number silently disables deal history forever.
---

# cTrader DEAL_LIST payload type must be 2133 / 2134

`ProtoOAPayloadType.DEAL_LIST_REQ = 2133` and `DEAL_LIST_RES = 2134` (official cTrader
Open API). These are the **message-routing payload type numbers**, NOT the protobuf
field numbers inside `ProtoOADeal` (those are a separate concern).

**Why it matters:** if the payload type is wrong (it was `2053`/`2054`), the broker
rejects the request with `UNSUPPORTED_MESSAGE` / "Request is not supported". The
catch in `getDealHistory()` then sets `_dealHistorySupported = false`, which
**permanently disables all future deal-history requests for that process**. The
visible symptom is the recurring log line:
`[cTrader] Deal history not supported on this server — disabling future requests`
followed by `Backfill: N closed trade(s) missing P&L but broker returned no deal history.`

**Consequence:** `backfillClosedTradePnl()` can never recover realized P&L, so every
closed `live_trades` row stays at `pnl = 0 / NULL` and `getLiveTradeStats` shows
0 wins / 0 losses — even though the field-number decode fix is correct. The decode
fix is unreachable until the request itself is accepted.

**How to apply:** when deal history / realized P&L is silently empty in production,
first confirm the DEAL_LIST payload type is 2133/2134 BEFORE suspecting the
`ProtoOADeal` field-number decode. The rest of this file's enum (RECONCILE 2124/2125,
EXECUTION 2126, SPOT 2131, ORDER_ERROR 2132) is the 21xx scheme — deal list fits at
2133/2134 right after. `_dealHistorySupported` only resets on a fresh process start,
so the fix requires a redeploy/restart to take effect.

**Phantom rows note:** a closed row with NULL `ctrader_position_id` (e.g. the old
id 5 with `entry_price ≈ 0`) is never repairable by backfill — backfill keys on the
broker position id, and there is no broker deal to source truth from. Such rows are
phantoms, handled by the phantom-row dispositioning path, not P&L backfill.
