import { Pool } from "pg";

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) { console.error("No DATABASE_URL"); process.exit(1); }

const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function getToken() {
  const { rows } = await pool.query(`SELECT value FROM ai_scout_settings WHERE key = 'ctrader_access_token'`);
  if (!rows.length) { console.error("No token in DB"); process.exit(1); }
  const val = rows[0].value;
  if (typeof val === "string") { try { const p = JSON.parse(val); return p.v; } catch { return val; } }
  return val?.v;
}

async function main() {
  const token = await getToken();
  console.log("Token:", token?.substring(0, 30) + "...");
  
  // We'll connect to cTrader demo and call GetAccountsByToken
  const WebSocket = (await import("ws")).default;
  const ws = new WebSocket("wss://demo.ctraderapi.com:5035");
  ws.binaryType = "nodebuffer";
  
  const clientId = process.env.CTRADER_CLIENT_ID;
  const clientSecret = process.env.CTRADER_CLIENT_SECRET;
  
  const PayloadType = {
    APPLICATION_AUTH_REQ: 2100,
    APPLICATION_AUTH_RES: 2101,
    GET_ACCOUNTS_BY_TOKEN_REQ: 2149,
    GET_ACCOUNTS_BY_TOKEN_RES: 2150,
    ERROR_RES: 50,
  };
  
  // Simple manual protobuf frame builder
  function varintEncode(value: number): number[] {
    const bytes = [];
    while (value > 127) { bytes.push((value & 0x7f) | 0x80); value >>= 7; }
    bytes.push(value);
    return bytes;
  }
  
  function makeField(fieldNum: number, wireType: number, data: Buffer | number[]): Buffer {
    const tag = (fieldNum << 3) | wireType;
    const tagBytes = Buffer.from(varintEncode(tag));
    if (Array.isArray(data)) {
      return Buffer.concat([tagBytes, Buffer.from(data)]);
    }
    const lenBytes = Buffer.from(varintEncode(data.length));
    return Buffer.concat([tagBytes, lenBytes, data]);
  }
  
  function buildMessage(payloadType: number, payloadBytes: Buffer): Buffer {
    // ProtoMessage: payloadType(1, varint), payload(2, length-delimited)
    const pt = makeField(1, 0, varintEncode(payloadType));
    const pl = makeField(2, 2, payloadBytes);
    const inner = Buffer.concat([pt, pl]);
    const len = Buffer.from(varintEncode(inner.length));
    return Buffer.concat([len, inner]);
  }
  
  function buildAppAuth(clientId: string, clientSecret: string): Buffer {
    // ProtoOAApplicationAuthReq: payloadType(1, varint), clientId(2, string), clientSecret(3, string)
    const pt = makeField(1, 0, varintEncode(PayloadType.APPLICATION_AUTH_REQ));
    const id = makeField(2, 2, Buffer.from(clientId, "utf8"));
    const sec = makeField(3, 2, Buffer.from(clientSecret, "utf8"));
    return buildMessage(PayloadType.APPLICATION_AUTH_REQ, Buffer.concat([pt, id, sec]));
  }
  
  function buildGetAccounts(accessToken: string): Buffer {
    // ProtoOAGetAccountListByAccessTokenReq: payloadType(1, varint), accessToken(2, string)
    const pt = makeField(1, 0, varintEncode(PayloadType.GET_ACCOUNTS_BY_TOKEN_REQ));
    const tok = makeField(2, 2, Buffer.from(accessToken, "utf8"));
    return buildMessage(PayloadType.GET_ACCOUNTS_BY_TOKEN_REQ, Buffer.concat([pt, tok]));
  }
  
  function readVarint(buf: Buffer, offset: number): { value: number; next: number } {
    let value = 0, shift = 0;
    while (true) {
      const byte = buf[offset];
      value |= (byte & 0x7f) << shift;
      offset++;
      if ((byte & 0x80) === 0) break;
      shift += 7;
    }
    return { value, next: offset };
  }
  
  function decodeMessage(buf: Buffer): { payloadType: number; payload: Buffer } | null {
    try {
      const { value: len, next: off } = readVarint(buf, 0);
      const inner = buf.slice(off, off + len);
      let offset = 0;
      let payloadType = 0;
      let payload = Buffer.alloc(0);
      while (offset < inner.length) {
        const { value: tag, next: afterTag } = readVarint(inner, offset);
        const fieldNum = tag >> 3;
        const wireType = tag & 0x7;
        offset = afterTag;
        if (fieldNum === 1 && wireType === 0) {
          const { value, next } = readVarint(inner, offset);
          payloadType = value; offset = next;
        } else if (fieldNum === 2 && wireType === 2) {
          const { value, next } = readVarint(inner, offset);
          payload = inner.slice(next, next + value);
          offset = next + value;
        } else {
          // skip unknown
          if (wireType === 0) { const { next } = readVarint(inner, offset); offset = next; }
          else if (wireType === 2) { const { value, next } = readVarint(inner, offset); offset = next + value; }
          else if (wireType === 5) offset += 4;
          else if (wireType === 1) offset += 8;
          else break;
        }
      }
      return { payloadType, payload };
    } catch { return null; }
  }
  
  function decodeString(buf: Buffer, offset: number): { value: string; next: number } {
    const { value: len, next: afterLen } = readVarint(buf, offset);
    const str = buf.slice(afterLen, afterLen + len).toString("utf8");
    return { value: str, next: afterLen + len };
  }
  
  function decodeAccountsResponse(payload: Buffer): any[] {
    const accounts: any[] = [];
    let offset = 0;
    
    // ProtoOAGetAccountListByAccessTokenRes: payloadType(1), accessToken(2), permissionScope(3), ctidTraderAccount(4, repeated group)
    // Groups use wire type 4 (start) and 4 (end) with field number
    let currentAccount: any = null;
    
    while (offset < payload.length) {
      const { value: tag, next: afterTag } = readVarint(payload, offset);
      const fieldNum = tag >> 3;
      const wireType = tag & 0x7;
      offset = afterTag;
      
      if (wireType === 4) {
        // Group start
        if (fieldNum === 4) {
          currentAccount = {};
        }
        offset = afterTag; // no data for group start
      } else if (wireType === 3) {
        // Group end
        if (currentAccount) {
          accounts.push(currentAccount);
          currentAccount = null;
        }
        offset = afterTag; // no data for group end
      } else if (wireType === 0) {
        const { value, next } = readVarint(payload, offset);
        offset = next;
        if (currentAccount) {
          if (fieldNum === 1) currentAccount.ctidTraderAccountId = Number(value);
          if (fieldNum === 2) currentAccount.isLive = Boolean(value);
          if (fieldNum === 3) currentAccount.traderLogin = Number(value);
        }
      } else if (wireType === 2) {
        const { value: len, next: afterLen } = readVarint(payload, offset);
        const data = payload.slice(afterLen, afterLen + len);
        offset = afterLen + len;
        if (currentAccount && fieldNum === 6) {
          currentAccount.brokerName = data.toString("utf8");
        }
      } else {
        break;
      }
    }
    
    return accounts;
  }
  
  return new Promise((resolve, reject) => {
    const to = setTimeout(() => { ws.close(); reject(new Error("Timeout")); }, 20000);
    
    ws.on("open", () => {
      console.log("WebSocket open");
      ws.send(buildAppAuth(clientId!, clientSecret!));
    });
    
    ws.on("message", (data: any) => {
      let buf: Buffer;
      if (Buffer.isBuffer(data)) buf = data;
      else if (data instanceof ArrayBuffer) buf = Buffer.from(data);
      else buf = Buffer.concat(data);
      
      const msg = decodeMessage(buf);
      if (!msg) return;
      
      if (msg.payloadType === PayloadType.APPLICATION_AUTH_RES) {
        console.log("App authenticated! Requesting accounts...");
        ws.send(buildGetAccounts(token));
      }
      
      if (msg.payloadType === PayloadType.GET_ACCOUNTS_BY_TOKEN_RES) {
        const accounts = decodeAccountsResponse(msg.payload);
        console.log("\n=== DISCOVERED ACCOUNTS ===");
        console.log("Count:", accounts.length);
        for (const a of accounts) {
          console.log(`  ctidTraderAccountId: ${a.ctidTraderAccountId}`);
          console.log(`  traderLogin: ${a.traderLogin}`);
          console.log(`  isLive: ${a.isLive}`);
          console.log(`  brokerName: ${a.brokerName || "n/a"}`);
          console.log(`  ---`);
        }
        console.log("============================\n");
        clearTimeout(to);
        ws.close();
        resolve(accounts);
      }
      
      if (msg.payloadType === PayloadType.ERROR_RES) {
        console.log("Error response:", msg.payload);
        clearTimeout(to);
        ws.close();
        reject(new Error("Error response"));
      }
    });
    
    ws.on("error", (err: any) => { console.error("WS error:", err.message); clearTimeout(to); reject(err); });
    ws.on("close", () => console.log("WebSocket closed"));
  });
}

main().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
