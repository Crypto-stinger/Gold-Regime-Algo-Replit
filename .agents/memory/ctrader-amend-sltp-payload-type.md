---
name: cTrader AMEND_POSITION_SLTP payload type
description: Why on-position SL/TP amends (break-even, trailing, profit-protection) silently fail — wrong message-routing payload number.
---

# cTrader AMEND_POSITION_SLTP payload type

`AMEND_POSITION_SLTP_REQ` must be **2110**, not 2109. 2109 is `AMEND_ORDER_REQ`
(amends a *pending order*, expects an `orderId`), so sending position-amend
fields (`positionId`, `stopLoss`, `takeProfit`) under 2109 makes the broker
reject every amend.

**Symptom:** the bot can open/close trades fine but cannot move SL/TP on a
*live* position — break-even moves, trailing stops, and partial/profit-protection
amends all fail (or error) after a trade is in play.

**Why this is easy to get wrong:** it's the same class of bug as the DEAL_LIST
payload-type bug (2053→2133). The payload number routes the message; it is NOT
the proto field number. Anchor against neighbors that are already correct in the
enum: NEW_ORDER 2106, AMEND_ORDER 2109, **AMEND_POSITION_SLTP 2110**, CLOSE_POSITION 2111.

**Response handling:** amend has no dedicated `_RES`. Success comes back as an
`EXECUTION_EVENT` (SL/TP changed) carrying the request's `clientMsgId`;
`sendAndWait` correlates by that id, so no extra response-type wiring is needed.
Errors arrive as `OA_ERROR_RES` / `ORDER_ERROR_EVENT` (also id-correlated → reject).

**How to apply:** any cTrader request that operates on an open position vs a
pending order uses a different payload type — verify the exact number against the
official `OpenApiMessages` enum, never guess by analogy. A redeploy is required
for a corrected payload number to take effect in production.
