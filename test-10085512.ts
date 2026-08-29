import { Pool } from "pg";
import WebSocket from "ws";

const DEMO_HOST = "demo.ctraderapi.com";
const PORT = 5035;

const PayloadType = {
  APPLICATION_AUTH_REQ: 2100,
  APPLICATION_AUTH_RES: 2101,
  GET_ACCOUNTS_BY_TOKEN_REQ: 2149,
  GET_ACCOUNTS_BY_TOKEN_RES: 2150,
  ERROR_RES: 50,
};

function varintEncode(value: number): number[] {
  const bytes = [];
  while (value > 127) { bytes.push((value & 0x7f) | 0x80); value >>= 7; }
  bytes.push(value);
  return bytes;
}

function makeField(fieldNum: number, wireType: number, data: Buffer | number[]): Buffer {
  const tag = (fieldNum << 3) | wireType;
  const tagBytes = Buffer.from(varintEncode(tag));
  if (Array.isArray(data)) return Buffer.concat([tagBytes, Buffer.from(data)]);
  const lenBytes = Buffer.from(varintEncode(data.length));
  return Buffer.concat([tagBytes, lenBytes, data]);
}

function buildMessage(payloadType: number, payloadBytes: Buffer): Buffer {
  const pt = makeField(1, 0, varintEncode(payloadType));
  const pl = makeField(2, 2, payloadBytes);
  const inner = Buffer.concat([pt, pl]);
  const len = Buffer.from(varintEncode(inner.length));
  return Buffer.concat([len, inner]);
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

function buildAppAuth(clientId: string, clientSecret: string): Buffer {
  const pt = makeField(1, 0, varintEncode(PayloadType.APPLICATION_AUTH_REQ));
  const id = makeField(2, 2, Buffer.from(clientId, "utf8"));
  const sec = makeField(3, 2, Buffer.from(clientSecret, "utf8"));
  return buildMessage(PayloadType.APPLICATION_AUTH_REQ, Buffer.concat([pt, id, sec]));
}

function buildGetAccounts(accessToken: string): Buffer {
  const pt = makeField(1, 0, varintEncode(PayloadType.GET_ACCOUNTS_BY_TOKEN_REQ));
  const tok = makeField(2, 2, Buffer.from(accessToken, "utf8"));
  return buildMessage(PayloadType.GET_ACCOUNTS_BY_TOKEN_REQ, Buffer.concat([pt, tok]));
}

function decodeAccountsResponse(payload: Buffer): any[] {
  const accounts: any[] = [];
  let offset = 0;
  let currentAccount: any = null;

  while (offset < payload.length) {
    const { value: tag, next: afterTag } = readVarint(payload, offset);
    const fieldNum = tag >> 3;
    const wireType = tag & 0x7;
    offset = afterTag;

    if (wireType === 4) {
      if (fieldNum === 4) { currentAccount = {}; }
      offset = afterTag;
    } else if (wireType === 3) {
      if (currentAccount) { accounts.push(currentAccount); currentAccount = null; }
      offset = afterTag;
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

async function getTokenFromDB(): Promise<string | null> {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) return null;
  const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  try {
    const { rows } = await pool.query(`SELECT value FROM ai_scout_settings WHERE key = 'ctrader_access_token'`);
    if (rows.length > 0) {
      const val = rows[0].value;
      if (typeof val === "string" && val.length > 0) {
        try { const parsed = JSON.parse(val); return parsed.v || null; } catch { return val; }
      }
      if (typeof val === "object" && val?.v) return val.v as string;
    }
    return null;
  } finally {
    await pool.end();
  }
}

async function discoverAccounts(): Promise<void> {
  const accessToken = await getTokenFromDB();
  if (!accessToken) { console.log("No token in DB"); return; }

  const clientId = process.env.CTRADER_CLIENT_ID || "";
  const clientSecret = process.env.CTRADER_CLIENT_SECRET || "";

  const ws = new WebSocket(`wss://${DEMO_HOST}:${PORT}`);
  ws.binaryType = "nodebuffer";

  return new Promise((resolve, reject) => {
    const to = setTimeout(() => { ws.close(); reject(new Error("Timeout")); }, 20000);

    ws.on("open", () => {
      ws.send(buildAppAuth(clientId, clientSecret));
    });

    ws.on("message", (data: any) => {
      let buf: Buffer;
      if (Buffer.isBuffer(data)) buf = data;
      else if (data instanceof ArrayBuffer) buf = Buffer.from(data);
      else buf = Buffer.concat(data);

      const msg = decodeMessage(buf);
      if (!msg) return;

      if (msg.payloadType === PayloadType.APPLICATION_AUTH_RES) {
        ws.send(buildGetAccounts(accessToken));
      }

      if (msg.payloadType === PayloadType.GET_ACCOUNTS_BY_TOKEN_RES) {
        const accounts = decodeAccountsResponse(msg.payload);
        console.log("\n=== DISCOVERED ACCOUNTS ===");
        for (const a of accounts) {
          console.log(`  API ID: ${a.ctidTraderAccountId}`);
          console.log(`  Account: ${a.traderLogin} (${a.brokerName || "n/a"})`);
          console.log(`  Live: ${a.isLive}`);
          console.log(`  ---`);
        }
        console.log(`  Total: ${accounts.length}`);
        console.log("===========================\n");
        clearTimeout(to);
        ws.close();
        resolve();
      }

      if (msg.payloadType === PayloadType.ERROR_RES) {
        console.log("Error:", msg.payload);
        clearTimeout(to);
        ws.close();
        reject(new Error("API error"));
      }
    });

    ws.on("error", (err: any) => { console.error("WS error:", err.message); clearTimeout(to); reject(err); });
    ws.on("close", () => console.log("WS closed"));
  });
}

discoverAccounts().catch(e => { console.error("Failed:", e.message); process.exit(1); });
