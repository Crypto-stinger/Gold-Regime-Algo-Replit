import WebSocket from "ws";

const LIVE_HOST = "live.ctraderapi.com";
const PORT = 5035;

const PayloadType = {
  APPLICATION_AUTH_REQ: 2100,
  APPLICATION_AUTH_RES: 2101,
  ACCOUNT_AUTH_REQ: 2102,
  ACCOUNT_AUTH_RES: 2103,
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

function buildAccountAuth(accountId: number, accessToken: string): Buffer {
  // ProtoOAAccountAuthReq: payloadType(1, varint), ctidTraderAccountId(2, int64), accessToken(3, string)
  // int64 is wire type 1 (fixed64) or 0 (varint) - cTrader uses varint for this
  const pt = makeField(1, 0, varintEncode(PayloadType.ACCOUNT_AUTH_REQ));
  // For varint int64, we just encode the lower 32 bits
  const idBytes = varintEncode(accountId);
  const accId = makeField(2, 0, idBytes);
  const tok = makeField(3, 2, Buffer.from(accessToken, "utf8"));
  return buildMessage(PayloadType.ACCOUNT_AUTH_REQ, Buffer.concat([pt, accId, tok]));
}

async function testLiveServer(accountId: number): Promise<boolean> {
  const clientId = process.env.CTRADER_CLIENT_ID || "";
  const clientSecret = process.env.CTRADER_CLIENT_SECRET || "";
  const accessToken = process.env.CTRADER_NEW_TOKEN || process.env.CTRADER_ACCESS_TOKEN || "";

  if (!clientId || !clientSecret || !accessToken) {
    console.log("Missing credentials");
    return false;
  }

  console.log(`\nTesting account ${accountId} on LIVE server...`);
  const ws = new WebSocket(`wss://${LIVE_HOST}:${PORT}`);
  ws.binaryType = "nodebuffer";

  return new Promise((resolve, reject) => {
    const to = setTimeout(() => { ws.close(); resolve(false); }, 20000);
    let appAuthed = false;

    ws.on("open", () => {
      console.log("Connected to LIVE cTrader");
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
        console.log("App authenticated on LIVE! Trying account auth...");
        appAuthed = true;
        ws.send(buildAccountAuth(accountId, accessToken));
      }

      if (msg.payloadType === PayloadType.ACCOUNT_AUTH_RES) {
        console.log(`✅ Account ${accountId}: AUTHENTICATED on LIVE server!`);
        clearTimeout(to);
        ws.close();
        resolve(true);
      }

      if (msg.payloadType === PayloadType.ERROR_RES) {
        const errBuf = msg.payload;
        let offset = 0;
        let errorCode = "", description = "";
        while (offset < errBuf.length) {
          const { value: tag, next: afterTag } = readVarint(errBuf, offset);
          const fieldNum = tag >> 3;
          const wireType = tag & 0x7;
          offset = afterTag;
          if (fieldNum === 2 && wireType === 2) {
            const { value: len, next: afterLen } = readVarint(errBuf, offset);
            errorCode = errBuf.slice(afterLen, afterLen + len).toString("utf8");
            offset = afterLen + len;
          } else if (fieldNum === 3 && wireType === 2) {
            const { value: len, next: afterLen } = readVarint(errBuf, offset);
            description = errBuf.slice(afterLen, afterLen + len).toString("utf8");
            offset = afterLen + len;
          } else {
            if (wireType === 0) { const { next } = readVarint(errBuf, offset); offset = next; }
            else if (wireType === 2) { const { value, next } = readVarint(errBuf, offset); offset = next + value; }
            else if (wireType === 5) offset += 4;
            else if (wireType === 1) offset += 8;
            else break;
          }
        }
        console.log(`❌ Account ${accountId}: ${errorCode} - ${description}`);
        clearTimeout(to);
        ws.close();
        resolve(false);
      }
    });

    ws.on("error", (err: any) => { console.error("WS error:", err.message); clearTimeout(to); resolve(false); });
    ws.on("close", () => { if (!appAuthed) { clearTimeout(to); resolve(false); } });
  });
}

async function main() {
  const accounts = [10085512, 47833169, 9930229, 10081180, 6082542, 6086049, 9103660];
  for (const id of accounts) {
    const ok = await testLiveServer(id);
    if (ok) {
      console.log(`\n🎯 Account ${id} works on LIVE server!\n`);
      break;
    }
  }
}

main().catch(e => { console.error(e.message); process.exit(1); });
