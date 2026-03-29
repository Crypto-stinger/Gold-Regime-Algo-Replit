import { storage } from "./storage";

const DEFAULT_LOCKED_PARAMS: Record<string, any> = {
  lotSize: 1,
  atrPeriod: 14,
  atrStopMultiplier: 2.75,
  rewardRatio: 4,
  compressionThreshold: 0.022,
  expansionThreshold: 1.15,
  rangeWidthBars: 7,
  midpointBandPct: 0.1,
  entryWindowBars: 0,
  wickRatio: 0.5,
  sessionMode: "London+NewYork",
  sessionORBEnabled: true,
  riskPerTradePct: 1.5,
  leverage: 10,
  maxDrawdownPct: 25,
  maxDailyLossPct: 2,
  maxConsecutiveLosses: 2,
  maxTradesPerDay: 5,
  trailingStopEnabled: false,
  trailingStopTriggerR: 1,
  startingBalance: 3000,
  retestBuffer: 12,
  minRangeATR: 1.5,
  maxTrendATRRatio: 5.0,
  reduceSizeAfterLoss: true,
  reducedRiskPerTradePct: 0.5,
  gapFilterEnabled: true,
  gapThresholdAtr: 0.5,
  gapCooldownBars: 2,
  postLossCooldownBars: 2,
  atrRiskScaleEnabled: true,
  atrRiskScaleFactor: 0.5,
  atrRiskScaleThreshold: 1.25,
  secondTradeRiskFactor: 0.75,
  newsBeforeMin: 30,
  newsAfterMin: 30,
  spreadPoints: 0.30,
  slippagePoints: 0.10,
  commissionPerLot: 0,
};

let cachedParams: Record<string, any> | null = null;

export async function getLockedParams(): Promise<Record<string, any>> {
  if (cachedParams) return { ...cachedParams };
  const dbParams = await storage.getLockedParams();
  if (dbParams) {
    cachedParams = { ...DEFAULT_LOCKED_PARAMS, ...dbParams };
  } else {
    cachedParams = { ...DEFAULT_LOCKED_PARAMS };
    await storage.setLockedParams(cachedParams);
  }
  return { ...cachedParams };
}

export async function updateLockedParams(newParams: Record<string, any>): Promise<Record<string, any>> {
  const current = await getLockedParams();
  const merged = { ...current, ...newParams };
  await storage.setLockedParams(merged);
  cachedParams = { ...merged };
  return { ...merged };
}

export function getDefaultLockedParams(): Record<string, any> {
  return { ...DEFAULT_LOCKED_PARAMS };
}

export function invalidateLockedParamsCache(): void {
  cachedParams = null;
}
