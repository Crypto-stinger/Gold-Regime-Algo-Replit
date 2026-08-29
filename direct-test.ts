import WebSocket from "ws";
import protobuf from "protobufjs";

const DEMO_HOST = "demo.ctraderapi.com";
const PORT = 5035;

const PayloadType = {
  APPLICATION_AUTH_REQ: 2100,
  APPLICATION_AUTH_RES: 2101,
  ACCOUNT_AUTH_REQ: 2102,
  ACCOUNT_AUTH_RES: 2103,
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
  root.add(new protobuf.Type("ProtoOAAccountAuthReq")
    .add(new protobuf.Field("payloadType", 1, "uint32"))
    .add(new protobuf.Field("ctidTraderAccountId", 2, "int64"))
    .add(new protobuf.Field("accessToken", 3, "string"))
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
      [PayloadType.ACCOUNT_AUTH_RES]: "ProtoOAAccountAuthRes",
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

async function testAccount(accountId: number): Promise<boolean> {
  const clientId = process.env.CTRADER_CLIENT_ID || "";
  const clientSecret = process.env.CTRADER_CLIENT_SECRET || "";
  const accessToken = process.env.CTRADER_NEW_TOKEN || process.env.CTRADER_ACCESS_TOKEN || "";

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://${DEMO_HOST}:${PORT}`);
    ws.binaryType = "nodebuffer";
    let appAuthed = false;

    const to = setTimeout(() => { ws.close(); resolve(false); }, 15000);

    ws.on("open", () => {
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

      if (d.type === PayloadType.APPLICATION_AUTH_RES) {
        appAuthed = true;
        const req = encode(PayloadType.ACCOUNT_AUTH_REQ, {
          payloadType: PayloadType.ACCOUNT_AUTH_REQ,
          ctidTraderAccountId: accountId,
          accessToken,
        }, "ProtoOAAccountAuthReq");
        ws.send(req);
      }

      if (d.type === PayloadType.ACCOUNT_AUTH_RES) {
        console.log(`✅ Account ${accountId}: AUTHENTICATED!`);
        clearTimeout(to);
        ws.close();
        resolve(true);
      }

      if (d.type === PayloadType.ERROR_RES) {
        const err = d.payload;
        if (err.errorCode === "CH_CTID_TRADER_ACCOUNT_NOT_FOUND") {
          console.log(`❌ Account ${accountId}: NOT FOUND`);
        } else {
          console.log(`⚠️ Account ${accountId}: ${err.errorCode} - ${err.description}`);
        }
        clearTimeout(to);
        ws.close();
        resolve(false);
      }
    });

    ws.on("error", (err) => { console.error("WS error:", err.message); clearTimeout(to); resolve(false); });
    ws.on("close", () => { if (!appAuthed) { clearTimeout(to); resolve(false); } });
  });
}

async function main() {
  const accountsToTest = [10085512, 9930229, 10081180, 47833169];
  console.log("Testing accounts with new token...\n");

  for (const id of accountsToTest) {
    const ok = await testAccount(id);
    if (ok) {
      console.log(`\n🎯 WORKING ACCOUNT ID: ${id}`);
      break;
    }
  }

  console.log("\nDone.");
}

main().catch(e => { console.error(e.message); process.exit(1); });
