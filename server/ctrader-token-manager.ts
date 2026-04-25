import { pool } from "./storage";

const SETTINGS_TABLE = "ai_scout_settings";
const ACCESS_TOKEN_KEY = "ctrader_access_token";
const REFRESH_TOKEN_KEY = "ctrader_refresh_token";
const CTRADER_TOKEN_URL = "https://connect.spotware.com/apps/token";

async function getSettingFromDB(key: string): Promise<string | null> {
  try {
    const { rows } = await pool.query(
      `SELECT value FROM ${SETTINGS_TABLE} WHERE key = $1`,
      [key]
    );
    if (rows.length > 0) {
      const val = rows[0].value;
      if (typeof val === "string" && val.length > 0) return val;
      if (typeof val === "object" && val?.v) return val.v as string;
    }
  } catch {
  }
  return null;
}

async function saveSettingToDB(key: string, value: string): Promise<void> {
  await pool.query(
    `INSERT INTO ${SETTINGS_TABLE} (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, JSON.stringify({ v: value })]
  );
}

export async function getActiveAccessToken(): Promise<string | null> {
  const fromDB = await getSettingFromDB(ACCESS_TOKEN_KEY);
  if (fromDB) return fromDB;
  return process.env.CTRADER_ACCESS_TOKEN?.trim() || null;
}

export async function getActiveRefreshToken(): Promise<string | null> {
  const fromDB = await getSettingFromDB(REFRESH_TOKEN_KEY);
  if (fromDB) return fromDB;
  return process.env.CTRADER_REFRESH_TOKEN?.trim() || null;
}

export async function saveTokens(accessToken: string, refreshToken: string): Promise<void> {
  await Promise.all([
    saveSettingToDB(ACCESS_TOKEN_KEY, accessToken),
    saveSettingToDB(REFRESH_TOKEN_KEY, refreshToken),
  ]);
  console.log("[token-manager] New access and refresh tokens saved to DB.");
}

export async function refreshAccessToken(clientId: string, clientSecret: string): Promise<{ accessToken: string; refreshToken: string }> {
  const currentRefreshToken = await getActiveRefreshToken();
  if (!currentRefreshToken) {
    throw new Error("No refresh token available. Please provide CTRADER_REFRESH_TOKEN in secrets.");
  }

  console.log("[token-manager] Access token expired — refreshing via cTrader OAuth...");

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: currentRefreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  });

  const resp = await fetch(CTRADER_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => "(no body)");
    throw new Error(`cTrader token refresh failed (HTTP ${resp.status}): ${text}`);
  }

  const data = await resp.json() as any;
  const newAccessToken: string = data.accessToken ?? data.access_token;
  const newRefreshToken: string = data.refreshToken ?? data.refresh_token ?? currentRefreshToken;

  if (!newAccessToken) {
    throw new Error(`cTrader token refresh returned no access token. Response: ${JSON.stringify(data)}`);
  }

  await saveTokens(newAccessToken, newRefreshToken);
  console.log("[token-manager] Access token refreshed successfully — ready to reconnect.");
  return { accessToken: newAccessToken, refreshToken: newRefreshToken };
}

export function isTokenExpiredError(err: any): boolean {
  const msg: string = err?.message ?? "";
  return msg.includes("CH_ACCESS_TOKEN_INVALID") || msg.includes("Access token expired");
}
