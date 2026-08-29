import { pool } from "./storage";

const SETTINGS_TABLE = "ai_scout_settings";
const ACCESS_TOKEN_KEY = "ctrader_access_token";
const REFRESH_TOKEN_KEY = "ctrader_refresh_token";
const ACCESS_TOKEN_EXPIRES_AT_KEY = "ctrader_access_token_expires_at";
const CTRADER_TOKEN_URL = "https://openapi.ctrader.com/apps/token";

const DEFAULT_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const PROACTIVE_REFRESH_LEAD_MS = 3 * 24 * 60 * 60 * 1000;
const PROACTIVE_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;

let proactiveRefreshTimer: NodeJS.Timeout | null = null;
let inFlightRefresh: Promise<{ accessToken: string; refreshToken: string }> | null = null;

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

export async function getAccessTokenExpiresAt(): Promise<number | null> {
  const raw = await getSettingFromDB(ACCESS_TOKEN_EXPIRES_AT_KEY);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function saveTokenExpiry(expiresAt: number): Promise<void> {
  await saveSettingToDB(ACCESS_TOKEN_EXPIRES_AT_KEY, String(expiresAt));
}

export async function saveTokens(
  accessToken: string,
  refreshToken: string,
  expiresInSec?: number,
): Promise<void> {
  const lifeMs = (expiresInSec && expiresInSec > 0)
    ? expiresInSec * 1000
    : DEFAULT_TOKEN_LIFETIME_MS;
  const expiresAt = Date.now() + lifeMs;
  await Promise.all([
    saveSettingToDB(ACCESS_TOKEN_KEY, accessToken),
    saveSettingToDB(REFRESH_TOKEN_KEY, refreshToken),
    saveTokenExpiry(expiresAt),
  ]);
  console.log(`[token-manager] New access and refresh tokens saved to DB. Expires at ${new Date(expiresAt).toISOString()} (${Math.round(lifeMs / 86400000)}d).`);
}

export async function refreshAccessToken(clientId: string, clientSecret: string): Promise<{ accessToken: string; refreshToken: string }> {
  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = (async () => {
    const persistedRefreshToken = await getSettingFromDB(REFRESH_TOKEN_KEY);
    const configuredRefreshToken = process.env.CTRADER_REFRESH_TOKEN?.trim() || null;
    const refreshTokenCandidates = [persistedRefreshToken, configuredRefreshToken]
      .filter((token): token is string => !!token)
      .filter((token, index, all) => all.indexOf(token) === index);

    if (refreshTokenCandidates.length === 0) {
      throw new Error("No refresh token available. Please provide CTRADER_REFRESH_TOKEN in secrets.");
    }

    console.log("[token-manager] Refreshing cTrader access token via OAuth...");

    let lastError: Error | null = null;
    for (let index = 0; index < refreshTokenCandidates.length; index += 1) {
      const currentRefreshToken = refreshTokenCandidates[index];
      try {
        const params = new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: currentRefreshToken,
          client_id: clientId,
          client_secret: clientSecret,
        });

        const resp = await fetch(`${CTRADER_TOKEN_URL}?${params.toString()}`, {
          method: "GET",
          headers: { "Accept": "application/json" },
        });

        if (!resp.ok) {
          const text = await resp.text().catch(() => "(no body)");
          throw new Error(`cTrader token refresh failed (HTTP ${resp.status}): ${text}`);
        }

        const data = await resp.json() as any;
        const newAccessToken: string = data.accessToken ?? data.access_token;
        const newRefreshToken: string = data.refreshToken ?? data.refresh_token ?? currentRefreshToken;
        const expiresInSec: number | undefined = data.expiresIn ?? data.expires_in;

        if (!newAccessToken) {
          throw new Error(`cTrader token refresh returned no access token. Response: ${JSON.stringify(data)}`);
        }

        await saveTokens(newAccessToken, newRefreshToken, expiresInSec);
        console.log("[token-manager] Access token refreshed successfully — ready to reconnect.");
        return { accessToken: newAccessToken, refreshToken: newRefreshToken };
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (index < refreshTokenCandidates.length - 1) {
          console.warn("[token-manager] Persisted refresh token was rejected; retrying with the configured secret.");
        }
      }
    }

    throw lastError ?? new Error("cTrader token refresh failed.");
  })();

  try {
    return await inFlightRefresh;
  } finally {
    inFlightRefresh = null;
  }
}

export async function ensureFreshAccessToken(
  clientId: string,
  clientSecret: string,
  leadMs: number = PROACTIVE_REFRESH_LEAD_MS,
): Promise<string | null> {
  try {
    const expiresAt = await getAccessTokenExpiresAt();
    const now = Date.now();
    const haveAccess = !!(await getActiveAccessToken());

    if (!haveAccess) {
      console.log("[token-manager] No access token in DB or env — attempting refresh...");
      const r = await refreshAccessToken(clientId, clientSecret);
      return r.accessToken;
    }

    if (!expiresAt) {
      const r = await refreshAccessToken(clientId, clientSecret);
      return r.accessToken;
    }

    const msToExpiry = expiresAt - now;
    if (msToExpiry <= leadMs) {
      console.log(`[token-manager] Access token expires in ${(msToExpiry / 86400000).toFixed(1)}d (lead=${(leadMs / 86400000).toFixed(1)}d) — proactively refreshing now.`);
      const r = await refreshAccessToken(clientId, clientSecret);
      return r.accessToken;
    }

    console.log(`[token-manager] Access token still fresh — expires in ${(msToExpiry / 86400000).toFixed(1)}d.`);
    return await getActiveAccessToken();
  } catch (err: any) {
    console.error(`[token-manager] ensureFreshAccessToken failed: ${err.message}`);
    return await getActiveAccessToken();
  }
}

export function startProactiveTokenRefresh(clientId: string, clientSecret: string): void {
  if (proactiveRefreshTimer) return;
  if (!clientId || !clientSecret) {
    console.warn("[token-manager] Cannot start proactive refresh — clientId/clientSecret missing.");
    return;
  }
  proactiveRefreshTimer = setInterval(() => {
    ensureFreshAccessToken(clientId, clientSecret).catch(err => {
      console.error("[token-manager] Periodic refresh check failed:", err.message);
    });
  }, PROACTIVE_REFRESH_INTERVAL_MS);
  console.log(`[token-manager] Proactive token refresh scheduled — checking every ${PROACTIVE_REFRESH_INTERVAL_MS / 3600000}h.`);
}

export function stopProactiveTokenRefresh(): void {
  if (proactiveRefreshTimer) {
    clearInterval(proactiveRefreshTimer);
    proactiveRefreshTimer = null;
    console.log("[token-manager] Proactive token refresh stopped.");
  }
}

export function isTokenExpiredError(err: any): boolean {
  const msg: string = err?.message ?? "";
  return msg.includes("CH_ACCESS_TOKEN_INVALID") || msg.includes("Access token expired");
}
