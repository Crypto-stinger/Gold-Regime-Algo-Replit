import pg from "pg";
import type { BacktestResult } from "../shared/schema";

export interface IStorage {
  saveBacktestResult(result: BacktestResult): Promise<BacktestResult>;
  getBacktestResult(id: string): Promise<BacktestResult | undefined>;
  listBacktestResults(): Promise<BacktestResult[]>;
  deleteBacktestResult(id: string): Promise<void>;
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

export class DatabaseStorage implements IStorage {
  async saveBacktestResult(result: BacktestResult): Promise<BacktestResult> {
    await pool.query(
      `INSERT INTO backtest_results (id, config, trades, stats, equity_curve, regime_counts, monthly_returns, diagnostics, data_source, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO UPDATE SET
         config = EXCLUDED.config,
         trades = EXCLUDED.trades,
         stats = EXCLUDED.stats,
         equity_curve = EXCLUDED.equity_curve,
         regime_counts = EXCLUDED.regime_counts,
         monthly_returns = EXCLUDED.monthly_returns,
         diagnostics = EXCLUDED.diagnostics,
         data_source = EXCLUDED.data_source`,
      [
        result.id,
        JSON.stringify(result.config),
        JSON.stringify(result.trades),
        JSON.stringify(result.stats),
        JSON.stringify(result.equityCurve),
        JSON.stringify(result.regimeCounts),
        JSON.stringify(result.monthlyReturns),
        JSON.stringify(result.diagnostics),
        result.dataSource,
        result.createdAt,
      ]
    );
    return result;
  }

  async getBacktestResult(id: string): Promise<BacktestResult | undefined> {
    const { rows } = await pool.query(
      `SELECT * FROM backtest_results WHERE id = $1`,
      [id]
    );
    if (rows.length === 0) return undefined;
    return this.rowToResult(rows[0]);
  }

  async listBacktestResults(): Promise<BacktestResult[]> {
    const { rows } = await pool.query(
      `SELECT * FROM backtest_results ORDER BY created_at DESC`
    );
    return rows.map((row) => this.rowToResult(row));
  }

  async deleteBacktestResult(id: string): Promise<void> {
    await pool.query(`DELETE FROM backtest_results WHERE id = $1`, [id]);
  }

  private rowToResult(row: any): BacktestResult {
    const defaultDiagnostics = {
      blockedBySession: 0,
      blockedByNews: 0,
      blockedByGap: 0,
      blockedByMidpointBand: 0,
      blockedByRetestDistance: 0,
      blockedByWickRatio: 0,
      blockedByCompression: 0,
      blockedByExpansion: 0,
      blockedByMaxTradesPerDay: 0,
      blockedByMaxDrawdown: 0,
      blockedByDailyLossLimit: 0,
      blockedByConsecutiveLossLimit: 0,
      reducedSizeAfterLossCount: 0,
      atrScaledRiskCount: 0,
      secondTradeReducedRiskCount: 0,
      buyCandidates: 0,
      sellCandidates: 0,
      acceptedBuyTrades: 0,
      acceptedSellTrades: 0,
    };
    return {
      id: row.id,
      config: row.config,
      trades: row.trades,
      stats: row.stats,
      equityCurve: row.equity_curve,
      regimeCounts: row.regime_counts,
      monthlyReturns: row.monthly_returns,
      diagnostics: { ...defaultDiagnostics, ...(row.diagnostics ?? {}) },
      dataSource: row.data_source,
      createdAt: row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at,
    };
  }
}

export const storage = new DatabaseStorage();
