import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { runBacktest } from "./backtest";
import { backtestConfigSchema } from "../shared/schema";

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  // Run a backtest
  app.post("/api/backtest", async (req, res) => {
    try {
      const parsed = backtestConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid config", details: parsed.error.flatten() });
      }
      const config = parsed.data;
      const result = runBacktest(config);
      await storage.saveBacktestResult(result);
      res.json(result);
    } catch (err: any) {
      console.error("Backtest error:", err);
      res.status(500).json({ error: err.message });
    }
  });

  // List all backtest results (without trades array for list view)
  app.get("/api/backtests", async (req, res) => {
    const results = await storage.listBacktestResults();
    const summaries = results.map(({ trades, equityCurve, ...rest }) => ({
      ...rest,
      tradeCount: trades.length,
    }));
    res.json(summaries);
  });

  // Get a single backtest result
  app.get("/api/backtest/:id", async (req, res) => {
    const result = await storage.getBacktestResult(req.params.id);
    if (!result) return res.status(404).json({ error: "Not found" });
    res.json(result);
  });

  // Delete a backtest result
  app.delete("/api/backtest/:id", async (req, res) => {
    await storage.deleteBacktestResult(req.params.id);
    res.json({ success: true });
  });

  // Export backtest as CSV
  app.get("/api/backtest/:id/export/csv", async (req, res) => {
    const result = await storage.getBacktestResult(req.params.id);
    if (!result) return res.status(404).json({ error: "Not found" });

    const headers = [
      "Entry Date", "Exit Date", "Direction", "Regime", "Entry Price", "Exit Price",
      "Stop Loss", "Take Profit", "Risk $", "P&L", "P&L %", "Result", "Balance", "Holding Hours"
    ];
    const rows = result.trades.map((t) => [
      t.entryTime.substring(0, 10), t.exitTime.substring(0, 10),
      t.direction, t.regime,
      t.entryPrice.toFixed(2), t.exitPrice.toFixed(2),
      t.stopLoss.toFixed(2), t.takeProfit.toFixed(2),
      t.riskAmount.toFixed(2), t.pnl.toFixed(2), t.pnlPercent.toFixed(2),
      t.result, t.balance.toFixed(2), t.holdingHours.toString(),
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="gold_regime_trades_${result.createdAt.substring(0, 10)}.csv"`);
    res.send(csv);
  });

  // Export backtest as JSON
  app.get("/api/backtest/:id/export/json", async (req, res) => {
    const result = await storage.getBacktestResult(req.params.id);
    if (!result) return res.status(404).json({ error: "Not found" });

    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="gold_regime_results_${result.createdAt.substring(0, 10)}.json"`);
    res.send(JSON.stringify(result, null, 2));
  });

  // Export backtest as TXT summary
  app.get("/api/backtest/:id/export/txt", async (req, res) => {
    const result = await storage.getBacktestResult(req.params.id);
    if (!result) return res.status(404).json({ error: "Not found" });

    const s = result.stats;
    const c = result.config;
    const lines = [
      "===================================================",
      "       GOLD REGIME LAB - BACKTEST REPORT           ",
      "===================================================",
      "",
      `Date Generated: ${new Date(result.createdAt).toLocaleString()}`,
      `Period: ${c.fromDate} to ${c.toDate}`,
      "",
      "--- Configuration ------------------------------------",
      `  Starting Balance:    $${c.startingBalance.toLocaleString()}`,
      `  Risk Per Trade:      ${c.riskPercent}%`,
      `  Reward:Risk Ratio:   ${c.rewardRatio}:1`,
      `  ATR Period:          ${c.atrPeriod}`,
      `  ATR Stop Multiplier: ${c.atrMultiplier}x`,
      `  Regime Threshold:    ${c.regimeThreshold}x`,
      "",
      "--- Performance Summary ------------------------------",
      `  Final Balance:       $${s.finalBalance.toLocaleString()}`,
      `  Total P&L:           $${s.totalPnl >= 0 ? "+" : ""}${s.totalPnl.toFixed(2)} (${s.totalPnlPercent >= 0 ? "+" : ""}${s.totalPnlPercent}%)`,
      `  Profit Factor:       ${s.profitFactor}x`,
      `  Sharpe Ratio:        ${s.sharpeRatio}`,
      `  Expectancy:          $${s.expectancy.toFixed(2)} / trade`,
      "",
      "--- Trade Statistics ---------------------------------",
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
      "--- Drawdown -----------------------------------------",
      `  Max Drawdown:        $${s.maxDrawdown.toFixed(2)} (${s.maxDrawdownPercent}%)`,
      "",
      "--- Regime Breakdown ---------------------------------",
      `  Trend Trades:        ${s.trendTrades} (Win Rate: ${s.trendWinRate}%)`,
      `  Range Trades:        ${s.rangeTrades} (Win Rate: ${s.rangeWinRate}%)`,
      "",
      "--- Monthly Returns ----------------------------------",
      ...result.monthlyReturns.map(
        (m) => `  ${m.month}:  ${m.return >= 0 ? "+" : ""}${m.return.toFixed(2)}%  (${m.trades} trades)`
      ),
      "",
      "===================================================",
    ];

    res.setHeader("Content-Type", "text/plain");
    res.setHeader("Content-Disposition", `attachment; filename="gold_regime_report_${result.createdAt.substring(0, 10)}.txt"`);
    res.send(lines.join("\n"));
  });

  return httpServer;
}
