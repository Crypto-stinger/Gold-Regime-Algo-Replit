import WebSocket from "ws";
import { EventEmitter } from "events";
import protobuf from "protobufjs";
import { reportError } from "./system-watchdog";
import { isXauMarketClosed } from "./filters";

const DEMO_HOST = "demo.ctraderapi.com";
const LIVE_HOST = "live.ctraderapi.com";
const PORT = 5035;

export enum ProtoOAPayloadType {
  HEARTBEAT_EVENT = 51,
  ERROR_RES = 50,
  APPLICATION_AUTH_REQ = 2100,
  APPLICATION_AUTH_RES = 2101,
  ACCOUNT_AUTH_REQ = 2102,
  ACCOUNT_AUTH_RES = 2103,
  OA_ERROR_RES = 2142,
  NEW_ORDER_REQ = 2106,
  NEW_ORDER_RES = 2107,
  CANCEL_ORDER_REQ = 2108,
  AMEND_ORDER_REQ = 2109,
  EXECUTION_EVENT = 2126,
  SPOT_EVENT = 2131,
  SUBSCRIBE_SPOTS_REQ = 2127,
  SUBSCRIBE_SPOTS_RES = 2128,
  GET_ACCOUNTS_BY_TOKEN_REQ = 2149,
  GET_ACCOUNTS_BY_TOKEN_RES = 2150,
  TRADER_REQ = 2121,
  TRADER_RES = 2122,
  RECONCILE_REQ = 2124,
  RECONCILE_RES = 2125,
  CLOSE_POSITION_REQ = 2111,
  AMEND_POSITION_SLTP_REQ = 2110,
  ORDER_ERROR_EVENT = 2132,
  SYMBOLS_LIST_REQ = 2114,
  SYMBOLS_LIST_RES = 2115,
  SYMBOL_BY_ID_REQ = 2116,
  SYMBOL_BY_ID_RES = 2117,
  SUBSCRIBE_LIVE_TRENDBAR_REQ = 2161,
  TRENDBAR_EVENT = 2165,
  DEAL_LIST_REQ = 2133,
  DEAL_LIST_RES = 2134,
  GET_TRENDBARS_REQ = 2137,
  GET_TRENDBARS_RES = 2138,
}

export enum ProtoOAOrderType {
  MARKET = 1,
  LIMIT = 2,
  STOP = 3,
}

export enum ProtoOATradeSide {
  BUY = 1,
  SELL = 2,
}

export enum ProtoOATrendbarPeriod {
  M1 = 1,
  M5 = 5,
  M15 = 15,
  M30 = 30,
  H1 = 60,
  H4 = 240,
  D1 = 1440,
}

export interface CTraderConfig {
  clientId: string;
  clientSecret: string;
  accessToken: string;
  accountId: number;
  isLive: boolean;
}

export interface SpotPrice {
  symbolId: number;
  bid: number;
  ask: number;
  timestamp: number;
}

/**
 * Broker-resolved metadata for a tradable symbol. digits (price precision for
 * SL/TP) and spotScaleDigits (raw spot wire scale) are DIFFERENT concepts —
 * gold is digits=2 / scale=5 — so both live here explicitly.
 * minVolume/stepVolume/lotSize are cTrader centi-units (volume 100 = 1 unit;
 * gold lotSize=10000 → 100 oz/lot).
 */
export interface SymbolMeta {
  symbolId: number;
  name: string;
  digits: number;
  pipPosition: number;
  lotSize: number;      // centi-units per lot (0 = unknown)
  minVolume: number;    // centi-units (0 = unknown)
  stepVolume: number;   // centi-units (0 = unknown)
  maxVolume: number;    // centi-units (0 = unknown)
  spotScaleDigits: number;
  spotCalibrated: boolean;
  /** plausible native price band used for spot-scale auto-calibration */
  priceBand?: { min: number; max: number };
}
export interface Position {
  positionId: number;
  symbolId: number;
  tradeSide: number;
  /** Broker echo of the client-supplied order label. Required for safe
   * ownership correlation when multiple positions share a symbol and side. */
  label?: string;
  volume: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  unrealizedPnl: number;
  openTimestamp: number;
}

export interface PendingOrder {
  orderId: number;
  symbolId: number;
  tradeSide: number;
  label?: string;
  volume: number;
  limitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  expirationTimestamp?: number;
  orderStatus?: number;
}

export interface TradeSignal {
  side: "buy" | "sell";
  symbolId: number;
  volume: number;
  stopLoss: number;
  takeProfit: number;
  label: string;
  /** Reference price the SL/TP were computed from. Used to derive relative
   *  SL/TP distances when the live spot stream is momentarily unavailable. */
  entryPrice?: number;
}

type MessageCallback = (payloadType: number, payload: Buffer, clientMsgId?: string) => void;

export function buildProtoRoot(): protobuf.Root {
  const root = new protobuf.Root();

  root.add(new protobuf.Type("ProtoMessage")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("payload", 2, "bytes"))
    .add(new protobuf.Field("clientMsgId", 3, "string"))
  );

  root.add(new protobuf.Type("ProtoOAApplicationAuthReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("clientId", 2, "string"))
    .add(new protobuf.Field("clientSecret", 3, "string"))
  );

  root.add(new protobuf.Type("ProtoOAApplicationAuthRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
  );

  root.add(new protobuf.Type("ProtoOAAccountAuthReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("accessToken", 3, "string"))
  );

  root.add(new protobuf.Type("ProtoOAAccountAuthRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
  );

  root.add(new protobuf.Type("ProtoOAErrorRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("errorCode", 3, "string"))
    .add(new protobuf.Field("description", 4, "string"))
    .add(new protobuf.Field("maintenanceEndTimestamp", 5, "int64"))
  );

  root.add(new protobuf.Type("ProtoErrorRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("errorCode", 2, "string"))
    .add(new protobuf.Field("description", 3, "string"))
  );

  root.add(new protobuf.Type("ProtoHeartbeatEvent")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
  );

  root.add(new protobuf.Type("ProtoOASubscribeSpotsReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("symbolId", 3, "int64", "repeated"))
  );

  root.add(new protobuf.Type("ProtoOASubscribeSpotsRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
  );

  root.add(new protobuf.Type("ProtoOASpotEvent")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("symbolId", 3, "int64"))
    .add(new protobuf.Field("bid", 4, "uint64"))
    .add(new protobuf.Field("ask", 5, "uint64"))
    .add(new protobuf.Field("trendbar", 6, "ProtoOATrendbar", "repeated"))
  );

  root.add(new protobuf.Type("ProtoOATrendbar")
    .add(new protobuf.Field("volume", 3, "int64"))
    .add(new protobuf.Field("period", 4, "uint32"))
    .add(new protobuf.Field("low", 5, "int64"))
    .add(new protobuf.Field("deltaOpen", 7, "uint64"))
    .add(new protobuf.Field("deltaClose", 8, "uint64"))
    .add(new protobuf.Field("deltaHigh", 9, "uint64"))
    .add(new protobuf.Field("utcTimestampInMinutes", 10, "uint32"))
  );

  root.add(new protobuf.Type("ProtoOAGetAccountListByAccessTokenReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("accessToken", 2, "string"))
  );

  root.add(new protobuf.Type("ProtoOACtidTraderAccount")
    .add(new protobuf.Field("ctidTraderAccountId", 1, "uint64"))
    .add(new protobuf.Field("isLive", 2, "bool"))
    .add(new protobuf.Field("traderLogin", 3, "int64"))
    .add(new protobuf.Field("lastClosingDealTimestamp", 4, "int64"))
    .add(new protobuf.Field("lastBalanceUpdateTimestamp", 5, "int64"))
    .add(new protobuf.Field("brokerName", 6, "string"))
  );

  root.add(new protobuf.Type("ProtoOAGetAccountListByAccessTokenRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("accessToken", 2, "string"))
    .add(new protobuf.Field("permissionScope", 3, "uint32"))
    .add(new protobuf.Field("ctidTraderAccount", 4, "ProtoOACtidTraderAccount", "repeated"))
  );

  root.add(new protobuf.Type("ProtoOATraderReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
  );

  root.add(new protobuf.Type("ProtoOATrader")
    .add(new protobuf.Field("ctidTraderAccountId", 1, "int64"))
    .add(new protobuf.Field("balance", 2, "int64"))
    .add(new protobuf.Field("balanceVersion", 3, "int64"))
    .add(new protobuf.Field("depositAssetId", 4, "int64"))
    .add(new protobuf.Field("leverageInCents", 7, "int64"))
    .add(new protobuf.Field("registrationTimestamp", 8, "int64"))
  );

  root.add(new protobuf.Type("ProtoOATraderRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("trader", 3, "ProtoOATrader"))
  );

  // Official ProtoOASymbol field numbers (Spotware OpenAPI). The prior schema
  // declared symbolName=13/description=16 — but officially 13 is a repeated
  // schedule message and 16 is slDistance (varint), so decoding 16 as a string
  // was a wire-type mismatch that could throw and silently kill symbol-detail
  // fetches. Names live on ProtoOALightSymbol (symbols LIST), not here.
  // Per the ProtoOADeal lesson: only declare fields we read; unknown fields
  // are skipped safely by wire type.
  root.add(new protobuf.Type("ProtoOASymbol")
    .add(new protobuf.Field("symbolId", 1, "int64"))
    .add(new protobuf.Field("digits", 2, "int32"))
    .add(new protobuf.Field("pipPosition", 3, "int32"))
    .add(new protobuf.Field("swapLong", 7, "double"))
    .add(new protobuf.Field("swapShort", 8, "double"))
    .add(new protobuf.Field("maxVolume", 9, "int64"))
    .add(new protobuf.Field("minVolume", 10, "int64"))
    .add(new protobuf.Field("stepVolume", 11, "int64"))
    .add(new protobuf.Field("lotSize", 30, "int64"))
    .add(new protobuf.Field("preciseTradingCommissionRate", 31, "int64"))
    .add(new protobuf.Field("preciseMinCommission", 32, "int64"))
  );

  root.add(new protobuf.Type("ProtoOASymbolByIdReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("symbolId", 3, "int64", "repeated"))
  );

  root.add(new protobuf.Type("ProtoOASymbolByIdRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("symbol", 3, "ProtoOASymbol", "repeated"))
  );

  root.add(new protobuf.Type("ProtoOALightSymbol")
    .add(new protobuf.Field("symbolId", 1, "int64"))
    .add(new protobuf.Field("symbolName", 2, "string"))
    .add(new protobuf.Field("enabled", 3, "bool"))
    .add(new protobuf.Field("baseAssetId", 4, "int64"))
    .add(new protobuf.Field("quoteAssetId", 5, "int64"))
    .add(new protobuf.Field("symbolCategoryId", 6, "int64"))
    .add(new protobuf.Field("description", 7, "string"))
  );

  root.add(new protobuf.Type("ProtoOASymbolsListReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
  );

  root.add(new protobuf.Type("ProtoOASymbolsListRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("symbol", 3, "ProtoOALightSymbol", "repeated"))
  );

  root.add(new protobuf.Type("ProtoOAReconcileReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
  );

  root.add(new protobuf.Type("ProtoOATradeData")
    .add(new protobuf.Field("symbolId", 1, "int64"))
    .add(new protobuf.Field("volume", 2, "int64"))
    .add(new protobuf.Field("tradeSide", 3, "int32"))
    .add(new protobuf.Field("openTimestamp", 4, "int64"))
    .add(new protobuf.Field("label", 5, "string"))
    .add(new protobuf.Field("guaranteedStopLoss", 6, "bool"))
    .add(new protobuf.Field("comment", 7, "string"))
    .add(new protobuf.Field("measurementUnits", 8, "string"))
    .add(new protobuf.Field("closeTimestamp", 9, "uint64"))
  );

  root.add(new protobuf.Type("ProtoOAPosition")
    .add(new protobuf.Field("positionId", 1, "int64"))
    .add(new protobuf.Field("tradeData", 2, "ProtoOATradeData"))
    .add(new protobuf.Field("positionStatus", 3, "int32"))
    .add(new protobuf.Field("swap", 4, "int64"))
    .add(new protobuf.Field("price", 5, "double"))
    .add(new protobuf.Field("stopLoss", 6, "double"))
    .add(new protobuf.Field("takeProfit", 7, "double"))
    .add(new protobuf.Field("utcLastUpdateTimestamp", 8, "int64"))
    .add(new protobuf.Field("commission", 9, "int64"))
    .add(new protobuf.Field("marginRate", 10, "double"))
    .add(new protobuf.Field("mirroringCommission", 11, "int64"))
    .add(new protobuf.Field("guaranteedStopLoss", 12, "bool"))
    .add(new protobuf.Field("usedMargin", 13, "uint64"))
    .add(new protobuf.Field("stopLossTriggerMethod", 14, "int32"))
    .add(new protobuf.Field("moneyDigits", 15, "uint32"))
    .add(new protobuf.Field("trailingStopLoss", 16, "bool"))
  );

  root.add(new protobuf.Type("ProtoOAOrder")
    .add(new protobuf.Field("orderId", 1, "int64"))
    .add(new protobuf.Field("tradeData", 2, "ProtoOATradeData"))
    .add(new protobuf.Field("orderType", 3, "int32"))
    .add(new protobuf.Field("orderStatus", 4, "int32"))
    .add(new protobuf.Field("expirationTimestamp", 6, "int64"))
    .add(new protobuf.Field("executionPrice", 7, "double"))
    .add(new protobuf.Field("executedVolume", 8, "int64"))
    .add(new protobuf.Field("utcLastUpdateTimestamp", 9, "int64"))
    .add(new protobuf.Field("baseSlippagePrice", 10, "double"))
    .add(new protobuf.Field("slippageInPoints", 11, "int64"))
    .add(new protobuf.Field("closingOrder", 12, "bool"))
    .add(new protobuf.Field("limitPrice", 13, "double"))
    .add(new protobuf.Field("stopPrice", 14, "double"))
    .add(new protobuf.Field("stopLoss", 15, "double"))
    .add(new protobuf.Field("takeProfit", 16, "double"))
    .add(new protobuf.Field("clientOrderId", 17, "string"))
    .add(new protobuf.Field("timeInForce", 18, "int32"))
    .add(new protobuf.Field("positionId", 19, "int64"))
    .add(new protobuf.Field("relativeStopLoss", 20, "int64"))
    .add(new protobuf.Field("relativeTakeProfit", 21, "int64"))
    .add(new protobuf.Field("isStopOut", 22, "bool"))
    .add(new protobuf.Field("trailingStopLoss", 23, "bool"))
    .add(new protobuf.Field("stopTriggerMethod", 24, "int32"))
  );

  root.add(new protobuf.Type("ProtoOAReconcileRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("position", 3, "ProtoOAPosition", "repeated"))
    .add(new protobuf.Field("order", 4, "ProtoOAOrder", "repeated"))
  );

  root.add(new protobuf.Type("ProtoOANewOrderReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("symbolId", 3, "int64"))
    .add(new protobuf.Field("orderType", 4, "int32"))
    .add(new protobuf.Field("tradeSide", 5, "int32"))
    .add(new protobuf.Field("volume", 6, "int64"))
    .add(new protobuf.Field("limitPrice", 7, "double"))
    .add(new protobuf.Field("stopPrice", 8, "double"))
    .add(new protobuf.Field("timeInForce", 9, "int32"))
    .add(new protobuf.Field("expirationTimestamp", 10, "int64"))
    .add(new protobuf.Field("stopLoss", 11, "double"))
    .add(new protobuf.Field("takeProfit", 12, "double"))
    .add(new protobuf.Field("comment", 13, "string"))
    .add(new protobuf.Field("baseSlippagePrice", 14, "double"))
    .add(new protobuf.Field("slippageInPoints", 15, "int32"))
    .add(new protobuf.Field("label", 16, "string"))
    .add(new protobuf.Field("positionId", 17, "int64"))
    .add(new protobuf.Field("clientOrderId", 18, "string"))
    .add(new protobuf.Field("relativeStopLoss", 19, "int64"))
    .add(new protobuf.Field("relativeTakeProfit", 20, "int64"))
    .add(new protobuf.Field("guaranteedStopLoss", 21, "bool"))
    .add(new protobuf.Field("trailingStopLoss", 22, "bool"))
    .add(new protobuf.Field("stopTriggerMethod", 23, "int32"))
  );

  root.add(new protobuf.Type("ProtoOACancelOrderReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("orderId", 3, "int64"))
  );

  root.add(new protobuf.Type("ProtoOAClosePositionReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("positionId", 3, "int64"))
    .add(new protobuf.Field("volume", 4, "int64"))
  );

  root.add(new protobuf.Type("ProtoOAAmendPositionSLTPReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("positionId", 3, "int64"))
    .add(new protobuf.Field("stopLoss", 4, "double"))
    .add(new protobuf.Field("takeProfit", 5, "double"))
  );

  root.add(new protobuf.Type("ProtoOAClosePositionDetail")
    .add(new protobuf.Field("entryPrice", 1, "double"))
    .add(new protobuf.Field("profit", 2, "int64"))
    .add(new protobuf.Field("swap", 3, "int64"))
    .add(new protobuf.Field("commission", 4, "int64"))
    .add(new protobuf.Field("balance", 5, "int64"))
    .add(new protobuf.Field("closedVolume", 7, "int64"))
  );

  // Field numbers 1-16 below MUST match cTrader's official ProtoOADeal wire format.
  // The prior mapping had dealStatus=9, closePositionDetail=12, commission=16 — all
  // wrong. Because wire field 12 is actually dealStatus (a varint) while the schema
  // expected a nested message there, EVERY deal failed to decode (wire-type mismatch),
  // which silently broke getDealHistory AND live close-event P&L capture.
  //
  // CRITICAL — we deliberately declare ONLY the fields we actually read, and we STOP
  // at closePositionDetail=16. The high fields cTrader adds after 16 (moneyDigits,
  // comment, channel, label, baseToUsdConversionRate, etc.) have drifted in both
  // number AND wire type across broker versions. Declaring them with a guessed
  // type (e.g. field 17 as `comment`/string when the broker actually sends a
  // varint moneyDigits) makes protobufjs mis-read the length prefix, desync the
  // byte stream, and THROW on the whole message — which is exactly what took down
  // ProtoOADealListRes decode (deals arrived with real P&L in the bytes but the
  // decoder threw → getDealHistory returned [] → 0 P&L forever). By NOT declaring
  // those trailing fields, protobufjs treats them as unknown and skips each one by
  // its real wire type (reader.skipType), which never throws regardless of what the
  // broker appends. Do NOT add speculative high fields back here.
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
    .add(new protobuf.Field("commission", 14, "int64"))
    .add(new protobuf.Field("closePositionDetail", 16, "ProtoOAClosePositionDetail"))
  );

  root.add(new protobuf.Type("ProtoOAExecutionEvent")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("executionType", 3, "int32"))
    .add(new protobuf.Field("position", 4, "ProtoOAPosition"))
    .add(new protobuf.Field("order", 5, "ProtoOAOrder"))
    .add(new protobuf.Field("deal", 6, "ProtoOADeal"))
    .add(new protobuf.Field("errorCode", 9, "string"))
    .add(new protobuf.Field("isServerEvent", 10, "bool"))
  );

  root.add(new protobuf.Type("ProtoOAOrderErrorEvent")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("orderType", 3, "int32"))
    .add(new protobuf.Field("tradeSide", 4, "int32"))
    .add(new protobuf.Field("errorCode", 5, "string"))
    .add(new protobuf.Field("orderId", 6, "fixed64"))
    .add(new protobuf.Field("positionId", 7, "int64"))
    .add(new protobuf.Field("description", 8, "string"))
  );

  root.add(new protobuf.Type("ProtoOASubscribeLiveTrendbarReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("symbolId", 3, "int64"))
    .add(new protobuf.Field("period", 4, "int32"))
  );

  // Historical trendbars (ProtoOAGetTrendbarsReq/Res). NOTE: this uses the
  // OFFICIAL ProtoOATrendbar field numbers (deltaOpen=6, deltaClose=7,
  // deltaHigh=8, utcTimestampInMinutes=9) via a dedicated type — the legacy
  // "ProtoOATrendbar" type above has shifted numbers and is only used as a
  // new-bar tick for the live subscription, never for its values.
  root.add(new protobuf.Type("ProtoOAHistTrendbar")
    .add(new protobuf.Field("volume", 3, "int64"))
    .add(new protobuf.Field("period", 4, "uint32"))
    .add(new protobuf.Field("low", 5, "int64"))
    .add(new protobuf.Field("deltaOpen", 6, "uint64"))
    .add(new protobuf.Field("deltaClose", 7, "uint64"))
    .add(new protobuf.Field("deltaHigh", 8, "uint64"))
    .add(new protobuf.Field("utcTimestampInMinutes", 9, "uint32"))
  );

  root.add(new protobuf.Type("ProtoOAGetTrendbarsReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("fromTimestamp", 3, "int64"))
    .add(new protobuf.Field("toTimestamp", 4, "int64"))
    .add(new protobuf.Field("period", 5, "int32"))
    .add(new protobuf.Field("symbolId", 6, "int64"))
    .add(new protobuf.Field("count", 7, "uint32"))
  );

  root.add(new protobuf.Type("ProtoOAGetTrendbarsRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("period", 3, "int32"))
    .add(new protobuf.Field("timestamp", 4, "int64"))
    .add(new protobuf.Field("trendbar", 5, "ProtoOAHistTrendbar", "repeated"))
    .add(new protobuf.Field("symbolId", 6, "int64"))
  );

  root.add(new protobuf.Type("ProtoOADealListReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("fromTimestamp", 3, "int64"))
    .add(new protobuf.Field("toTimestamp", 4, "int64"))
    .add(new protobuf.Field("maxRows", 5, "int32"))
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

const payloadTypeToMessageName: Record<number, string> = {
  [ProtoOAPayloadType.HEARTBEAT_EVENT]: "ProtoHeartbeatEvent",
  [ProtoOAPayloadType.ERROR_RES]: "ProtoErrorRes",
  [ProtoOAPayloadType.APPLICATION_AUTH_REQ]: "ProtoOAApplicationAuthReq",
  [ProtoOAPayloadType.APPLICATION_AUTH_RES]: "ProtoOAApplicationAuthRes",
  [ProtoOAPayloadType.ACCOUNT_AUTH_REQ]: "ProtoOAAccountAuthReq",
  [ProtoOAPayloadType.ACCOUNT_AUTH_RES]: "ProtoOAAccountAuthRes",
  [ProtoOAPayloadType.OA_ERROR_RES]: "ProtoOAErrorRes",
  [ProtoOAPayloadType.SUBSCRIBE_SPOTS_REQ]: "ProtoOASubscribeSpotsReq",
  [ProtoOAPayloadType.SUBSCRIBE_SPOTS_RES]: "ProtoOASubscribeSpotsRes",
  [ProtoOAPayloadType.SPOT_EVENT]: "ProtoOASpotEvent",
  [ProtoOAPayloadType.GET_ACCOUNTS_BY_TOKEN_REQ]: "ProtoOAGetAccountListByAccessTokenReq",
  [ProtoOAPayloadType.GET_ACCOUNTS_BY_TOKEN_RES]: "ProtoOAGetAccountListByAccessTokenRes",
  [ProtoOAPayloadType.TRADER_REQ]: "ProtoOATraderReq",
  [ProtoOAPayloadType.TRADER_RES]: "ProtoOATraderRes",
  [ProtoOAPayloadType.SYMBOLS_LIST_REQ]: "ProtoOASymbolsListReq",
  [ProtoOAPayloadType.SYMBOLS_LIST_RES]: "ProtoOASymbolsListRes",
  [ProtoOAPayloadType.RECONCILE_REQ]: "ProtoOAReconcileReq",
  [ProtoOAPayloadType.RECONCILE_RES]: "ProtoOAReconcileRes",
  [ProtoOAPayloadType.NEW_ORDER_REQ]: "ProtoOANewOrderReq",
  [ProtoOAPayloadType.CANCEL_ORDER_REQ]: "ProtoOACancelOrderReq",
  [ProtoOAPayloadType.EXECUTION_EVENT]: "ProtoOAExecutionEvent",
  [ProtoOAPayloadType.ORDER_ERROR_EVENT]: "ProtoOAOrderErrorEvent",
  [ProtoOAPayloadType.CLOSE_POSITION_REQ]: "ProtoOAClosePositionReq",
  [ProtoOAPayloadType.AMEND_POSITION_SLTP_REQ]: "ProtoOAAmendPositionSLTPReq",
  [ProtoOAPayloadType.SUBSCRIBE_LIVE_TRENDBAR_REQ]: "ProtoOASubscribeLiveTrendbarReq",
  [ProtoOAPayloadType.SYMBOL_BY_ID_REQ]: "ProtoOASymbolByIdReq",
  [ProtoOAPayloadType.SYMBOL_BY_ID_RES]: "ProtoOASymbolByIdRes",
  [ProtoOAPayloadType.DEAL_LIST_REQ]: "ProtoOADealListReq",
  [ProtoOAPayloadType.DEAL_LIST_RES]: "ProtoOADealListRes",
  [ProtoOAPayloadType.GET_TRENDBARS_REQ]: "ProtoOAGetTrendbarsReq",
  [ProtoOAPayloadType.GET_TRENDBARS_RES]: "ProtoOAGetTrendbarsRes",
};

export class CTraderAPI extends EventEmitter {
  private ws: WebSocket | null = null;

  private config: CTraderConfig;

  private connected = false;

  private authenticated = false;

  private accountAuthed = false;

  private reconnectTimer: NodeJS.Timeout | null = null;

  private heartbeatTimer: NodeJS.Timeout | null = null;

  private spotWatchdogTimer: NodeJS.Timeout | null = null;

  private lastSpotAt = 0;

  private _resubscribeInFlight = false;

  private _connecting = false;

  private _reconnectAttempts = 0;

  private _intentionalDisconnect = false;

  private messageId = 1;

  private pendingCallbacks = new Map<string, (payloadType: number, decoded: any) => void>();

  private positions = new Map<number, Position>();
  private orders = new Map<number, PendingOrder>();

  private lastSpot: SpotPrice | null = null;

  // Primary (actively traded) symbol — gold by default. Multi-symbol state
  // lives in symbolMetaById; these remain the "active" symbol's shortcuts.
  private xauSymbolId = 0;

  private xauDigits = 2;

  private spotScaleDigits = 5;

  private _balance: number | null = null;

  private _leverage: number | null = null;

  private _traderLogin: string | null = null;

  private _cachedAccounts: any[] | null = null;

  private _validatedAccount: {
    ctidTraderAccountId: number;
    traderLogin: string;
    balance: number;
    validatedAt: number;
  } | null = null;

  private root: protobuf.Root;

  private ProtoMessage: protobuf.Type;

  constructor(config: CTraderConfig) {
    super();
    this.config = config;
    this.root = buildProtoRoot();
    this.ProtoMessage = this.root.lookupType("ProtoMessage");
  }

  get isConnected() { return this.connected && this.authenticated && this.accountAuthed; }

  get configAccountId() { return this.config.accountId; }

  get traderLogin() { return this._traderLogin; }

  get cachedAccounts() { return this._cachedAccounts; }

  get currentPositions() { return Array.from(this.positions.values()); }
  get currentOrders() { return Array.from(this.orders.values()); }

  get currentSpot() { return this.lastSpot; }

  get symbolId() { return this.xauSymbolId; }

  private encodeMessage(payloadType: number, innerFields: Record<string, any>, clientMsgId?: string): Buffer {
    const msgName = payloadTypeToMessageName[payloadType];
    if (!msgName) throw new Error(`Unknown payloadType: ${payloadType}`);

    const InnerType = this.root.lookupType(msgName);
    const innerMsg = InnerType.create({ payloadType, ...innerFields });
    const innerBuf = InnerType.encode(innerMsg).finish();

    const protoMsg = this.ProtoMessage.create({
      payloadType,
      payload: innerBuf,
      clientMsgId: clientMsgId || "",
    });
    const protoBuf = this.ProtoMessage.encode(protoMsg).finish();
    return Buffer.from(protoBuf);
  }

  private decodeFrame(data: Buffer): { payloadType: number; payload: any; clientMsgId: string } | null {
    try {
      const protoMsg = this.ProtoMessage.decode(data) as any;
      const payloadType: number = protoMsg.payloadType;
      const clientMsgId: string = protoMsg.clientMsgId || "";

      let decoded: any = {};
      if (protoMsg.payload && protoMsg.payload.length > 0) {
        const msgName = payloadTypeToMessageName[payloadType];
        if (msgName) {
          try {
            const InnerType = this.root.lookupType(msgName);
            const reader = protobuf.Reader.create(protoMsg.payload);
            const rawDecoded = InnerType.decode(reader, protoMsg.payload.length);
            decoded = InnerType.toObject(rawDecoded, {
              longs: Number,
              enums: Number,
              defaults: true,
            });
          } catch (decErr: any) {
            try {
              const partial: any = {};
              const buf = protoMsg.payload;
              let pos = 0;
              const readVarint = () => {
                let val = 0, shift = 0;
                while (pos < buf.length) {
                  const b = buf[pos++];
                  val |= (b & 0x7f) << shift;
                  shift += 7;
                  if (!(b & 0x80)) break;
                }
                return val;
              };
              while (pos < buf.length) {
                const tag = readVarint();
                const fieldNum = tag >>> 3;
                const wireType = tag & 0x7;
                if (wireType === 0) {
                  partial[`field_${fieldNum}`] = readVarint();
                } else if (wireType === 1) {
                  pos += 8;
                } else if (wireType === 2) {
                  const len = readVarint();
                  const strBytes = buf.slice(pos, pos + len);
                  try {
                    partial[`field_${fieldNum}`] = strBytes.toString("utf8");
                  } catch { /* skip non-utf8 */ }
                  pos += len;
                } else if (wireType === 3 || wireType === 4) {
                  continue;
                } else if (wireType === 5) {
                  pos += 4;
                } else {
                  break;
                }
              }
              const errorCode = partial.field_5 || partial.field_3;
              const description = partial.field_8 || partial.field_7 || partial.field_6;
              decoded = { ...partial, errorCode, description };
              console.warn(`[cTrader] Partial decode of ${msgName}: errorCode=${errorCode}, description=${description}`);
            } catch {
              console.error(`[cTrader] Failed to decode ${msgName}:`, decErr.message);
              decoded = { rawPayload: true, payloadBytes: protoMsg.payload.length, error: decErr.message };
            }
          }
        }
      }
      return { payloadType, payload: decoded, clientMsgId };
    } catch (e: any) {
      console.error("[cTrader] Failed to decode frame:", e.message);
      return null;
    }
  }

  async connectAppOnly(): Promise<void> {
    const host = this.config.isLive ? LIVE_HOST : DEMO_HOST;
    const url = `wss://${host}:${PORT}`;

    return new Promise((resolve, reject) => {
      console.log(`[cTrader] Connecting (app-only) to ${url}...`);
      this.ws = new WebSocket(url);
      this.ws.binaryType = "nodebuffer";

      const connectTimeout = setTimeout(() => {
        reject(new Error("Connection timeout after 15s"));
        this.ws?.close();
      }, 15000);

      this.ws.on("open", () => {
        console.log("[cTrader] WebSocket connected");
        this.connected = true;
        this.startHeartbeat();
        this.authenticateApp()
          .then(() => {
            clearTimeout(connectTimeout);
            console.log("[cTrader] App authenticated (no account auth)");
            resolve();
          })
          .catch((err) => {
            clearTimeout(connectTimeout);
            reject(err);
          });
      });

      this.ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
        let buf: Buffer;
        if (Buffer.isBuffer(data)) buf = data;
        else if (data instanceof ArrayBuffer) buf = Buffer.from(data);
        else buf = Buffer.concat(data);
        const decoded = this.decodeFrame(buf);
        if (decoded) this.handleMessage(decoded.payloadType, decoded.payload, decoded.clientMsgId);
      });

      this.ws.on("close", () => {
        this.connected = false;
        this.authenticated = false;
      });

      this.ws.on("error", (err) => {
        if (!this.connected) {
          clearTimeout(connectTimeout);
          reject(err);
        }
      });
    });
  }

  async connect(): Promise<void> {
    if (this._connecting) {
      console.log("[cTrader] Connection already in progress, skipping duplicate attempt");
      return;
    }
    this._connecting = true;
    this._intentionalDisconnect = false;
    const host = this.config.isLive ? LIVE_HOST : DEMO_HOST;
    const url = `wss://${host}:${PORT}`;

    return new Promise((resolve, reject) => {
      console.log(`[cTrader] Connecting to ${url}...`);
      if (this.ws) {
        try { this.ws.removeAllListeners(); this.ws.close(); } catch {}
        this.ws = null;
      }
      this.ws = new WebSocket(url);
      this.ws.binaryType = "nodebuffer";

      const connectTimeout = setTimeout(() => {
        this._connecting = false;
        reject(new Error("Connection timeout after 30s"));
        try { this.ws?.close(); } catch {}
      }, 30000);

      this.ws.on("open", () => {
        console.log("[cTrader] WebSocket connected");
        this.connected = true;
        this.startHeartbeat();
        this.authenticateApp()
          .then(() => this.resolveAccountId())
          .then(() => this.authenticateAccount())
          .then(() => {
            clearTimeout(connectTimeout);
            this._connecting = false;
            this._reconnectAttempts = 0;
            console.log("[cTrader] Fully authenticated");
            this.getAccounts().catch(() => {});
            this.emit("ready");
            resolve();
          })
          .catch((err) => {
            clearTimeout(connectTimeout);
            this._connecting = false;
            reject(err);
          });
      });

      this.ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
        let buf: Buffer;
        if (Buffer.isBuffer(data)) {
          buf = data;
        } else if (data instanceof ArrayBuffer) {
          buf = Buffer.from(data);
        } else {
          buf = Buffer.concat(data);
        }
        const decoded = this.decodeFrame(buf);
        if (decoded) {
          this.handleMessage(decoded.payloadType, decoded.payload, decoded.clientMsgId);
        }
      });

      this.ws.on("close", () => {
        console.log("[cTrader] WebSocket closed");
        this.connected = false;
        this.authenticated = false;
        this.accountAuthed = false;
        this._connecting = false;
        this.emit("disconnected");
        if (!this._intentionalDisconnect) {
          this.scheduleReconnect();
        }
      });

      this.ws.on("error", (err) => {
        console.error("[cTrader] WebSocket error:", err.message);
        reportError("ctrader", `WebSocket error: ${err.message}`);
        this.emit("error", err);
        if (!this.connected) {
          clearTimeout(connectTimeout);
          this._connecting = false;
          reject(err);
        }
      });
    });
  }

  disconnect() {
    this._intentionalDisconnect = true;
    this._connecting = false;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.spotWatchdogTimer) clearInterval(this.spotWatchdogTimer);
    this.spotWatchdogTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.ws) {
      this.ws.removeAllListeners();
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.connected = false;
    this.authenticated = false;
    this.accountAuthed = false;
    this._reconnectAttempts = 0;
    console.log("[cTrader] Disconnected");
  }

  private startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (this.connected && this.ws?.readyState === WebSocket.OPEN) {
        this.sendRaw(ProtoOAPayloadType.HEARTBEAT_EVENT, {});
      }
    }, 10000);
    this.startSpotWatchdog();
  }

  // Market-closed window (no spot ticks expected — don't re-subscribe and spam).
  private isMarketClosedNow(): boolean {
    return isXauMarketClosed();
  }

  // Jitter protection: if the spot stream goes silent for >5s while the market
  // is open, proactively re-subscribe. A dropped stream used to mean zero spot
  // forever, which the live trader read as "spread too wide forever" = dead bot.
  private startSpotWatchdog() {
    if (this.spotWatchdogTimer) clearInterval(this.spotWatchdogTimer);
    this.spotWatchdogTimer = setInterval(async () => {
      if (this._intentionalDisconnect || this._resubscribeInFlight) return;
      if (!this.connected || this.ws?.readyState !== WebSocket.OPEN) return;
      if (this.subscribedSpotSymbols.size === 0) return;
      if (this.isMarketClosedNow()) return;
      const silentMs = Date.now() - this.lastSpotAt;
      if (silentMs <= 5000) return;
      this._resubscribeInFlight = true;
      console.log(`[cTrader] Spot stream silent for ${(silentMs / 1000).toFixed(1)}s — re-subscribing`);
      try {
        const symbols = Array.from(this.subscribedSpotSymbols);
        this.subscribedSpotSymbols.clear();
        for (const sid of symbols) await this.subscribeSpots(sid);
      } catch (e: any) {
        console.log(`[cTrader] Spot re-subscribe failed: ${e?.message ?? e}`);
      } finally {
        this.lastSpotAt = Date.now(); // reset window so we retry in ~5s, not instantly
        this._resubscribeInFlight = false;
      }
    }, 2500);
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this._intentionalDisconnect) return;
    this._reconnectAttempts++;
    if (this._reconnectAttempts > 5) {
      console.log(`[cTrader] Stopping internal reconnect after ${this._reconnectAttempts} attempts — relying on watchdog`);
      return;
    }
    const delay = Math.min(30000 * Math.pow(2, this._reconnectAttempts - 1), 300000);
    console.log(`[cTrader] Scheduling reconnect in ${(delay / 1000).toFixed(1)}s (attempt ${this._reconnectAttempts}/5)...`);
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      try {
        const spotSymbols = new Set(this.subscribedSpotSymbols);
        if (this.xauSymbolId > 0) spotSymbols.add(this.xauSymbolId);
        const trendbarKeys = new Set(this.subscribedTrendbarKeys);
        if (this.xauSymbolId > 0) trendbarKeys.add(`${this.xauSymbolId}:${ProtoOATrendbarPeriod.H1}`);
        this.subscribedSpotSymbols.clear();
        this.subscribedTrendbarKeys.clear();
        await this.connect();
        for (const sid of spotSymbols) await this.subscribeSpots(sid);
        for (const key of trendbarKeys) {
          const [sid, period] = key.split(":").map(Number);
          await this.subscribeTrendbars(sid, period);
        }
        if (spotSymbols.size > 0) console.log("[cTrader] Re-subscribed to spots and trendbars after reconnect");
        await this.reconcilePositions();
        console.log(`[cTrader] Reconnected successfully after ${this._reconnectAttempts} attempt(s)`);
        this._reconnectAttempts = 0;
        this.emit("reconnected");
      } catch (e: any) {
        const isRateLimit = e.message?.includes("BLOCKED_PAYLOAD_TYPE") || e.message?.includes("rate limit");
        console.error(`[cTrader] Reconnect attempt ${this._reconnectAttempts}/5 failed: ${e.message}`);
        if (isRateLimit) {
          console.log("[cTrader] Rate-limited — stopping internal reconnect, relying on watchdog");
          return;
        }
        this.scheduleReconnect();
      }
    }, delay);
  }

  private sendRaw(payloadType: number, fields: Record<string, any>, clientMsgId?: string): string {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Not connected");
    }
    const msgId = clientMsgId || `msg_${this.messageId++}`;
    const buf = this.encodeMessage(payloadType, fields, msgId);
    this.ws.send(buf);
    return msgId;
  }

  private sendAndWait(payloadType: number, fields: Record<string, any>, timeout = 10000): Promise<any> {
    return new Promise((resolve, reject) => {
      const msgId = this.sendRaw(payloadType, fields);
      const timer = setTimeout(() => {
        this.pendingCallbacks.delete(msgId);
        reject(new Error(`Timeout waiting for response to ${payloadType} (${payloadTypeToMessageName[payloadType] || "unknown"})`));
      }, timeout);

      this.pendingCallbacks.set(msgId, (resPayloadType: number, decoded: any) => {
        clearTimeout(timer);
        this.pendingCallbacks.delete(msgId);
        if (resPayloadType === ProtoOAPayloadType.OA_ERROR_RES || resPayloadType === ProtoOAPayloadType.ERROR_RES) {
          reject(new Error(`cTrader error: ${decoded?.errorCode} - ${decoded?.description}`));
        } else if (resPayloadType === ProtoOAPayloadType.ORDER_ERROR_EVENT) {
          reject(new Error(`Order rejected: ${decoded?.errorCode} - ${decoded?.description}`));
        } else {
          resolve(decoded);
        }
      });
    });
  }

  private handleMessage(payloadType: number, payload: any, clientMsgId: string) {
    if (clientMsgId && this.pendingCallbacks.has(clientMsgId)) {
      this.pendingCallbacks.get(clientMsgId)!(payloadType, payload);
      return;
    }

    switch (payloadType) {
      case ProtoOAPayloadType.HEARTBEAT_EVENT:
        break;

      case ProtoOAPayloadType.SPOT_EVENT:
        this.handleSpotEvent(payload);
        break;

      case ProtoOAPayloadType.EXECUTION_EVENT:
        this.handleExecutionEvent(payload);
        break;

      case ProtoOAPayloadType.ORDER_ERROR_EVENT:
        console.error("[cTrader] Order error:", payload?.errorCode, payload?.description);
        reportError("ctrader", `Order error: ${payload?.errorCode} ${payload?.description || ""}`);
        this.emit("orderError", payload);
        break;

      case ProtoOAPayloadType.OA_ERROR_RES:
      case ProtoOAPayloadType.ERROR_RES: {
        const errCode = payload?.errorCode || "";
        const errDesc = payload?.description || "";
        const isHarmless = errCode === "UNSUPPORTED_MESSAGE" || errDesc.includes("UNSUPPORTED_MESSAGE");
        if (isHarmless) {
          console.warn("[cTrader] Ignoring unsupported message:", errDesc);
        } else {
          console.error("[cTrader] Error:", errCode, errDesc);
          reportError("ctrader", `API error: ${errCode} ${errDesc}`);
        }
        this.emit("apiError", payload);
        break;
      }

      case ProtoOAPayloadType.TRENDBAR_EVENT:
        this.emit("trendbar", payload);
        break;

      default:
        break;
    }
  }

  private spotLogCount = 0;

  private spotDigitsCalibrated = false;

  get spotsSubscribed() { return this.subscribedSpotSymbols.size > 0; }

  private handleSpotEvent(payload: any) {
    if (!payload) return;
    this.emit("spotRaw", payload); // raw multi-symbol tap (market scanner)
    const sid = Number(payload.symbolId) || this.xauSymbolId || 0;
    let raw = this.lastRawBySymbol.get(sid);
    if (!raw) { raw = { bid: 0, ask: 0 }; this.lastRawBySymbol.set(sid, raw); }
    if (payload.bid && payload.bid > 0) raw.bid = payload.bid;
    if (payload.ask && payload.ask > 0) raw.ask = payload.ask;
    const rawBid = raw.bid;
    const rawAsk = raw.ask;

    // Auto-calibrate this symbol's spot wire scale against its plausible
    // native price band (gold's historical 1000–15000 band by default). The
    // spot scale is NOT the price digits — see SymbolMeta.
    const meta = this.symbolMetaById.get(sid);
    const isPrimary = sid === this.xauSymbolId;
    const calibrated = meta ? meta.spotCalibrated : this.spotDigitsCalibrated;
    if (!calibrated && rawBid > 0) {
      const band = meta?.priceBand ?? { min: 1000, max: 15000 };
      for (let d = 0; d <= 10; d++) {
        const testPrice = rawBid / Math.pow(10, d);
        if (testPrice >= band.min && testPrice <= band.max) {
          const prev = meta ? meta.spotScaleDigits : this.spotScaleDigits;
          if (d !== prev) {
            console.log(`[cTrader] Auto-calibrated spot scale digits for symbol ${sid}: ${prev} → ${d} (test price=${testPrice.toFixed(4)})`);
          }
          if (meta) meta.spotScaleDigits = d;
          if (isPrimary || !meta) this.spotScaleDigits = d;
          break;
        }
      }
      if (meta) meta.spotCalibrated = true;
      if (isPrimary || !meta) this.spotDigitsCalibrated = true;
    }

    if (rawBid === 0 && rawAsk === 0) return;

    const scale = meta ? meta.spotScaleDigits : this.spotScaleDigits;
    const pipFactor = Math.pow(10, scale);
    const spot: SpotPrice = {
      symbolId: sid,
      bid: rawBid / pipFactor,
      ask: rawAsk / pipFactor,
      timestamp: Date.now(),
    };
    if (this.spotLogCount < 5) {
      console.log(`[cTrader] Spot tick #${this.spotLogCount + 1}: symbol=${sid} rawBid=${rawBid} rawAsk=${rawAsk} scaleDigits=${scale} priceDigits=${meta?.digits ?? this.xauDigits} pipFactor=${pipFactor} → bid=${spot.bid.toFixed(4)} ask=${spot.ask.toFixed(4)}`);
      this.spotLogCount++;
    }
    // The primary-only "spot" event drives live-trader price state and order
    // management. Secondary subscriptions remain available through spotRaw
    // for read-only consumers such as the dashboard watchlist, but must never
    // make V16 inspect an FX/index quote as if it were Gold.
    if (isPrimary || this.xauSymbolId === 0) {
      this.lastSpot = spot;
      this.lastSpotAt = Date.now();
      this.emit("spot", spot);
    }
  }

  private handleExecutionEvent(payload: any) {
    if (!payload) return;
    console.log("[cTrader] Execution event type:", payload.executionType, payload.errorCode ? `error: ${payload.errorCode}` : "");

    if (payload.position) {
      const pos = payload.position;
      const status = pos.positionStatus;
      if (status === 1) {
        this.positions.set(pos.positionId, {
          positionId: pos.positionId,
          symbolId: pos.tradeData?.symbolId || 0,
          tradeSide: pos.tradeData?.tradeSide || 0,
          label: pos.tradeData?.label || undefined,
          volume: pos.tradeData?.volume || 0,
          entryPrice: pos.price || 0,
          stopLoss: pos.stopLoss || undefined,
          takeProfit: pos.takeProfit || undefined,
          unrealizedPnl: 0,
          openTimestamp: pos.tradeData?.openTimestamp || Date.now(),
        });
      } else if (status === 2) {
        this.positions.delete(pos.positionId);
      }
    }
    if (payload.order) {
      const order = payload.order;
      const orderId = Number(order.orderId);
      if (Number.isFinite(orderId) && orderId > 0) {
        // Open/accepted pending orders are kept for demo-limit reconciliation.
        // Terminal order events do not need a second cancel attempt.
        if (order.orderStatus === 1 || order.orderStatus === 2) {
          this.orders.set(orderId, this.toPendingOrder(order));
        } else if (order.orderStatus != null) {
          this.orders.delete(orderId);
        }
      }
    }

    this.emit("execution", payload);
  }

  private async authenticateApp(): Promise<void> {
    console.log("[cTrader] Authenticating application...");
    await this.sendAndWait(ProtoOAPayloadType.APPLICATION_AUTH_REQ, {
      clientId: this.config.clientId,
      clientSecret: this.config.clientSecret,
    });
    this.authenticated = true;
    console.log("[cTrader] App authenticated");
  }

  /**
   * cTrader's visible account number (e.g. 10085512) is NOT the API's
   * ctidTraderAccountId (e.g. 47929967). If the configured accountId is
   * actually the visible number (traderLogin), resolve it to the API ID
   * here — account auth with the visible number fails with
   * CH_CTID_TRADER_ACCOUNT_NOT_FOUND.
   */
  private async resolveAccountId(): Promise<void> {
    try {
      const accounts = await this.getAccounts();
      if (!accounts.length) return;
      const byApiId = accounts.find((a: any) => String(a.ctidTraderAccountId) === String(this.config.accountId));
      if (byApiId) return; // already the correct API ID
      const byLogin = accounts.find((a: any) => String(a.traderLogin) === String(this.config.accountId));
      if (byLogin) {
        console.log(`[cTrader] Resolved visible account number ${this.config.accountId} → API ctidTraderAccountId ${byLogin.ctidTraderAccountId}`);
        this.config.accountId = Number(byLogin.ctidTraderAccountId);
        return;
      }
      console.warn(`[cTrader] Configured accountId ${this.config.accountId} matches neither a ctidTraderAccountId nor a traderLogin under this token. Available: ${accounts.map((a: any) => `${a.traderLogin}→${a.ctidTraderAccountId}`).join(", ")}`);
    } catch (err: any) {
      // Non-fatal: fall through to account auth, which will surface the real error.
      console.warn(`[cTrader] Account-ID resolution failed (continuing with configured id): ${err.message}`);
    }
  }

  private async authenticateAccount(): Promise<void> {
    console.log("[cTrader] Authenticating account...");
    await new Promise(resolve => setTimeout(resolve, 500));
    await this.sendAndWait(ProtoOAPayloadType.ACCOUNT_AUTH_REQ, {
      ctidTraderAccountId: this.config.accountId,
      accessToken: this.config.accessToken,
    }, 15000);
    this.accountAuthed = true;
    console.log("[cTrader] Account authenticated:", this.config.accountId);
  }

  async getAccounts(): Promise<any[]> {
    const res = await this.sendAndWait(ProtoOAPayloadType.GET_ACCOUNTS_BY_TOKEN_REQ, {
      accessToken: this.config.accessToken,
    });
    const accounts = res?.ctidTraderAccount || [];
    this._cachedAccounts = accounts;
    const match = accounts.find((a: any) => String(a.ctidTraderAccountId) === String(this.config.accountId));
    if (match?.traderLogin) {
      this._traderLogin = String(match.traderLogin);
      console.log(`[cTrader] TraderLogin for account ${this.config.accountId}: ${this._traderLogin}`);
    }
    console.log(`[cTrader] GetAccounts: found ${accounts.length} accounts`);
    return accounts;
  }

  /**
   * Validate the configured account exists under this login and its balance
   * falls within the expected range for the target account type.
   * Returns the validated account info if safe, or throws if unsafe.
   */
  async validateAccount(expectedBalanceMin = 80000, expectedBalanceMax = 120000): Promise<any> {
    if (!this.isConnected) throw new Error("Not connected — cannot validate account");
    const accounts = await this.getAccounts();
    const match = accounts.find((a: any) => String(a.ctidTraderAccountId) === String(this.config.accountId));
    if (!match) {
      const ids = accounts.map((a: any) => a.ctidTraderAccountId).join(", ");
      const msg = `ACCOUNT VALIDATION FAILED: configured account ${this.config.accountId} NOT FOUND under this login. Available accounts: ${ids || "none"}. Trading is BLOCKED to prevent cross-account execution.`;
      console.error(`[cTrader] ${msg}`);
      this.emit("accountValidationFailed", { reason: "account_not_found", configuredId: this.config.accountId, availableIds: ids });
      throw new Error(msg);
    }
    const traderInfo = await this.getTraderInfo();
    const balance = this._balance ?? 0;
    const traderLogin = this._traderLogin ?? "unknown";
    if (balance < expectedBalanceMin || balance > expectedBalanceMax) {
      const msg = `ACCOUNT VALIDATION FAILED: account ${this.config.accountId} (login ${traderLogin}) has balance $${balance.toFixed(2)}, outside expected range $${expectedBalanceMin} – $${expectedBalanceMax}. This is NOT the target FTMO $100K account. Trading is BLOCKED to prevent losses on the wrong account.`;
      console.error(`[cTrader] ${msg}`);
      this.emit("accountValidationFailed", { reason: "balance_out_of_range", configuredId: this.config.accountId, balance, expectedMin: expectedBalanceMin, expectedMax: expectedBalanceMax });
      throw new Error(msg);
    }
    this._validatedAccount = {
      ctidTraderAccountId: this.config.accountId,
      traderLogin,
      balance,
      validatedAt: Date.now(),
    };
    console.log(`[cTrader] Account VALIDATED: ${this.config.accountId} (login ${traderLogin}) balance=$${balance.toFixed(2)} — safe to trade`);
    return { ctidTraderAccountId: this.config.accountId, traderLogin, balance };
  }

  private _assertAccountTrusted() {
    if (!this._validatedAccount) {
      throw new Error("Account not validated — call validateAccount() before any trading operation.");
    }
    if (this._validatedAccount.ctidTraderAccountId !== this.config.accountId) {
      throw new Error(`Account trust mismatch: validated=${this._validatedAccount.ctidTraderAccountId}, current=${this.config.accountId}. Trading BLOCKED.`);
    }
  }

  async getTraderInfo(): Promise<any> {
    const res = await this.sendAndWait(ProtoOAPayloadType.TRADER_REQ, {
      ctidTraderAccountId: this.config.accountId,
    });
    const trader = res?.trader;
    if (trader?.balance != null) {
      this._balance = trader.balance / 100;
    }
    if (trader?.leverageInCents != null) {
      this._leverage = trader.leverageInCents / 100;
    }
    return trader;
  }

  async refreshBalance(): Promise<number | null> {
    await this.getTraderInfo();
    return this._balance;
  }

  async reconcilePositions(): Promise<any> {
    this._assertAccountTrusted();
    const res = await this.sendAndWait(ProtoOAPayloadType.RECONCILE_REQ, {
      ctidTraderAccountId: this.config.accountId,
    });
    const positions = res?.position || [];
    const orders = res?.order || [];
    this.positions.clear();
    this.orders.clear();
    for (const pos of positions) {
      if (pos.positionStatus === 1) {
        this.positions.set(pos.positionId, {
          positionId: pos.positionId,
          symbolId: pos.tradeData?.symbolId || 0,
          tradeSide: pos.tradeData?.tradeSide || 0,
          label: pos.tradeData?.label || undefined,
          volume: pos.tradeData?.volume || 0,
          entryPrice: pos.price || 0,
          stopLoss: pos.stopLoss || undefined,
          takeProfit: pos.takeProfit || undefined,
          unrealizedPnl: 0,
          openTimestamp: pos.tradeData?.openTimestamp || Date.now(),
        });
      }
    }
    for (const order of orders) {
      const parsed = this.toPendingOrder(order);
      if (parsed.orderId > 0) this.orders.set(parsed.orderId, parsed);
    }
    return { positions, orders };
  }

  private toPendingOrder(order: any): PendingOrder {
    return {
      orderId: Number(order?.orderId) || 0,
      symbolId: Number(order?.tradeData?.symbolId) || 0,
      tradeSide: Number(order?.tradeData?.tradeSide) || 0,
      label: order?.tradeData?.label || order?.clientOrderId || undefined,
      volume: Number(order?.tradeData?.volume) || 0,
      limitPrice: order?.limitPrice || order?.executionPrice || undefined,
      stopLoss: order?.stopLoss || undefined,
      takeProfit: order?.takeProfit || undefined,
      expirationTimestamp: order?.expirationTimestamp ? Number(order.expirationTimestamp) : undefined,
      orderStatus: order?.orderStatus != null ? Number(order.orderStatus) : undefined,
    };
  }

  async findXAUUSDSymbol(): Promise<number> {
    // Back-compat wrapper — gold is still the default primary symbol.
    const meta = await this.resolveSymbol("XAUUSD", ["XAU/USD"], { min: 1000, max: 15000 });
    return meta.symbolId;
  }

  // ── Multi-symbol support (market scanner) ──────────────────────────────
  // List every symbol tradable on this account (light records: id + name).
  async listAllSymbols(): Promise<{ symbolId: number; symbolName: string; description?: string }[]> {
    const res = await this.sendAndWait(ProtoOAPayloadType.SYMBOLS_LIST_REQ, {
      ctidTraderAccountId: this.config.accountId,
    });
    return (res?.symbol || []).map((s: any) => ({
      symbolId: Number(s.symbolId),
      symbolName: s.symbolName,
      description: s.description,
    }));
  }

  // Download historical trendbars for ANY symbol. Returns plain candles with
  // prices decoded at the standard 1e5 relative-price scale. Chunks the range
  // to respect cTrader's max-period-per-request limits and paces requests.
  async getHistoricalTrendbars(
    symbolId: number,
    period: ProtoOATrendbarPeriod,
    fromMs: number,
    toMs: number,
  ): Promise<{ timestamp: string; open: number; high: number; low: number; close: number; volume: number }[]> {
    // Max span per request by period bucket (official API limits, kept conservative).
    const maxSpanMs =
      period <= ProtoOATrendbarPeriod.M5 ? 3 * 24 * 3600 * 1000 :        // ≤M5: 3 days
      period <= ProtoOATrendbarPeriod.H1 ? 60 * 24 * 3600 * 1000 :       // M10–H1: 60 days
      300 * 24 * 3600 * 1000;                                            // H4/D1: 300 days
    // Our ProtoOATrendbarPeriod enum stores MINUTES (used for live subscribe),
    // but the historical API expects the official wire enum: M1=1..M5=5,
    // M10=6, M15=7, M30=8, H1=9, H4=10, H12=11, D1=12, W1=13, MN1=14.
    const wirePeriod = ({ 1: 1, 5: 5, 15: 7, 30: 8, 60: 9, 240: 10, 1440: 12 } as Record<number, number>)[period];
    if (!wirePeriod) throw new Error(`Unsupported trendbar period: ${period} minutes`);
    const SCALE = 100000;
    const out: { timestamp: string; open: number; high: number; low: number; close: number; volume: number }[] = [];
    let cursor = fromMs;
    while (cursor < toMs) {
      const chunkEnd = Math.min(cursor + maxSpanMs, toMs);
      const res = await this.sendAndWait(ProtoOAPayloadType.GET_TRENDBARS_REQ, {
        ctidTraderAccountId: this.config.accountId,
        fromTimestamp: cursor,
        toTimestamp: chunkEnd,
        period: wirePeriod,
        symbolId,
      }, 30000);
      for (const tb of res?.trendbar || []) {
        const low = Number(tb.low) / SCALE;
        const open = low + Number(tb.deltaOpen ?? 0) / SCALE;
        const close = low + Number(tb.deltaClose ?? 0) / SCALE;
        const high = low + Number(tb.deltaHigh ?? 0) / SCALE;
        const tsMin = Number(tb.utcTimestampInMinutes ?? 0);
        if (!tsMin || low <= 0) continue;
        out.push({
          timestamp: new Date(tsMin * 60000).toISOString(),
          open, high, low, close,
          volume: Number(tb.volume ?? 0),
        });
      }
      cursor = chunkEnd;
      await new Promise(r => setTimeout(r, 350)); // pace: well under 5 req/s historical limit
    }
    // de-dup on timestamp (chunk boundaries can overlap) and sort ascending
    const seen = new Set<string>();
    return out
      .filter(c => (seen.has(c.timestamp) ? false : (seen.add(c.timestamp), true)))
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }

  // Sample live bid/ask spreads for several symbols at once (scanner use only;
  // does not touch the single-symbol live subscription guards). Spot events
  // carry prices at the fixed 1e5 scale. Returns median spread in price units.
  async sampleSpreads(symbolIds: number[], durationMs = 15000): Promise<Record<number, { samples: number; medianSpread: number; lastBid: number }>> {
    const buf = new Map<number, { spreads: number[]; lastBid: number }>();
    const onSpot = (p: any) => {
      const sid = Number(p?.symbolId || 0);
      if (!symbolIds.includes(sid)) return;
      const bid = Number(p?.bid || 0), ask = Number(p?.ask || 0);
      if (bid <= 0 || ask <= 0 || ask < bid) return;
      const e = buf.get(sid) || { spreads: [], lastBid: 0 };
      e.spreads.push((ask - bid) / 100000);
      e.lastBid = bid / 100000;
      buf.set(sid, e);
    };
    this.on("spotRaw", onSpot);
    try {
      await this.sendAndWait(ProtoOAPayloadType.SUBSCRIBE_SPOTS_REQ, {
        ctidTraderAccountId: this.config.accountId,
        symbolId: symbolIds,
      });
      await new Promise(r => setTimeout(r, durationMs));
    } finally {
      this.off("spotRaw", onSpot);
    }
    const out: Record<number, { samples: number; medianSpread: number; lastBid: number }> = {};
    for (const sid of symbolIds) {
      const e = buf.get(sid);
      if (!e || e.spreads.length === 0) { out[sid] = { samples: 0, medianSpread: 0, lastBid: 0 }; continue; }
      const sorted = [...e.spreads].sort((a, b) => a - b);
      out[sid] = { samples: sorted.length, medianSpread: sorted[Math.floor(sorted.length / 2)], lastBid: e.lastBid };
    }
    return out;
  }

  async subscribeSpots(symbolId: number): Promise<void> {
    if (this.subscribedSpotSymbols.has(symbolId)) {
      console.log(`[cTrader] Spots already subscribed for symbol ${symbolId}, skipping`);
      return;
    }
    await this.sendAndWait(ProtoOAPayloadType.SUBSCRIBE_SPOTS_REQ, {
      ctidTraderAccountId: this.config.accountId,
      symbolId: [symbolId],
    });
    this.subscribedSpotSymbols.add(symbolId);
    this.lastSpotAt = Date.now();
    console.log(`[cTrader] Subscribed to spots for symbol ${symbolId}`);
  }

  async subscribeTrendbars(symbolId: number, period: ProtoOATrendbarPeriod): Promise<void> {
    const key = `${symbolId}:${period}`;
    if (this.subscribedTrendbarKeys.has(key)) {
      console.log(`[cTrader] Trendbars already subscribed for symbol ${symbolId} period=${period}, skipping`);
      return;
    }
    this.sendRaw(ProtoOAPayloadType.SUBSCRIBE_LIVE_TRENDBAR_REQ, {
      ctidTraderAccountId: this.config.accountId,
      symbolId,
      period,
    });
    this.subscribedTrendbarKeys.add(key);
    console.log(`[cTrader] Subscribed to trendbars period=${period} for symbol ${symbolId}`);
  }

  async placeMarketOrder(signal: TradeSignal): Promise<any> {
    this._assertAccountTrusted();
    const fields: any = {
      ctidTraderAccountId: this.config.accountId,
      symbolId: signal.symbolId,
      orderType: ProtoOAOrderType.MARKET,
      tradeSide: signal.side === "buy" ? ProtoOATradeSide.BUY : ProtoOATradeSide.SELL,
      volume: signal.volume,
      label: signal.label,
    };

    // Prefer the live spot quote. If the spot stream is momentarily down, fall
    // back to the reference price the signal's SL/TP were computed from — NOT a
    // synthetic placeholder, which would distort the relative SL/TP distances.
    const refPrice = signal.entryPrice && signal.entryPrice > 0 ? signal.entryPrice : 0;
    const currentPrice = signal.side === "buy"
      ? (this.lastSpot?.ask || refPrice)
      : (this.lastSpot?.bid || refPrice);
    if (!currentPrice || currentPrice <= 0) {
      const msg = "No reference price available (spot stream down and signal has no entryPrice) — refusing to place order to avoid malformed SL/TP";
      console.error(`[cTrader] ${msg}`);
      throw new Error(msg);
    }

    // Symbol-aware precision: use the ORDER's symbol digits (falling back to
    // the primary symbol's), never gold's hardcoded 2-digit assumptions.
    const orderDigits = this.symbolMetaById.get(signal.symbolId)?.digits ?? this.xauDigits ?? 2;
    const minDistance = Math.pow(10, -orderDigits);

    if (signal.stopLoss > 0) {
      const slDistance = Math.abs(currentPrice - signal.stopLoss);
      if (slDistance < minDistance || isNaN(slDistance)) {
        const msg = `Invalid stop loss: SL=$${signal.stopLoss} price=$${currentPrice} distance=$${slDistance} — stop too close or NaN`;
        console.error(`[cTrader] ${msg}`);
        throw new Error(msg);
      }
      if (signal.side === "buy" && signal.stopLoss >= currentPrice) {
        const msg = `Invalid stop loss for BUY: SL=$${signal.stopLoss} must be below price $${currentPrice}`;
        console.error(`[cTrader] ${msg}`);
        throw new Error(msg);
      }
      if (signal.side === "sell" && signal.stopLoss <= currentPrice) {
        const msg = `Invalid stop loss for SELL: SL=$${signal.stopLoss} must be above price $${currentPrice}`;
        console.error(`[cTrader] ${msg}`);
        throw new Error(msg);
      }
      const relStep = Math.pow(10, Math.max(0, 5 - orderDigits));
      fields.relativeStopLoss = Math.max(relStep, Math.round((slDistance * 100000) / relStep) * relStep);
    }
    if (signal.takeProfit > 0) {
      const tpDistance = Math.abs(signal.takeProfit - currentPrice);
      if (tpDistance < minDistance || isNaN(tpDistance)) {
        const msg = `Invalid take profit: TP=$${signal.takeProfit} price=$${currentPrice} distance=$${tpDistance} — TP too close or NaN`;
        console.error(`[cTrader] ${msg}`);
        throw new Error(msg);
      }
      if (signal.side === "buy" && signal.takeProfit <= currentPrice) {
        const msg = `Invalid take profit for BUY: TP=$${signal.takeProfit} must be above price $${currentPrice}`;
        console.error(`[cTrader] ${msg}`);
        throw new Error(msg);
      }
      if (signal.side === "sell" && signal.takeProfit >= currentPrice) {
        const msg = `Invalid take profit for SELL: TP=$${signal.takeProfit} must be below price $${currentPrice}`;
        console.error(`[cTrader] ${msg}`);
        throw new Error(msg);
      }
      const relStepTp = Math.pow(10, Math.max(0, 5 - orderDigits));
      fields.relativeTakeProfit = Math.max(relStepTp, Math.round((tpDistance * 100000) / relStepTp) * relStepTp);
    }

    console.log(`[cTrader] Placing ${signal.side} order: vol=${signal.volume} SL=$${signal.stopLoss} (rel=${fields.relativeStopLoss} units, dist=$${(fields.relativeStopLoss/100000).toFixed(2)}) TP=$${signal.takeProfit} (rel=${fields.relativeTakeProfit} units, dist=$${(fields.relativeTakeProfit/100000).toFixed(2)}) price=$${currentPrice}`);

    return new Promise((resolve, reject) => {
      let settled = false;

      const onOrderError = (payload: any) => {
        if (settled) return;
        settled = true;
        this.removeListener("orderError", onOrderError);
        clearTimeout(fallbackTimer);
        const msg = `Order rejected: ${payload?.errorCode} - ${payload?.description}`;
        console.error("[cTrader]", msg);
        reject(new Error(msg));
      };

      this.on("orderError", onOrderError);

      const fallbackTimer = setTimeout(() => {
        this.removeListener("orderError", onOrderError);
      }, 16000);

      this.sendAndWait(ProtoOAPayloadType.NEW_ORDER_REQ, fields, 15000)
        .then((res) => {
          if (settled) return;
          settled = true;
          this.removeListener("orderError", onOrderError);
          clearTimeout(fallbackTimer);
          console.log("[cTrader] Order result received:", JSON.stringify(res).substring(0, 500));
          resolve(res);
        })
        .catch((err) => {
          if (settled) return;
          settled = true;
          this.removeListener("orderError", onOrderError);
          clearTimeout(fallbackTimer);
          console.error("[cTrader] Order REJECTED:", err.message || JSON.stringify(err));
          reject(err);
        });
    });
  }

  /**
   * Place a broker-native pending LIMIT order. This method is intentionally
   * separate from placeMarketOrder: pending orders use absolute SL/TP fields
   * and an explicit expiry, while market orders use relative protection.
   * Callers must enforce their own research/demo isolation boundary.
   */
  async placeLimitOrder(signal: TradeSignal, limitPrice: number, expirationTimestamp: number): Promise<any> {
    // This primitive exists solely for the isolated demo research boundary.
    // Keep the restriction at the broker sink too, so a future caller cannot
    // accidentally reuse the method on the primary/live client.
    if (this.config.isLive) {
      throw new Error("Research limit orders are blocked on live cTrader accounts.");
    }
    this._assertAccountTrusted();
    const orderDigits = this.symbolMetaById.get(signal.symbolId)?.digits ?? this.xauDigits ?? 2;
    const minDistance = Math.pow(10, -orderDigits);
    if (!Number.isFinite(limitPrice) || limitPrice <= 0) throw new Error(`Invalid limit price: ${limitPrice}`);
    if (!Number.isFinite(expirationTimestamp) || expirationTimestamp <= Date.now()) {
      throw new Error("Limit order expiry must be a future timestamp.");
    }
    if (!Number.isFinite(signal.volume) || signal.volume <= 0) throw new Error(`Invalid limit volume: ${signal.volume}`);
    if (!Number.isFinite(signal.stopLoss) || !Number.isFinite(signal.takeProfit)) {
      throw new Error("Limit order requires finite protective stop and target.");
    }
    if (signal.side === "buy" && (signal.stopLoss >= limitPrice || signal.takeProfit <= limitPrice)) {
      throw new Error("Invalid BUY limit protection geometry.");
    }
    if (signal.side === "sell" && (signal.stopLoss <= limitPrice || signal.takeProfit >= limitPrice)) {
      throw new Error("Invalid SELL limit protection geometry.");
    }
    if (Math.abs(limitPrice - signal.stopLoss) < minDistance || Math.abs(signal.takeProfit - limitPrice) < minDistance) {
      throw new Error("Limit order protection is too close for the broker's price precision.");
    }

    const fields = {
      ctidTraderAccountId: this.config.accountId,
      symbolId: signal.symbolId,
      orderType: ProtoOAOrderType.LIMIT,
      tradeSide: signal.side === "buy" ? ProtoOATradeSide.BUY : ProtoOATradeSide.SELL,
      volume: signal.volume,
      limitPrice,
      timeInForce: 1, // GOOD_TILL_DATE
      expirationTimestamp,
      stopLoss: signal.stopLoss,
      takeProfit: signal.takeProfit,
      label: signal.label,
      comment: "isolated-demo-round-limit",
    };
    console.log(`[cTrader] Placing DEMO LIMIT ${signal.side}: level=$${limitPrice} SL=$${signal.stopLoss} TP=$${signal.takeProfit} expires=${new Date(expirationTimestamp).toISOString()} label=${signal.label}`);
    return this.sendAndWait(ProtoOAPayloadType.NEW_ORDER_REQ, fields, 15000);
  }

  async cancelOrder(orderId: number): Promise<any> {
    this._assertAccountTrusted();
    if (!Number.isFinite(orderId) || orderId <= 0) throw new Error(`Invalid pending order ID: ${orderId}`);
    console.log(`[cTrader] Cancelling pending order ${orderId}`);
    return this.sendAndWait(ProtoOAPayloadType.CANCEL_ORDER_REQ, {
      ctidTraderAccountId: this.config.accountId,
      orderId,
    }, 15000);
  }

  async closePosition(positionId: number, volume: number): Promise<any> {
    this._assertAccountTrusted();
    const res = await this.sendAndWait(ProtoOAPayloadType.CLOSE_POSITION_REQ, {
      ctidTraderAccountId: this.config.accountId,
      positionId,
      volume,
    });
    return res;
  }

  private _dealHistorySupported = true;

  public async getDealHistory(fromTimestamp?: number, maxRows = 500): Promise<any[]> {
    if (!this.isConnected || !this._dealHistorySupported) return [];
    this._assertAccountTrusted();
    const now = Date.now();
    const from = fromTimestamp || (now - 365 * 24 * 60 * 60 * 1000);
    try {
      const res = await this.sendAndWait(ProtoOAPayloadType.DEAL_LIST_REQ, {
        ctidTraderAccountId: this.config.accountId,
        fromTimestamp: from,
        toTimestamp: now,
        maxRows,
      }, 15000);
      const deals = res?.deal || [];
      return deals.map((d: any) => ({
        dealId: d.dealId,
        positionId: d.positionId,
        orderId: d.orderId,
        volume: d.volume || d.filledVolume || 0,
        executionPrice: d.executionPrice || 0,
        tradeSide: d.tradeSide,
        dealStatus: d.dealStatus,
        commission: (d.commission || 0) / 100,
        executionTimestamp: d.executionTimestamp,
        closePositionDetail: d.closePositionDetail ? {
          entryPrice: d.closePositionDetail.entryPrice || 0,
          profit: (d.closePositionDetail.profit || 0) / 100,
          swap: (d.closePositionDetail.swap || 0) / 100,
          commission: (d.closePositionDetail.commission || 0) / 100,
          balance: (d.closePositionDetail.balance || 0) / 100,
          closedVolume: d.closePositionDetail.closedVolume || 0,
        } : null,
      }));
    } catch (err: any) {
      if (err.message?.includes("UNSUPPORTED_MESSAGE") || err.message?.includes("Unsupported payloadType")) {
        console.warn("[cTrader] Deal history not supported on this server — disabling future requests");
        this._dealHistorySupported = false;
      } else {
        console.error("[cTrader] getDealHistory error:", err.message);
      }
      return [];
    }
  }

  async amendPositionSLTP(positionId: number, stopLoss?: number, takeProfit?: number): Promise<any> {
    this._assertAccountTrusted();
    const fields: any = {
      ctidTraderAccountId: this.config.accountId,
      positionId,
    };
    if (stopLoss !== undefined) {
      if (isNaN(stopLoss) || stopLoss <= 0) {
        throw new Error(`Invalid SL for amend: ${stopLoss}`);
      }
      fields.stopLoss = stopLoss;
    }
    if (takeProfit !== undefined) {
      if (isNaN(takeProfit) || takeProfit <= 0) {
        throw new Error(`Invalid TP for amend: ${takeProfit}`);
      }
      fields.takeProfit = takeProfit;
    }
    console.log(`[cTrader] Amending position ${positionId}: SL=${stopLoss ?? 'unchanged'} TP=${takeProfit ?? 'unchanged'}`);

    const res = await this.sendAndWait(ProtoOAPayloadType.AMEND_POSITION_SLTP_REQ, fields);
    return res;
  }

  getStatus(): {
    connected: boolean;
    authenticated: boolean;
    accountAuthed: boolean;
    positions: Position[];
    lastSpot: SpotPrice | null;
    symbolId: number;
    balance: number | null;
    leverage: number | null;
  } {
    return {
      connected: this.connected,
      authenticated: this.authenticated,
      accountAuthed: this.accountAuthed,
      positions: this.currentPositions,
      lastSpot: this.lastSpot,
      symbolId: this.xauSymbolId,
      balance: this._balance,
      leverage: this._leverage,
    };
  }

  // Full symbol details (digits, volumes, contract size, commission, swap)
  // for one or more symbols — used by the market scanner to price REAL costs.
  async getSymbolDetails(symbolIds: number[]): Promise<any[]> {
    const res = await this.sendAndWait(ProtoOAPayloadType.SYMBOL_BY_ID_REQ, {
      ctidTraderAccountId: this.config.accountId,
      symbolId: symbolIds,
    });
    return (res?.symbol || []).map((s: any) => ({
      symbolId: Number(s.symbolId),
      digits: Number(s.digits ?? 0),
      pipPosition: Number(s.pipPosition ?? 0),
      swapLong: s.swapLong != null ? Number(s.swapLong) : null,
      swapShort: s.swapShort != null ? Number(s.swapShort) : null,
      minVolume: s.minVolume != null ? Number(s.minVolume) : null,   // units × 100
      stepVolume: s.stepVolume != null ? Number(s.stepVolume) : null,
      lotSize: s.lotSize != null ? Number(s.lotSize) : null,         // contract size × 100
      preciseTradingCommissionRate: s.preciseTradingCommissionRate != null ? Number(s.preciseTradingCommissionRate) : null,
      preciseMinCommission: s.preciseMinCommission != null ? Number(s.preciseMinCommission) : null,
    }));
  }

  private symbolMetaById = new Map<number, SymbolMeta>();

  getSymbolMeta(symbolId: number): SymbolMeta | null { return this.symbolMetaById.get(symbolId) ?? null; }

  private subscribedSpotSymbols = new Set<number>();

  private subscribedTrendbarKeys = new Set<string>();

  // Per-symbol last raw bid/ask (cTrader spot events can carry only one side)
  private lastRawBySymbol = new Map<number, { bid: number; ask: number }>();

  /**
   * Resolve a broker symbol by name (exact, then aliases, then a stripped
   * case-insensitive match), fetch its real trading metadata (digits,
   * pipPosition, lotSize, min/step volume) via SYMBOL_BY_ID, and set it as
   * the PRIMARY traded symbol. Do NOT assume gold's 2-digit price precision
   * or 5-digit spot scale for any other market — both come from the broker /
   * calibration per symbol.
   */
  async resolveSymbol(
    name: string,
    aliases: string[] = [],
    priceBand?: { min: number; max: number }
  ): Promise<SymbolMeta> {
    const res = await this.sendAndWait(ProtoOAPayloadType.SYMBOLS_LIST_REQ, {
      ctidTraderAccountId: this.config.accountId,
    });
    const symbols = res?.symbol || [];
    console.log(`[cTrader] Symbols list: ${symbols.length} available (resolving ${name})`);
    const strip = (s: string) => (s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const want = strip(name);
    let foundSymbol: any = symbols.find((s: any) => s.symbolName === name);
    for (const alias of aliases) {
      if (foundSymbol) break;
      foundSymbol = symbols.find((s: any) => s.symbolName === alias);
    }
    if (!foundSymbol) foundSymbol = symbols.find((s: any) => strip(s.symbolName) === want);
    if (!foundSymbol) {
      const aliasSet = new Set([want, ...aliases.map(strip)]);
      foundSymbol = symbols.find((s: any) => aliasSet.has(strip(s.symbolName)));
    }
    if (!foundSymbol) {
      const near = symbols.filter((s: any) => strip(s.symbolName).includes(want.slice(0, 3)));
      throw new Error(`${name} symbol not found on this account. Near matches: ` +
        (near.length > 0 ? near.slice(0, 10).map((s: any) => s.symbolName).join(", ") : "none"));
    }

    const meta: SymbolMeta = {
      symbolId: Number(foundSymbol.symbolId),
      name: foundSymbol.symbolName || name,
      digits: 2,
      pipPosition: 0,
      lotSize: 0,
      minVolume: 0,
      stepVolume: 0,
      maxVolume: 0,
      spotScaleDigits: 5,
      spotCalibrated: false,
      priceBand,
    };

    try {
      const detailRes = await this.sendAndWait(ProtoOAPayloadType.SYMBOL_BY_ID_REQ, {
        ctidTraderAccountId: this.config.accountId,
        symbolId: [foundSymbol.symbolId],
      });
      const d = detailRes?.symbol?.[0];
      // digits=0 is valid (whole-point index like US30), so use explicit null
      // check rather than truthiness — `if (d?.digits)` would skip 0 (falsy).
      if (d != null && d.digits != null) {
        meta.digits = Number(d.digits);
        meta.pipPosition = Number(d.pipPosition ?? 0);
        meta.lotSize = Number(d.lotSize ?? 0);
        meta.minVolume = Number(d.minVolume ?? 0);
        meta.stepVolume = Number(d.stepVolume ?? 0);
        meta.maxVolume = Number(d.maxVolume ?? 0);
        console.log(`[cTrader] ${meta.name} details: digits=${meta.digits} pipPosition=${meta.pipPosition} lotSize=${meta.lotSize} minVolume=${meta.minVolume} stepVolume=${meta.stepVolume}`);
      } else {
        console.log(`[cTrader] Could not get symbol details for ${meta.name}, using defaults. Detail response:`, JSON.stringify(detailRes).substring(0, 300));
      }
    } catch (e: any) {
      console.warn(`[cTrader] Failed to get symbol details for ${meta.name}, using default digits=${meta.digits}:`, e.message);
    }

    // Set as PRIMARY traded symbol (single active market by design; a second
    // market activates via operator config, not autonomously).
    this.xauSymbolId = meta.symbolId;
    this.xauDigits = meta.digits;
    this.spotDigitsCalibrated = false; // recalibrate spot scale for the new symbol
    this.symbolMetaById.set(meta.symbolId, meta);
    console.log(`[cTrader] Found ${meta.name}: ID=${meta.symbolId} (set as primary traded symbol)`);
    return meta;
  }
}
