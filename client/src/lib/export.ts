import type { BacktestResult } from "@shared/schema";

function formatDate(iso: string): string {
  return iso.substring(0, 10);
}

export function exportResultsAsCSV(result: BacktestResult): void {
  const headers = [
    "Entry Date", "Exit Date", "Direction", "Regime", "Entry Price", "Exit Price",
    "Stop Loss", "Take Profit", "Risk $", "P&L", "P&L %", "Result", "Balance", "Holding Hours"
  ];

  const rows = result.trades.map((t) => [
    formatDate(t.entryTime),
    formatDate(t.exitTime),
    t.direction,
    t.regime,
    t.entryPrice.toFixed(2),
    t.exitPrice.toFixed(2),
    t.stopLoss.toFixed(2),
    t.takeProfit.toFixed(2),
    t.riskAmount.toFixed(2),
    t.pnl.toFixed(2),
    t.pnlPercent.toFixed(2),
    t.result,
    t.balance.toFixed(2),
    t.holdingHours.toString(),
  ]);

  const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  downloadFile(csv, `gold_regime_trades_${formatDate(result.createdAt)}.csv`, "text/csv");
}

export function exportResultsAsJSON(result: BacktestResult): void {
  const data = JSON.stringify(result, null, 2);
  downloadFile(data, `gold_regime_results_${formatDate(result.createdAt)}.json`, "application/json");
}

export function exportSummaryAsText(result: BacktestResult): void {
  const s = result.stats;
  const c = result.config;

  const lines = [
    "═══════════════════════════════════════════════════════",
    "          GOLD REGIME LAB — BACKTEST REPORT           ",
    "═══════════════════════════════════════════════════════",
    "",
    `Date Generated: ${new Date(result.createdAt).toLocaleString()}`,
    `Period: ${c.fromDate} → ${c.toDate}`,
    "",
    "─── Configuration ─────────────────────────────────────",
    `  Starting Balance:    $${c.startingBalance.toLocaleString()}`,
    `  Risk Per Trade:      ${c.riskPercent}%`,
    `  Reward:Risk Ratio:   ${c.rewardRatio}:1`,
    `  ATR Period:          ${c.atrPeriod}`,
    `  ATR Stop Multiplier: ${c.atrMultiplier}×`,
    `  Regime Threshold:    ${c.regimeThreshold}×`,
    "",
    "─── Performance Summary ───────────────────────────────",
    `  Final Balance:       $${s.finalBalance.toLocaleString()}`,
    `  Total P&L:           $${s.totalPnl >= 0 ? "+" : ""}${s.totalPnl.toFixed(2)} (${s.totalPnlPercent >= 0 ? "+" : ""}${s.totalPnlPercent}%)`,
    `  Profit Factor:       ${s.profitFactor}×`,
    `  Sharpe Ratio:        ${s.sharpeRatio}`,
    `  Expectancy:          $${s.expectancy.toFixed(2)} / trade`,
    "",
    "─── Trade Statistics ──────────────────────────────────",
    `  Total Trades:        ${s.totalTrades}`,
    `  Wins / Losses:       ${s.wins} / ${s.losses}`,
    `  Win Rate:            ${s.winRate}%`,
    `  Avg Win:             $${s.avgWin.toFixed(2)}`,
    `  Avg Loss:            $${s.avgLoss.toFixed(2)}`,
    `  Best Trade:          $${s.bestTrade.toFixed(2)}`,
    `  Worst Trade:         $${s.worstTrade.toFixed(2)}`,
    `  Consec. Wins:        ${s.consecutiveWins}`,
    `  Consec. Losses:      ${s.consecutiveLosses}`,
    `  Avg Holding Time:    ${s.avgHoldingHours}h`,
    "",
    "─── Drawdown ──────────────────────────────────────────",
    `  Max Drawdown:        $${s.maxDrawdown.toFixed(2)} (${s.maxDrawdownPercent}%)`,
    "",
    "─── Regime Breakdown ──────────────────────────────────",
    `  Trend Trades:        ${s.trendTrades} (Win Rate: ${s.trendWinRate}%)`,
    `  Range Trades:        ${s.rangeTrades} (Win Rate: ${s.rangeWinRate}%)`,
    "",
    "─── Monthly Returns ───────────────────────────────────",
    ...result.monthlyReturns.map(
      (m) => `  ${m.month}:  ${m.return >= 0 ? "+" : ""}${m.return.toFixed(2)}%  (${m.trades} trades)`
    ),
    "",
    "═══════════════════════════════════════════════════════",
  ];

  downloadFile(lines.join("\n"), `gold_regime_report_${formatDate(result.createdAt)}.txt`, "text/plain");
}

function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
