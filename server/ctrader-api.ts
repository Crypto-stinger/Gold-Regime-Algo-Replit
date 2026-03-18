import WebSocket from "ws";
import { EventEmitter } from "events";

const DEMO_HOST = "demo.ctraderapi.com";
const LIVE_HOST = "live.ctraderapi.com";
const PORT = 5035;

export enum ProtoOAPayloadType {
  HEARTBEAT_EVENT = 51,
  APPLICATION_AUTH_REQ = 2100,
  APPLICATION_AUTH_RES = 2101,
  ACCOUNT_AUTH_REQ = 2102,
  ACCOUNT_AUTH_RES = 2103,
  ERROR_RES = 2142,
  NEW_ORDER_REQ = 2106,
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
  AMEND_POSITION_SLTP_REQ = 2109,
  AMEND_ORDER_REQ = 2108,
  ORDER_ERROR_EVENT = 2132,
  DEAL_LIST_REQ = 2133,
  DEAL_LIST_RES = 2134,
  SYMBOL_BY_ID_REQ = 2114,
  SYMBOL_BY_ID_RES = 2115,
  SYMBOLS_LIST_REQ = 2116,
  SYMBOLS_LIST_RES = 2117,
  SUBSCRIBE_LIVE_TRENDBAR_REQ = 2161,
  UNSUBSCRIBE_LIVE_TRENDBAR_REQ = 2163,
  TRENDBAR_EVENT = 2165,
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

export interface Position {
  positionId: number;
  symbolId: number;
  tradeSide: number;
  volume: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  unrealizedPnl: number;
  openTimestamp: number;
}

export interface TradeSignal {
  side: "buy" | "sell";
  symbolId: number;
  volume: number;
  stopLoss: number;
  takeProfit: number;
  label: string;
}

type MessageCallback = (payload: any) => void;

export class CTraderAPI extends EventEmitter {
  private ws: WebSocket | null = null;
  private config: CTraderConfig;
  private connected = false;
  private authenticated = false;
  private accountAuthed = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private messageId = 1;
  private pendingCallbacks = new Map<string, MessageCallback>();
  private positions = new Map<number, Position>();
  private lastSpot: SpotPrice | null = null;
  private xauSymbolId = 0;

  constructor(config: CTraderConfig) {
    super();
    this.config = config;
  }

  get isConnected() { return this.connected && this.authenticated && this.accountAuthed; }
  get currentPositions() { return Array.from(this.positions.values()); }
  get currentSpot() { return this.lastSpot; }
  get symbolId() { return this.xauSymbolId; }

  async connect(): Promise<void> {
    const host = this.config.isLive ? LIVE_HOST : DEMO_HOST;
    const url = `wss://${host}:${PORT}`;

    return new Promise((resolve, reject) => {
      console.log(`[cTrader] Connecting to ${url}...`);
      this.ws = new WebSocket(url);

      this.ws.on("open", () => {
        console.log("[cTrader] WebSocket connected");
        this.connected = true;
        this.startHeartbeat();
        this.authenticateApp()
          .then(() => this.authenticateAccount())
          .then(() => {
            console.log("[cTrader] Fully authenticated");
            this.emit("ready");
            resolve();
          })
          .catch(reject);
      });

      this.ws.on("message", (data: Buffer) => {
        this.handleMessage(data);
      });

      this.ws.on("close", () => {
        console.log("[cTrader] WebSocket closed");
        this.connected = false;
        this.authenticated = false;
        this.accountAuthed = false;
        this.emit("disconnected");
        this.scheduleReconnect();
      });

      this.ws.on("error", (err) => {
        console.error("[cTrader] WebSocket error:", err.message);
        this.emit("error", err);
        if (!this.connected) reject(err);
      });
    });
  }

  disconnect() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
    this.authenticated = false;
    this.accountAuthed = false;
    console.log("[cTrader] Disconnected");
  }

  private startHeartbeat() {
    this.heartbeatTimer = setInterval(() => {
      if (this.connected) {
        this.sendMessage(ProtoOAPayloadType.HEARTBEAT_EVENT, {});
      }
    }, 10000);
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    console.log("[cTrader] Scheduling reconnect in 5s...");
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      try {
        await this.connect();
      } catch (e: any) {
        console.error("[cTrader] Reconnect failed:", e.message);
        this.scheduleReconnect();
      }
    }, 5000);
  }

  private sendMessage(payloadType: number, payload: Record<string, any>, clientMsgId?: string): string {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Not connected");
    }

    const msgId = clientMsgId || `msg_${this.messageId++}`;
    const message = JSON.stringify({
      payloadType,
      clientMsgId: msgId,
      payload,
    });

    this.ws.send(message);
    return msgId;
  }

  private sendAndWait(payloadType: number, payload: Record<string, any>, timeout = 10000): Promise<any> {
    return new Promise((resolve, reject) => {
      const msgId = this.sendMessage(payloadType, payload);
      const timer = setTimeout(() => {
        this.pendingCallbacks.delete(msgId);
        reject(new Error(`Timeout waiting for response to ${payloadType}`));
      }, timeout);

      this.pendingCallbacks.set(msgId, (response) => {
        clearTimeout(timer);
        this.pendingCallbacks.delete(msgId);
        if (response.payloadType === ProtoOAPayloadType.ERROR_RES) {
          reject(new Error(`cTrader error: ${response.payload?.errorCode} - ${response.payload?.description}`));
        } else {
          resolve(response);
        }
      });
    });
  }

  private handleMessage(data: Buffer) {
    try {
      const message = JSON.parse(data.toString());
      const { payloadType, clientMsgId, payload } = message;

      if (clientMsgId && this.pendingCallbacks.has(clientMsgId)) {
        this.pendingCallbacks.get(clientMsgId)!(message);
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
          console.error("[cTrader] Order error:", payload);
          this.emit("orderError", payload);
          break;

        case ProtoOAPayloadType.ERROR_RES:
          console.error("[cTrader] Error:", payload?.errorCode, payload?.description);
          this.emit("apiError", payload);
          break;

        case ProtoOAPayloadType.TRENDBAR_EVENT:
          this.emit("trendbar", payload);
          break;

        default:
          break;
      }
    } catch (e: any) {
      console.error("[cTrader] Failed to parse message:", e.message);
    }
  }

  private handleSpotEvent(payload: any) {
    if (!payload) return;
    const spot: SpotPrice = {
      symbolId: payload.symbolId,
      bid: (payload.bid || 0) / 100000,
      ask: (payload.ask || 0) / 100000,
      timestamp: Date.now(),
    };
    this.lastSpot = spot;
    this.emit("spot", spot);
  }

  private handleExecutionEvent(payload: any) {
    if (!payload) return;
    console.log("[cTrader] Execution event:", JSON.stringify(payload).substring(0, 200));

    if (payload.position) {
      const pos = payload.position;
      if (pos.positionStatus === "POSITION_STATUS_OPEN" || pos.positionStatus === 1) {
        this.positions.set(pos.positionId, {
          positionId: pos.positionId,
          symbolId: pos.tradeData?.symbolId || 0,
          tradeSide: pos.tradeData?.tradeSide || 0,
          volume: pos.tradeData?.volume || 0,
          entryPrice: (pos.price || 0) / 100000,
          stopLoss: pos.stopLoss ? pos.stopLoss / 100000 : undefined,
          takeProfit: pos.takeProfit ? pos.takeProfit / 100000 : undefined,
          unrealizedPnl: 0,
          openTimestamp: pos.tradeData?.openTimestamp || Date.now(),
        });
      } else if (pos.positionStatus === "POSITION_STATUS_CLOSED" || pos.positionStatus === 2) {
        this.positions.delete(pos.positionId);
      }
    }

    this.emit("execution", payload);
  }

  private async authenticateApp(): Promise<void> {
    console.log("[cTrader] Authenticating application...");
    const res = await this.sendAndWait(ProtoOAPayloadType.APPLICATION_AUTH_REQ, {
      clientId: this.config.clientId,
      clientSecret: this.config.clientSecret,
    });
    this.authenticated = true;
    console.log("[cTrader] App authenticated");
  }

  private async authenticateAccount(): Promise<void> {
    console.log("[cTrader] Authenticating account...");
    const res = await this.sendAndWait(ProtoOAPayloadType.ACCOUNT_AUTH_REQ, {
      ctidTraderAccountId: this.config.accountId,
      accessToken: this.config.accessToken,
    });
    this.accountAuthed = true;
    console.log("[cTrader] Account authenticated:", this.config.accountId);
  }

  async getAccounts(): Promise<any[]> {
    const res = await this.sendAndWait(ProtoOAPayloadType.GET_ACCOUNTS_BY_TOKEN_REQ, {
      accessToken: this.config.accessToken,
    });
    return res.payload?.ctidTraderAccount || [];
  }

  async getTraderInfo(): Promise<any> {
    const res = await this.sendAndWait(ProtoOAPayloadType.TRADER_REQ, {
      ctidTraderAccountId: this.config.accountId,
    });
    return res.payload?.trader;
  }

  async reconcilePositions(): Promise<any> {
    const res = await this.sendAndWait(ProtoOAPayloadType.RECONCILE_REQ, {
      ctidTraderAccountId: this.config.accountId,
    });
    const positions = res.payload?.position || [];
    this.positions.clear();
    for (const pos of positions) {
      if (pos.positionStatus === "POSITION_STATUS_OPEN" || pos.positionStatus === 1) {
        this.positions.set(pos.positionId, {
          positionId: pos.positionId,
          symbolId: pos.tradeData?.symbolId || 0,
          tradeSide: pos.tradeData?.tradeSide || 0,
          volume: pos.tradeData?.volume || 0,
          entryPrice: (pos.price || 0) / 100000,
          stopLoss: pos.stopLoss ? pos.stopLoss / 100000 : undefined,
          takeProfit: pos.takeProfit ? pos.takeProfit / 100000 : undefined,
          unrealizedPnl: 0,
          openTimestamp: pos.tradeData?.openTimestamp || Date.now(),
        });
      }
    }
    return positions;
  }

  async findXAUUSDSymbol(): Promise<number> {
    const res = await this.sendAndWait(ProtoOAPayloadType.SYMBOLS_LIST_REQ, {
      ctidTraderAccountId: this.config.accountId,
    });
    const symbols = res.payload?.symbol || [];
    const xau = symbols.find((s: any) =>
      s.symbolName === "XAUUSD" || s.symbolName === "XAU/USD" ||
      (s.description && s.description.includes("Gold"))
    );
    if (xau) {
      this.xauSymbolId = xau.symbolId;
      console.log(`[cTrader] Found XAUUSD symbol: ID=${xau.symbolId}`);
      return xau.symbolId;
    }
    throw new Error("XAUUSD symbol not found on this account");
  }

  async subscribeSpots(symbolId: number): Promise<void> {
    await this.sendAndWait(ProtoOAPayloadType.SUBSCRIBE_SPOTS_REQ, {
      ctidTraderAccountId: this.config.accountId,
      symbolId: [symbolId],
    });
    console.log(`[cTrader] Subscribed to spots for symbol ${symbolId}`);
  }

  async subscribeTrendbars(symbolId: number, period: ProtoOATrendbarPeriod): Promise<void> {
    this.sendMessage(ProtoOAPayloadType.SUBSCRIBE_LIVE_TRENDBAR_REQ, {
      ctidTraderAccountId: this.config.accountId,
      symbolId,
      period,
    });
    console.log(`[cTrader] Subscribed to trendbars period=${period} for symbol ${symbolId}`);
  }

  async placeMarketOrder(signal: TradeSignal): Promise<any> {
    const payload: any = {
      ctidTraderAccountId: this.config.accountId,
      symbolId: signal.symbolId,
      orderType: ProtoOAOrderType.MARKET,
      tradeSide: signal.side === "buy" ? ProtoOATradeSide.BUY : ProtoOATradeSide.SELL,
      volume: signal.volume,
      label: signal.label,
    };

    if (signal.stopLoss > 0) {
      payload.stopLoss = Math.round(signal.stopLoss * 100000);
      payload.stopLossTriggerMethod = 1;
    }
    if (signal.takeProfit > 0) {
      payload.takeProfit = Math.round(signal.takeProfit * 100000);
    }

    console.log(`[cTrader] Placing ${signal.side} order: vol=${signal.volume} SL=${signal.stopLoss} TP=${signal.takeProfit}`);
    const res = await this.sendAndWait(ProtoOAPayloadType.NEW_ORDER_REQ, payload, 15000);
    console.log("[cTrader] Order result:", JSON.stringify(res.payload).substring(0, 200));
    return res.payload;
  }

  async closePosition(positionId: number, volume: number): Promise<any> {
    const res = await this.sendAndWait(ProtoOAPayloadType.CLOSE_POSITION_REQ, {
      ctidTraderAccountId: this.config.accountId,
      positionId,
      volume,
    });
    return res.payload;
  }

  async amendPositionSLTP(positionId: number, stopLoss?: number, takeProfit?: number): Promise<any> {
    const payload: any = {
      ctidTraderAccountId: this.config.accountId,
      positionId,
    };
    if (stopLoss !== undefined) payload.stopLoss = Math.round(stopLoss * 100000);
    if (takeProfit !== undefined) payload.takeProfit = Math.round(takeProfit * 100000);

    const res = await this.sendAndWait(ProtoOAPayloadType.AMEND_POSITION_SLTP_REQ, payload);
    return res.payload;
  }

  getStatus(): {
    connected: boolean;
    authenticated: boolean;
    accountAuthed: boolean;
    positions: Position[];
    lastSpot: SpotPrice | null;
    symbolId: number;
  } {
    return {
      connected: this.connected,
      authenticated: this.authenticated,
      accountAuthed: this.accountAuthed,
      positions: this.currentPositions,
      lastSpot: this.lastSpot,
      symbolId: this.xauSymbolId,
    };
  }
}
