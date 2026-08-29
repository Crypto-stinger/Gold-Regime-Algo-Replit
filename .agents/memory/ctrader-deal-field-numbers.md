---
name: cTrader ProtoOADeal field numbers
description: The exact wire field numbers for ProtoOADeal/ProtoOAExecutionEvent and why a mismatch silently kills all realized P&L capture.
---

# cTrader ProtoOADeal must match the official wire format exactly

The hand-built protobufjs schema for `ProtoOADeal` in `server/ctrader-api.ts` had wrong
field numbers (`dealStatus=9`, `closePositionDetail=12`, `commission=16`). The correct
cTrader Open API layout is:

- 1 dealId, 2 orderId, 3 positionId, 4 volume, 5 filledVolume, 6 symbolId,
  7 createTimestamp, 8 executionTimestamp, 9 utcLastUpdateTimestamp, 10 executionPrice,
  **11 tradeSide, 12 dealStatus, 13 marginRate, 14 commission, 15 baseToUsdConversionRate,
  16 closePositionDetail**, 17 comment, 18 channel, 19 label.

`ProtoOAExecutionEvent`: ... 6 deal, **9 errorCode (string), 10 isServerEvent (bool)**.
`ProtoOAClosePositionDetail` (1 entryPrice double, 2 profit, 3 swap, 4 commission,
5 balance, 7 closedVolume) was already correct.

**Why it mattered:** wire field 12 is `dealStatus` (a varint). The old schema declared
field 12 as a nested message (`closePositionDetail`), so protobufjs hit a wire-type
mismatch and the WHOLE deal decode threw → fell to the partial byte-decoder (which only
salvages errorCode/description). Consequence: `getDealHistory` returned `[]` and every
`EXECUTION_EVENT` carrying a deal failed to decode. Net effect across production:
0 real wins, 0 real losses, $0 realized P&L — fills only survived because
`executeSignal` falls back to `reconcilePositions` (ProtoOAPosition has no deal
submessage, so it decoded fine). That asymmetry — positions work, deals don't — is the
tell-tale signature of a bad deal field number.

**How to apply:** if realized P&L / win-loss capture is ever empty while positions/fills
appear to record, suspect the deal schema first. Verify field numbers against the official
proto before touching the higher-level P&L logic. `backfillClosedTradePnl` and the
`onExecution` close branch are both downstream of this decode and cannot work until it does.
