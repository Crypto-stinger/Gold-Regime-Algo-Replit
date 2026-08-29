import { Pool } from "pg";
import WebSocket from "ws";
import protobuf from "protobufjs";

const DEMO_HOST = "demo.ctraderapi.com";
const PORT = 5035;

const PayloadType = {
  APPLICATION_AUTH_REQ: 2100,
  APPLICATION_AUTH_RES: 2101,
  GET_ACCOUNTS_BY_TOKEN_REQ: 2149,
  GET_ACCOUNTS_BY_TOKEN_RES: 2150,
  ERROR_RES: 50,
};

function buildRoot(): protobuf.Root {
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
  root.add(new protobuf.Type("ProtoOAGetAccountListByAccessTokenReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("accessToken", 2, "string"))
  );
  root.add(new protobuf.Type("ProtoOACtidTraderAccount")
    .add(new protobuf.Field("ctidTraderAccountId", 1, "uint64"))
    .add(new protobuf.Field("isLive", 2, "bool"))
    .add(new protobuf.Field("traderLogin", 3, "int64"))
    .add(new protobuf.Field("brokerName", 6, "string"))
  );
  root.add(new protobuf.Type("ProtoOAGetAccountListByAccessTokenRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("accessToken", 2, "string"))
    .add(new protobuf.Field("permissionScope", 3, "uint32"))
    .add(new protobuf.Field("ctidTraderAccount", 4, "ProtoOACtidTraderAccount", "repeated"))
  );
  root.add(new protobuf.Type("ProtoOAErrorRes")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("errorCode", 2, "string"))
    .add(new protobuf.Field("description", 3, "string"))
  );
  return root;
}

const root = buildRoot();
const ProtoMessage = root.lookupType("ProtoMessage");

function encode(type: number, payload: any, msgType: string): Buffer {
  const t = root.lookupType(msgType);
  const buf = t.encode(payload).finish();
  const frame = ProtoMessage.encode({ payloadType: type, payload: buf }).finish();
  return Buffer.from(frame);
}

function decode(buf: Buffer): any {
  try {
    const d = ProtoMessage.decode(buf) as any;
    const type = d.payloadType;
    const pb = d.payload;
    const map: Record<number, string> = {
      [PayloadType.APPLICATION_AUTH_RES]: "ProtoOAApplicationAuthRes",
      [PayloadType.GET_ACCOUNTS_BY_TOKEN_RES]: "ProtoOAGetAccountListByAccessTokenRes",
      [PayloadType.ERROR_RES]: "ProtoOAErrorRes",
    };
    const name = map[type];
    if (name) {
      const t = root.lookupType(name);
      const p = t.decode(pb);
      return { type, payload: p.toJSON() };
    }
    return { type, payload: null };
  } catch {
    return null;
  }
}

async function getTokenFromDB(): Promise<string | null> {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) return null;
  const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  try {
    const { rows } = await pool.query(
      `SELECT value FROM ai_scout_settings WHERE key = 'ctrader_access_token'`
    );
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

async function discover() {
  const clientId = process.env.CTRADER_CLIENT_ID || "";
  const clientSecret = process.env.CTRADER_CLIENT_SECRET || "";
  const accessToken = await getTokenFromDB();

  if (!clientId || !clientSecret || !accessToken) {
    console.log("Missing credentials");
    console.log("clientId:", clientId ? "set" : "missing");
    console.log("clientSecret:", clientSecret ? "set" : "missing");
    console.log("accessToken:", accessToken ? "set" : "missing");
    return;
  }

  console.log("Using DB token:", accessToken.substring(0, 25) + "...");
  const ws = new WebSocket(`wss://${DEMO_HOST}:${PORT}`);
  ws.binaryType = "nodebuffer";

  return new Promise<void>((resolve, reject) => {
    const to = setTimeout(() => { 
      console.log("Timeout - no response from cTrader");
      ws.close(); 
      reject(new Error("Timeout")); 
    }, 20000);

    ws.on("open", () => {
      console.log("WebSocket connected to cTrader demo");
      const auth = encode(PayloadType.APPLICATION_AUTH_REQ, {
        payloadType: PayloadType.APPLICATION_AUTH_REQ,
        clientId, clientSecret,
      }, "ProtoOAApplicationAuthReq");
      ws.send(auth);
    });

    ws.on("message", (data: any) => {
      let buf: Buffer;
      if (Buffer.isBuffer(data)) buf = data;
      else if (data instanceof ArrayBuffer) buf = Buffer.from(data);
      else buf = Buffer.concat(data);

      const d = decode(buf);
      if (!d) return;

      console.log("Received payload type:", d.type);

      if (d.type === PayloadType.APPLICATION_AUTH_RES) {
        console.log("App authenticated! Requesting accounts...");
        const req = encode(PayloadType.GET_ACCOUNTS_BY_TOKEN_REQ, {
          payloadType: PayloadType.GET_ACCOUNTS_BY_TOKEN_REQ,
          accessToken,
        }, "ProtoOAGetAccountListByAccessTokenReq");
        ws.send(req);
      }

      if (d.type === PayloadType.GET_ACCOUNTS_BY_TOKEN_RES) {
        const accounts = d.payload?.ctidTraderAccount || [];
        console.log("\n=== DISCOVERED ACCOUNTS ===");
        console.log("Total accounts:", accounts.length);
        if (accounts.length === 0) {
          console.log("No accounts found for this token.");
        }
        for (const a of accounts) {
          console.log(`\n  ctidTraderAccountId: ${a.ctidTraderAccountId}`);
          console.log(`  traderLogin: ${a.traderLogin}`);
          console.log(`  isLive: ${a.isLive}`);
          console.log(`  brokerName: ${a.brokerName || "n/a"}`);
        }
        console.log("\n=============================");
        clearTimeout(to);
        ws.close();
        resolve();
      }

      if (d.type === PayloadType.ERROR_RES) {
        console.log("Error from cTrader:", d.payload);
      }
    });

    ws.on("error", (err) => { 
      console.error("WebSocket error:", err.message); 
      clearTimeout(to); 
      reject(err); 
    });
    
    ws.on("close", () => console.log("WebSocket closed"));
  });
}

discover().catch(e => { console.error("Failed:", e.message); process.exit(1); });
