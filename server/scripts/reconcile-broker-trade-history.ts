/**
 * Broker-authoritative closed-trade repair.
 *
 * Usage:
 *   npx tsx server/scripts/reconcile-broker-trade-history.ts          # dry run
 *   npx tsx server/scripts/reconcile-broker-trade-history.ts --apply  # write only matched repairs
 *
 * The dry run never mutates live_trades. --apply changes only rows with a
 * matching cTrader closing deal and writes an audit row for every repair,
 * skipped row, or unmatched position. It intentionally preserves the stored
 * symbol: historical rows are never guessed to be XAUUSD.
 */
import { CTraderAPI, type CTraderConfig } from "../ctrader-api";
import { ensureFreshAccessToken, getActiveAccessToken } from "../ctrader-token-manager";
import { storage } from "../storage";
import { isFinitePositive } from "../price-safety";

type Aggregate = {
  pnl: number;
  exitPrice?: number;
  entryPrice?: number;
  closedAt?: string;
  dealIds: string[];
};

const apply = process.argv.includes("--apply");

async function main() {
  const clientId = process.env.CTRADER_CLIENT_ID?.trim();
  const clientSecret = process.env.CTRADER_CLIENT_SECRET?.trim();
  const accountId = Number(process.env.CTRADER_API_ACCOUNT_ID || process.env.CTRADER_ACCOUNT_ID || 0);
  if (!clientId || !clientSecret || !Number.isSafeInteger(accountId) || accountId <= 0) {
    throw new Error("cTrader client credentials/account ID are required");
  }
  let accessToken = await ensureFreshAccessToken(clientId, clientSecret);
  if (!accessToken) accessToken = await getActiveAccessToken();
  if (!accessToken) throw new Error("No usable cTrader access token");

  const api = new CTraderAPI({ clientId, clientSecret, accessToken, accountId, isLive: process.env.CTRADER_IS_LIVE === "true" } as CTraderConfig);
  try {
    await api.connect();
    await api.validateAccount();
    const [rows, deals] = await Promise.all([
      storage.listClosedLiveTradesForBrokerRepair(),
      api.getDealHistory(),
    ]);
    const byPosition = new Map<string, Aggregate>();
    for (const deal of deals) {
      const close = deal.closePositionDetail;
      if (!close || deal.positionId == null) continue;
      const pnl = Number(close.profit || 0) + Number(close.swap || 0) + Number(close.commission || 0);
      if (!Number.isFinite(pnl)) continue;
      const key = String(deal.positionId);
      const previous = byPosition.get(key) ?? { pnl: 0, dealIds: [] };
      previous.pnl += pnl / 100;
      const executionPrice = Number(deal.executionPrice);
      if (isFinitePositive(executionPrice)) previous.exitPrice = executionPrice;
      const entryPrice = Number(close.entryPrice);
      if (isFinitePositive(entryPrice)) previous.entryPrice = entryPrice;
      const timestamp = Number(deal.executionTimestamp);
      if (Number.isFinite(timestamp) && timestamp > 0) previous.closedAt = new Date(timestamp).toISOString();
      if (deal.dealId != null) previous.dealIds.push(String(deal.dealId));
      byPosition.set(key, previous);
    }

    let matched = 0;
    let repaired = 0;
    let unchanged = 0;
    let unmatched = 0;
    console.log(`Broker history repair (${apply ? "APPLY" : "DRY RUN"}): ${rows.length} closed DB rows, ${byPosition.size} broker positions with closing deals.`);

    for (const row of rows) {
      const positionId = String(row.ctrader_position_id);
      const broker = byPosition.get(positionId);
      if (!broker) {
        unmatched++;
        console.log(`UNMATCHED  trade #${row.id} pos=${positionId} — no broker closing deal; preserved unchanged.`);
        if (apply) await storage.saveTradeRepairAudit({
          tradeId: row.id, positionId, action: "unmatched_preserved",
          before: { pnl: row.pnl, entryPrice: row.entry_price, exitPrice: row.exit_price, symbol: row.symbol },
          details: { reason: "No matching cTrader closing deal; no values were guessed." },
        });
        continue;
      }
      matched++;
      const currentPnl = Number(row.pnl);
      const pnlChanged = !Number.isFinite(currentPnl) || Math.abs(currentPnl - broker.pnl) > 0.005;
      const entryChanged = isFinitePositive(broker.entryPrice) && !isFinitePositive(Number(row.entry_price));
      const exitChanged = isFinitePositive(broker.exitPrice) && !isFinitePositive(Number(row.exit_price));
      if (!pnlChanged && !entryChanged && !exitChanged) {
        unchanged++;
        console.log(`UNCHANGED  trade #${row.id} pos=${positionId} pnl=$${broker.pnl.toFixed(2)}.`);
        if (apply) await storage.saveTradeRepairAudit({
          tradeId: row.id, positionId, action: "verified_unchanged",
          before: { pnl: row.pnl, entryPrice: row.entry_price, exitPrice: row.exit_price, symbol: row.symbol },
          after: { pnl: broker.pnl, entryPrice: broker.entryPrice, exitPrice: broker.exitPrice, symbol: row.symbol },
          brokerDealIds: broker.dealIds,
        });
        continue;
      }
      repaired++;
      console.log(`REPAIR     trade #${row.id} pos=${positionId} pnl ${Number.isFinite(currentPnl) ? `$${currentPnl.toFixed(2)}` : "NULL"} → $${broker.pnl.toFixed(2)}${entryChanged ? " + entry" : ""}${exitChanged ? " + exit" : ""}.`);
      if (apply) {
        await storage.applyBrokerTradeRepair({
          tradeId: row.id, positionId, pnl: broker.pnl, exitPrice: broker.exitPrice,
          entryPrice: entryChanged ? broker.entryPrice : undefined,
          closedAt: broker.closedAt, brokerDealIds: broker.dealIds,
          reason: "matching cTrader closing deals; symbol preserved",
        });
      }
    }
    console.log(`Summary: ${matched} matched, ${repaired} ${apply ? "repaired" : "would repair"}, ${unchanged} unchanged, ${unmatched} unmatched/preserved.`);
  } finally {
    api.disconnect();
  }
}

main().catch((error) => {
  console.error("[broker-history-repair] failed:", error.message);
  process.exitCode = 1;
});
