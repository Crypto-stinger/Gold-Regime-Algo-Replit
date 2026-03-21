import pg from "pg";
import type { BacktestResult, Candle, SavedStrategy } from "../shared/schema";

export interface IStorage {
  saveBacktestResult(result: BacktestResult): Promise<BacktestResult>;
  getBacktestResult(id: string): Promise<BacktestResult | undefined>;
  listBacktestResults(): Promise<BacktestResult[]>;
  deleteBacktestResult(id: string): Promise<void>;
  upsertCandles(timeframe: string, candles: Candle[]): Promise<number>;
  getCandles(timeframe: string): Promise<Candle[]>;
  getCandleCount(timeframe: string): Promise<number>;
  getCandleDateRange(timeframe: string): Promise<{ from: string; to: string } | null>;
  saveStrategy(strategy: SavedStrategy): Promise<SavedStrategy>;
  getStrategy(id: string): Promise<SavedStrategy | undefined>;
  getStrategyByName(name: string): Promise<SavedStrategy | undefined>;
  listStrategies(): Promise<SavedStrategy[]>;
  deleteStrategy(id: string): Promise<void>;
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  max: 10,
});

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL pool error (non-fatal):", err.message);
});

const priceTableReady = (async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS price_data (
      id SERIAL PRIMARY KEY,
      timeframe TEXT NOT NULL,
      timestamp TIMESTAMPTZ NOT NULL,
      open NUMERIC NOT NULL,
      high NUMERIC NOT NULL,
      low NUMERIC NOT NULL,
      close NUMERIC NOT NULL,
      UNIQUE (timeframe, timestamp)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS saved_strategies (
      id VARCHAR(64) PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      config JSONB NOT NULL,
      stats JSONB NOT NULL,
      diagnostics JSONB,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
})().catch((err) => console.error("Failed to create tables:", err));

export class DatabaseStorage implements IStorage {
  async upsertCandles(timeframe: string, candles: Candle[]): Promise<number> {
    await priceTableReady;
    if (candles.length === 0) return 0;
    const batchSize = 500;
    let inserted = 0;
    for (let i = 0; i < candles.length; i += batchSize) {
      const batch = candles.slice(i, i + batchSize);
      const values: any[] = [];
      const placeholders: string[] = [];
      batch.forEach((c, idx) => {
        const offset = idx * 6;
        placeholders.push(
          `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6})`
        );
        values.push(timeframe, c.timestamp, c.open, c.high, c.low, c.close);
      });
      const result = await pool.query(
        `INSERT INTO price_data (timeframe, timestamp, open, high, low, close)
         VALUES ${placeholders.join(", ")}
         ON CONFLICT (timeframe, timestamp) DO NOTHING`,
        values
      );
      inserted += result.rowCount ?? 0;
    }
    return inserted;
  }

  async getCandles(timeframe: string): Promise<Candle[]> {
    await priceTableReady;
    const { rows } = await pool.query(
      `SELECT timestamp, open, high, low, close FROM price_data
       WHERE timeframe = $1 ORDER BY timestamp ASC`,
      [timeframe]
    );
    return rows.map((r: any) => ({
      timestamp: r.timestamp instanceof Date ? r.timestamp.toISOString() : r.timestamp,
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
    }));
  }

  async getCandleCount(timeframe: string): Promise<number> {
    await priceTableReady;
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM price_data WHERE timeframe = $1`,
      [timeframe]
    );
    return rows[0].count;
  }

  async getCandleDateRange(timeframe: string): Promise<{ from: string; to: string } | null> {
    await priceTableReady;
    const { rows } = await pool.query(
      `SELECT MIN(timestamp) AS min_ts, MAX(timestamp) AS max_ts FROM price_data WHERE timeframe = $1`,
      [timeframe]
    );
    if (!rows[0].min_ts) return null;
    const fmt = (v: any) => (v instanceof Date ? v.toISOString() : v);
    return { from: fmt(rows[0].min_ts), to: fmt(rows[0].max_ts) };
  }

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

  async saveStrategy(strategy: SavedStrategy): Promise<SavedStrategy> {
    await priceTableReady;
    await pool.query(
      `INSERT INTO saved_strategies (id, name, category, config, stats, diagnostics, notes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         category = EXCLUDED.category,
         config = EXCLUDED.config,
         stats = EXCLUDED.stats,
         diagnostics = EXCLUDED.diagnostics,
         notes = EXCLUDED.notes`,
      [
        strategy.id,
        strategy.name,
        strategy.category,
        JSON.stringify(strategy.config),
        JSON.stringify(strategy.stats),
        strategy.diagnostics ? JSON.stringify(strategy.diagnostics) : null,
        strategy.notes || null,
        strategy.createdAt,
      ]
    );
    return strategy;
  }

  async getStrategy(id: string): Promise<SavedStrategy | undefined> {
    await priceTableReady;
    const { rows } = await pool.query(`SELECT * FROM saved_strategies WHERE id = $1`, [id]);
    if (rows.length === 0) return undefined;
    return this.rowToStrategy(rows[0]);
  }

  async getStrategyByName(name: string): Promise<SavedStrategy | undefined> {
    await priceTableReady;
    const { rows } = await pool.query(`SELECT * FROM saved_strategies WHERE LOWER(name) = LOWER($1) LIMIT 1`, [name]);
    if (rows.length === 0) return undefined;
    return this.rowToStrategy(rows[0]);
  }

  async listStrategies(): Promise<SavedStrategy[]> {
    await priceTableReady;
    const { rows } = await pool.query(`SELECT * FROM saved_strategies ORDER BY created_at DESC`);
    return rows.map((row: any) => this.rowToStrategy(row));
  }

  async deleteStrategy(id: string): Promise<void> {
    await priceTableReady;
    await pool.query(`DELETE FROM saved_strategies WHERE id = $1`, [id]);
  }

  private rowToStrategy(row: any): SavedStrategy {
    return {
      id: row.id,
      name: row.name,
      category: row.category || '',
      config: row.config,
      stats: row.stats,
      diagnostics: row.diagnostics || undefined,
      notes: row.notes || undefined,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    };
  }
}

export const storage = new DatabaseStorage();
