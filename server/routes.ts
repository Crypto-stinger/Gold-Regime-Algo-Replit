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

  return httpServer;
}
