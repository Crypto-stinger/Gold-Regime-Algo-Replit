/**
 * Regression guard for cTrader ProtoOADeal / ProtoOADealListRes decoding.
 *
 * ROOT CAUSE this test locks in: the production ProtoOADeal schema used to declare
 * speculative high fields (baseToUsdConversionRate=15 double, comment=17 string,
 * channel=18, label=19). The real broker sends DIFFERENT fields there (e.g. a
 * varint `moneyDigits` at 17). protobufjs then mis-read the length prefix, desynced
 * the byte stream, and THREW on the whole message — so every ProtoOADealListRes
 * failed to decode, getDealHistory returned [], and closed trades kept 0 P&L
 * forever (0 wins / 0 losses on the scoreboard).
 *
 * The fix: the production schema declares ONLY the fields we read and stops at
 * closePositionDetail=16, letting protobufjs skip any trailing broker fields by
 * their real wire type (never throwing).
 *
 * This test builds a "broker-like" schema WITH those extra trailing fields, encodes
 * a realistic deal list containing a CLOSING deal with a NEGATIVE profit (a loss —
 * the exact case the old code never recorded), then decodes those bytes with the
 * REAL production schema (buildProtoRoot) and asserts the P&L-critical fields come
 * out correct and nothing throws.
 *
 * Since dev has no cTrader OAuth tokens, this is the only way to validate the decode
 * fix without the live broker.
 *
 * Run: npx tsx server/__tests__/deal-decode.test.ts
 */

import protobuf from "protobufjs";
import { buildProtoRoot } from "../ctrader-api";

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    console.log(`  ✓ ${name}`);
  } else {
    failures++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
function approx(a: number, b: number, eps = 1e-6) {
  return Math.abs(a - b) < eps;
}

// ── Build a broker-like schema that includes trailing fields the production
//    schema deliberately does NOT declare. This simulates what the real cTrader
//    server actually puts on the wire after closePositionDetail=16.
function buildBrokerRoot(): protobuf.Root {
  const root = new protobuf.Root();
  root.add(new protobuf.Type("ProtoOAClosePositionDetail")
    .add(new protobuf.Field("entryPrice", 1, "double"))
    .add(new protobuf.Field("profit", 2, "int64"))
    .add(new protobuf.Field("swap", 3, "int64"))
    .add(new protobuf.Field("commission", 4, "int64"))
    .add(new protobuf.Field("balance", 5, "int64"))
    .add(new protobuf.Field("quoteToDepositConversionRate", 6, "double"))
    .add(new protobuf.Field("closedVolume", 7, "int64"))
    .add(new protobuf.Field("moneyDigits", 9, "uint32"))
  );
  root.add(new protobuf.Type("ProtoOADeal")
    .add(new protobuf.Field("dealId", 1, "int64"))
    .add(new protobuf.Field("orderId", 2, "int64"))
    .add(new protobuf.Field("positionId", 3, "int64"))
    .add(new protobuf.Field("volume", 4, "int64"))
    .add(new protobuf.Field("filledVolume", 5, "int64"))
    .add(new protobuf.Field("symbolId", 6, "int64"))
    .add(new protobuf.Field("createTimestamp", 7, "int64"))
    .add(new protobuf.Field("executionTimestamp", 8, "int64"))
    .add(new protobuf.Field("utcLastUpdateTimestamp", 9, "int64"))
    .add(new protobuf.Field("executionPrice", 10, "double"))
    .add(new protobuf.Field("tradeSide", 11, "int32"))
    .add(new protobuf.Field("dealStatus", 12, "int32"))
    .add(new protobuf.Field("marginRate", 13, "int64"))
    .add(new protobuf.Field("commission", 14, "int64"))
    .add(new protobuf.Field("baseToUsdConversionRate", 15, "double"))
    .add(new protobuf.Field("closePositionDetail", 16, "ProtoOAClosePositionDetail"))
    // Trailing fields the production schema must skip gracefully:
    .add(new protobuf.Field("moneyDigits", 17, "uint32"))   // varint where old schema wrongly expected a string
    .add(new protobuf.Field("channel", 18, "int64"))
    .add(new protobuf.Field("label", 19, "string"))
  );
  root.add(new protobuf.Type("ProtoOADealListRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("deal", 3, "ProtoOADeal", "repeated"))
    .add(new protobuf.Field("hasMore", 4, "bool"))
  );
  root.resolveAll();
  return root;
}

console.log("ProtoOADeal decode robustness test");

const brokerRoot = buildBrokerRoot();
const BrokerDealList = brokerRoot.lookupType("ProtoOADealListRes");

// Deal A: a LOSING close (negative profit in cents) — the case the old decoder
// silently dropped, leaving 0 losses on the scoreboard.
// Deal B: a WINNING close.
const message = BrokerDealList.create({
  payloadType: 2134,
  ctidTraderAccountId: 46716462,
  hasMore: false,
  deal: [
    {
      dealId: 916073124,
      orderId: 555,
      positionId: 648704349,
      volume: 100,
      filledVolume: 100,
      symbolId: 41,
      executionTimestamp: 1782999371945,
      executionPrice: 4015.5,
      tradeSide: 2,
      dealStatus: 2,
      marginRate: 1234,
      commission: -40,
      baseToUsdConversionRate: 1.0,
      closePositionDetail: {
        entryPrice: 4030.0,
        profit: -1523,   // -$15.23 loss
        swap: -12,
        commission: -40,
        balance: 298477,
        closedVolume: 100,
        moneyDigits: 2,
      },
      moneyDigits: 2,
      channel: 0,
      label: "GRL_AI_1775506705744",
    },
    {
      dealId: 916073200,
      orderId: 556,
      positionId: 648704400,
      volume: 100,
      filledVolume: 100,
      symbolId: 41,
      executionTimestamp: 1782999400000,
      executionPrice: 4090.0,
      tradeSide: 1,
      dealStatus: 2,
      commission: -40,
      closePositionDetail: {
        entryPrice: 4050.0,
        profit: 4000,    // +$40.00 win
        swap: -8,
        commission: -40,
        balance: 302437,
        closedVolume: 100,
        moneyDigits: 2,
      },
      moneyDigits: 2,
      label: "GRL_trend_1782999370259",
    },
  ],
});

const encoded = BrokerDealList.encode(message).finish();

// ── Decode with the REAL production schema. This must NOT throw and must recover
//    the P&L-critical fields.
const prodRoot = buildProtoRoot();
const ProdDealList = prodRoot.lookupType("ProtoOADealListRes");

let decoded: any = null;
let threw = false;
try {
  const reader = protobuf.Reader.create(Buffer.from(encoded));
  const raw = ProdDealList.decode(reader, encoded.length);
  decoded = ProdDealList.toObject(raw, { longs: Number, enums: Number, defaults: true });
} catch (e: any) {
  threw = true;
  console.error("  decode threw:", e.message);
}

check("production schema decodes broker deal-list without throwing", !threw);

if (decoded) {
  const deals = decoded.deal || [];
  check("both deals decoded", deals.length === 2, `got ${deals.length}`);

  const a = deals[0] || {};
  check("deal A positionId", Number(a.positionId) === 648704349, String(a.positionId));
  check("deal A executionPrice (exit)", approx(Number(a.executionPrice), 4015.5), String(a.executionPrice));
  check("deal A closePositionDetail present", !!a.closePositionDetail);
  check("deal A entryPrice", approx(Number(a.closePositionDetail?.entryPrice), 4030.0), String(a.closePositionDetail?.entryPrice));
  check("deal A profit is the NEGATIVE loss (-1523 cents)", Number(a.closePositionDetail?.profit) === -1523, String(a.closePositionDetail?.profit));
  check("deal A swap negative", Number(a.closePositionDetail?.swap) === -12, String(a.closePositionDetail?.swap));

  const b = deals[1] || {};
  check("deal B positionId", Number(b.positionId) === 648704400, String(b.positionId));
  check("deal B profit is the positive win (+4000 cents)", Number(b.closePositionDetail?.profit) === 4000, String(b.closePositionDetail?.profit));
}

if (failures > 0) {
  console.error(`\n${failures} check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll checks passed.");
