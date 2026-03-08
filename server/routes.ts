import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { runBacktest } from "./backtest";
import { backtestConfigSchema } from "../shared/schema";

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  app.post("/api/backtest", async (req, res) => {
    try {
      const { config: rawConfig, data: uploadedData } = req.body;
      const parsed = backtestConfigSchema.safeParse(rawConfig ?? req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid config", details: parsed.error.flatten() });
      }
      const result = runBacktest(parsed.data, uploadedData);
      await storage.saveBacktestResult(result);
      res.json(result);
    } catch (err: any) {
      console.error("Backtest error:", err);
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/backtests", async (req, res) => {
    const results = await storage.listBacktestResults();
    const summaries = results.map(({ trades, equityCurve, ...rest }) => ({
      ...rest,
      tradeCount: trades.length,
    }));
    res.json(summaries);
  });

  app.get("/api/backtest/:id", async (req, res) => {
    const result = await storage.getBacktestResult(req.params.id);
    if (!result) return res.status(404).json({ error: "Not found" });
    res.json(result);
  });

  app.delete("/api/backtest/:id", async (req, res) => {
    await storage.deleteBacktestResult(req.params.id);
    res.json({ success: true });
  });

  // ─── Export endpoints ──────────────────────────────────────────────
  app.get("/api/backtest/:id/export/csv", async (req, res) => {
    const result = await storage.getBacktestResult(req.params.id);
    if (!result) return res.status(404).json({ error: "Not found" });

    const headers = [
      "Entry Date", "Exit Date", "Side", "Regime", "Entry Reason", "Exit Reason",
      "Entry Price", "Exit Price", "Stop Loss", "Take Profit", "P&L", "Result R", "Balance"
    ];
    const rows = result.trades.map((t) => [
      t.entryTime.substring(0, 19), t.exitTime.substring(0, 19),
      t.side, t.regime, t.entryReason, t.exitReason,
      t.entryPrice.toFixed(2), t.exitPrice.toFixed(2),
      t.stopLoss.toFixed(2), t.takeProfit.toFixed(2),
      t.pnl.toFixed(2), t.resultR.toFixed(2), t.balance.toFixed(2),
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="gold_regime_trades_${result.createdAt.substring(0, 10)}.csv"`);
    res.send(csv);
  });

  app.get("/api/backtest/:id/export/json", async (req, res) => {
    const result = await storage.getBacktestResult(req.params.id);
    if (!result) return res.status(404).json({ error: "Not found" });
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="gold_regime_results_${result.createdAt.substring(0, 10)}.json"`);
    res.send(JSON.stringify(result, null, 2));
  });

  app.get("/api/backtest/:id/export/txt", async (req, res) => {
    const result = await storage.getBacktestResult(req.params.id);
    if (!result) return res.status(404).json({ error: "Not found" });

    const s = result.stats;
    const c = result.config;
    const lines = [
      "===================================================",
      "       GOLD REGIME LAB v2 - BACKTEST REPORT        ",
      "===================================================",
      "",
      `Date Generated: ${new Date(result.createdAt).toLocaleString()}`,
      `Data Source:     ${result.dataSource}`,
      "",
      "--- Configuration ------------------------------------",
      `  Starting Balance:    $${c.startingBalance.toLocaleString()}`,
      `  Lot Size:            ${c.lotSize}`,
      `  ATR Period:          ${c.atrPeriod}`,
      `  ATR Stop Multiplier: ${c.atrStopMultiplier}x`,
      `  Reward:Risk Ratio:   ${c.rewardRatio}:1`,
      `  Range Width Bars:    ${c.rangeWidthBars}`,
      `  Midpoint Band:       ${(c.midpointBandPct * 100).toFixed(0)}%`,
      `  Wick Ratio:          ${c.wickRatio}`,
      `  Session:             ${c.sessionMode}`,
      `  Max Trades/Day:      ${c.maxTradesPerDay}`,
      "",
      "--- Performance Summary ------------------------------",
      `  Final Balance:       $${s.finalBalance.toLocaleString()}`,
      `  Net P&L:             $${s.netPnl >= 0 ? "+" : ""}${s.netPnl.toFixed(2)} (${s.returnPct >= 0 ? "+" : ""}${s.returnPct}%)`,
      `  Profit Factor:       ${s.profitFactor}x`,
      `  Average R:           ${s.avgR}R`,
      `  Max Drawdown:        $${s.maxDrawdown.toFixed(2)} (${s.maxDrawdownPct.toFixed(1)}%)`,
      "",
      "--- Trade Statistics ---------------------------------",
      `  Total Trades:        ${s.totalTrades}`,
      `  Wins / Losses:       ${s.wins} / ${s.losses}`,
      `  Win Rate:            ${s.winRate}%`,
      `  Consec. Wins:        ${s.consecutiveWins}`,
      `  Consec. Losses:      ${s.consecutiveLosses}`,
      "",
      "--- Regime Breakdown ---------------------------------",
      `  Range Trades:        ${s.rangeTrades} (Win: ${s.rangeWinRate}%) P&L: $${s.rangePnl.toFixed(2)}`,
      `  Trend Trades:        ${s.trendTrades} (Win: ${s.trendWinRate}%) P&L: $${s.trendPnl.toFixed(2)}`,
      `  No-Trade Bars:       ${s.noTradeBarCount}`,
      "",
      "--- Regime Bar Counts --------------------------------",
      `  Range bars:          ${result.regimeCounts.range}`,
      `  Trend bars:          ${result.regimeCounts.trend}`,
      `  No-trade bars:       ${result.regimeCounts.no_trade}`,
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
