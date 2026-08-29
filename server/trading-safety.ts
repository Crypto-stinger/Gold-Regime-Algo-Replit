/**
 * Pure safety rules shared by live entry paths. These rules intentionally
 * refuse unsafe configuration instead of silently increasing or guessing risk.
 */
export function resolveEffectiveRiskPct(params: Record<string, any>, consecutiveLosses: number):
  | { ok: true; riskPct: number }
  | { ok: false; reason: string } {
  const baseRisk = Number(params.riskPerTradePct);
  if (!Number.isFinite(baseRisk) || baseRisk <= 0) {
    return { ok: false, reason: "base risk must be a positive number" };
  }

  if (!params.reduceSizeAfterLoss || consecutiveLosses <= 0) {
    return { ok: true, riskPct: baseRisk };
  }

  const reducedRisk = Number(params.reducedRiskPerTradePct);
  if (!Number.isFinite(reducedRisk) || reducedRisk <= 0) {
    return { ok: false, reason: "reduced risk must be a positive number after a loss" };
  }
  if (reducedRisk > baseRisk) {
    return {
      ok: false,
      reason: `reduced risk ${reducedRisk}% exceeds base risk ${baseRisk}%`,
    };
  }
  return { ok: true, riskPct: reducedRisk };
}

/**
 * A fresh broker balance already includes settled P&L. Database P&L is a
 * reporting/reconciliation ledger, never an amount to add to broker equity.
 */
export function liveEquity(brokerBalance: number, startingBalance: number, trackedPnl: number): number {
  if (Number.isFinite(brokerBalance) && brokerBalance > 0) return brokerBalance;
  return Math.max(0, Number(startingBalance) || 0) + (Number(trackedPnl) || 0);
}