import pg from "pg";
import type { BacktestResult, Candle, SavedStrategy } from "../shared/schema";
import { HARD_LIMITS } from "./hard-limits";
import { isFinitePositive } from "./price-safety";

export type JournalEntry = {
  id: string;
  createdAt: string;
  source: "analysis" | "chat";
  suggestions: Array<{
    parameter: string;
    fromValue: string | number | boolean;
    toValue: string | number | boolean;
    rationale: string;
  }>;
  beforeBacktestId?: string;
  beforeStats?: { returnPct: number; maxDrawdownPct: number; winRate: number; totalTrades: number; profitFactor: number };
  afterBacktestId?: string;
  afterStats?: { returnPct: number; maxDrawdownPct: number; winRate: number; totalTrades: number; profitFactor: number };
  outcome?: "improved" | "worsened" | "mixed" | "pending";
  learnings?: string;
};

export type LockedParamsProposal = {
  id: string;
  createdAt: string;
  source: string;
  currentParams: Record<string, any>;
  proposedParams: Record<string, any>;
  changedKeys: string[];
  currentStats: { returnPct: number; maxDrawdownPct: number; winRate: number; totalTrades: number; profitFactor: number };
  proposedStats: { returnPct: number; maxDrawdownPct: number; winRate: number; totalTrades: number; profitFactor: number };
  rationale: string;
  status: "pending" | "approved" | "rejected";
  backtestId?: string;
};

export type DailyReviewAdjustment = {
  key: string;
  from: any;
  to: any;
  rationale: string;
  expectedEffect: string;
};

export type TradePlanInput = {
  planDate: string;
  direction: string;
  entryLow: number | null;
  entryHigh: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  riskPerTrade?: string | null;
  regime?: string | null;
  reasoning?: string | null;
  raw?: Record<string, any>;
};

export type DailyReview = {
  id?: number;
  createdAt?: string;
  reviewDate: string;
  summary: string;
  noTradeReason?: string | null;
  lossAnalysis: any[];
  profitAnalysis: any[];
  dayStats: Record<string, any>;
  proposedAdjustment?: DailyReviewAdjustment | null;
  proposalId?: string | null;
  report: Record<string, any>;
  status: string;
};

export interface IStorage {
  saveBacktestResult(result: BacktestResult): Promise<BacktestResult>;
  insertBacktestIfNotExists(result: BacktestResult): Promise<boolean>;
  getBacktestResult(id: string): Promise<BacktestResult | undefined>;
  listBacktestResults(): Promise<BacktestResult[]>;
  deleteBacktestResult(id: string): Promise<void>;
  archiveBacktestResult(id: string, reason?: string): Promise<void>;
  restoreBacktestResult(id: string): Promise<void>;
  listArchivedBacktests(): Promise<BacktestResult[]>;
  labelBacktestResult(id: string, label: string): Promise<void>;
  logStrategyChange(entry: { backtestId?: string; action: string; description?: string; configSnapshot?: any; statsSnapshot?: any; previousBestId?: string; previousBestStats?: any }): Promise<void>;
  getStrategyChangelog(): Promise<any[]>;
  upsertCandles(timeframe: string, candles: Candle[]): Promise<number>;
  getCandles(timeframe: string): Promise<Candle[]>;
  getCandleCount(timeframe: string): Promise<number>;
  getCandleDateRange(timeframe: string): Promise<{ from: string; to: string } | null>;
  saveStrategy(strategy: SavedStrategy): Promise<SavedStrategy>;
  getStrategy(id: string): Promise<SavedStrategy | undefined>;
  getStrategyByName(name: string): Promise<SavedStrategy | undefined>;
  listStrategies(): Promise<SavedStrategy[]>;
  deleteStrategy(id: string): Promise<void>;
  saveJournalEntry(entry: JournalEntry): Promise<JournalEntry>;
  insertJournalIfNotExists(entry: JournalEntry): Promise<boolean>;
  updateJournalEntry(id: string, updates: Partial<JournalEntry>): Promise<void>;
  listJournalEntries(limit?: number): Promise<JournalEntry[]>;
  getLatestPendingJournal(): Promise<JournalEntry | undefined>;
  getLockedParams(): Promise<Record<string, any> | null>;
  setLockedParams(params: Record<string, any>): Promise<void>;
  appendChatMessage(entry: { role: string; content: string; actions?: any }): Promise<void>;
  listChatMessages(limit?: number): Promise<Array<{ role: string; content: string; actions?: any }>>;
  clearChatMessages(): Promise<void>;
  saveLockedParamsProposal(proposal: LockedParamsProposal): Promise<void>;
  getLockedParamsProposal(id: string): Promise<LockedParamsProposal | undefined>;
  listLockedParamsProposals(): Promise<LockedParamsProposal[]>;
  updateLockedParamsProposalStatus(id: string, status: "approved" | "rejected"): Promise<void>;
  saveDailyReview(review: DailyReview): Promise<number | null>;
  getDailyReviewByDate(reviewDate: string): Promise<DailyReview | undefined>;
  saveTradePlan(plan: TradePlanInput): Promise<number | null>;
  getActiveTradePlan(): Promise<any | null>;
  listDailyReviews(opts?: { from?: string; to?: string; limit?: number }): Promise<DailyReview[]>;
  getDailyReview(id: number): Promise<DailyReview | undefined>;
  saveParamChangelog(entry: { source: string; changedKeys: string[]; oldValues: Record<string, any>; newValues: Record<string, any>; rationale: string; fullParams: Record<string, any> }): Promise<void>;
  listParamChangelog(limit?: number): Promise<any[]>;
  saveOperatorAudit(entry: { action: string; userId?: string | null; email?: string | null; success?: boolean; details?: Record<string, any> }): Promise<void>;
  listOperatorAudit(limit?: number): Promise<any[]>;
  getScoutSettings(): Promise<{ mode: "strict" | "shadow" | "adaptive"; killSwitch: boolean; minConfidence: number; intervalMinutes: number }>;
  setScoutSettings(updates: Partial<{ mode: "strict" | "shadow" | "adaptive"; killSwitch: boolean; minConfidence: number; intervalMinutes: number }>): Promise<void>;
  saveAiOverride(entry: { mode: string; proposal: any; context: any; reasoning: string; confidence: number; executed: boolean; rejectionReason?: string; positionId?: number | null }): Promise<number>;
  updateAiOverrideOutcome(positionId: number, outcome: string, pnl: number): Promise<void>;
  listAiOverrides(limit?: number): Promise<any[]>;
  getAiOverrideStats(): Promise<{ totalProposals: number; executed: number; shadow: number; rejected: number; closedTrades: number; wins: number; losses: number; winRate: number; totalPnl: number; avgConfidence: number }>;
  saveLearnedKnowledge(entry: { content: string; summary?: string | null; ideaCount?: number; outcomeCount?: number }): Promise<number | null>;
  getLatestLearnedKnowledge(): Promise<LearnedKnowledge | null>;
  listLearnedKnowledge(limit?: number): Promise<LearnedKnowledge[]>;
  restoreLearnedKnowledge(id: number): Promise<LearnedKnowledge | null>;
  getLiveTrade(id: string): Promise<any | null>;
  listClosedLiveTradesForBrokerRepair(): Promise<any[]>;
  applyBrokerTradeRepair(repair: {
    tradeId: number; positionId: string; pnl: number; exitPrice?: number; entryPrice?: number;
    closedAt?: string; brokerDealIds: string[]; reason: string;
  }): Promise<void>;
  saveTradeRepairAudit(entry: {
    tradeId?: number | null; positionId?: string | null; action: string; before?: Record<string, any>;
    after?: Record<string, any>; brokerDealIds?: string[]; details?: Record<string, any>;
  }): Promise<void>;
  saveMorningBriefing(b: { briefingDate?: string | null; headline?: string | null; briefing: Record<string, any>; markets?: Record<string, any>[] }): Promise<number | null>;
  listMorningBriefings(opts?: { from?: string; to?: string; date?: string; limit?: number }): Promise<any[]>;
  getMorningBriefing(id: number): Promise<any | undefined>;
  getLatestUngradedBriefing(sinceISO: string): Promise<any | undefined>;
  updateMorningBriefingGrade(id: number, g: { accuracyScore: number; gradeNotes: string }): Promise<void>;
  getMorningWatchlist(): Promise<string[]>;
  setMorningWatchlist(symbols: string[]): Promise<void>;
  createDemoExperimentRun(run: {
    id: string;
    profileId: string;
    profileVersion: string;
    profileName: string;
    accountId: number;
    symbol?: string;
    config: Record<string, any>;
    assumptions: string[];
    initialBalance?: number | null;
    metadata?: Record<string, any>;
  }): Promise<any>;
  getDemoExperimentRun(id: string): Promise<any | null>;
  listDemoExperimentRuns(): Promise<any[]>;
  updateDemoExperimentRun(id: string, updates: {
    status?: string;
    symbolId?: number | null;
    initialBalance?: number | null;
    lastBalance?: number | null;
    pauseReason?: string | null;
    metadata?: Record<string, any>;
    startedAt?: Date | null;
    stoppedAt?: Date | null;
  }): Promise<void>;
  upsertDemoExperimentAllowedAccount(account: {
    accountId: number;
    traderLogin?: string | null;
    brokerName?: string | null;
    isDemo: boolean;
    metadata?: Record<string, any>;
  }): Promise<void>;
  getDemoExperimentAllowedAccount(accountId: number): Promise<any | null>;
  recordDemoExperimentOrder(order: {
    runId: string;
    accountId: number;
    label: string;
    side: string;
    symbolId: number;
    volume: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    status: string;
    orderId?: string | number | null;
    payload?: Record<string, any>;
  }): Promise<void>;
  updateDemoExperimentOrder(label: string, updates: {
    status: string;
    positionId?: string | null;
    orderId?: string | number | null;
    payload?: Record<string, any>;
  }): Promise<void>;
  countDemoExperimentOrderAttempts(runId: string, since: Date): Promise<number>;
  listDemoExperimentUnresolvedOrders(runId: string): Promise<any[]>;
  recordDemoExperimentEvent(event: {
    runId: string;
    accountId: number;
    eventType: string;
    severity?: string;
    reason?: string | null;
    recordKey?: string | null;
    payload?: Record<string, any>;
  }): Promise<void>;
  upsertDemoExperimentTrade(trade: {
    runId: string;
    accountId: number;
    positionId: string;
    label?: string | null;
    side: string;
    status: string;
    entryPrice?: number | null;
    exitPrice?: number | null;
    volume?: number | null;
    stopLoss?: number | null;
    takeProfit?: number | null;
    pnl?: number | null;
    openedAt?: Date | null;
    closedAt?: Date | null;
    details?: Record<string, any>;
  }): Promise<void>;
  listDemoExperimentTrades(runId: string, limit?: number): Promise<any[]>;
  getDemoExperimentSummary(): Promise<any[]>;
}

export type LearnedKnowledge = {
  id: number;
  createdAt: string;
  content: string;
  summary: string | null;
  ideaCount: number;
  outcomeCount: number;
};

const isProduction = process.env.NODE_ENV === "production";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  idleTimeoutMillis: isProduction ? 20000 : 30000,
  connectionTimeoutMillis: isProduction ? 15000 : 10000,
  max: isProduction ? 5 : 10,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  allowExitOnIdle: false,
});

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL pool error (non-fatal):", err.message);
});

async function queryWithRetry(sql: string, params?: any[], retries = 3): Promise<pg.QueryResult> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await pool.query(sql, params);
    } catch (err: any) {
      const isConnectionError = err.message?.includes("terminated") ||
        err.message?.includes("timeout") ||
        err.message?.includes("ECONNRESET") ||
        err.message?.includes("Connection refused") ||
        err.code === "57P01" || err.code === "08006" || err.code === "08003";
      if (isConnectionError && attempt < retries) {
        console.warn(`[DB] Query failed (attempt ${attempt}/${retries}): ${err.message}. Retrying in ${attempt * 1000}ms...`);
        await new Promise(r => setTimeout(r, attempt * 1000));
        continue;
      }
      throw err;
    }
  }
  throw new Error("queryWithRetry: unreachable");
}

// Unit tests import this module transitively (ctrader-api → system-watchdog →
// routes → storage) but never touch the DB. SKIP_DB_INIT (or NODE_ENV=test)
// short-circuits all startup DB work so `npm test` is truly connection-free and
// never prints "[DB] Connection check failed" / "Failed to create tables".
const SKIP_DB_INIT =
  process.env.SKIP_DB_INIT === "true" || process.env.NODE_ENV === "test";

const priceTableReady: Promise<void> = SKIP_DB_INIT
  ? Promise.resolve()
  : (async () => {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await pool.query(`SELECT 1`);
      break;
    } catch (err: any) {
      console.warn(`[DB] Connection check failed (attempt ${attempt}/5): ${err.message}`);
      if (attempt === 5) throw err;
      await new Promise(r => setTimeout(r, attempt * 2000));
    }
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS price_data (
      id SERIAL PRIMARY KEY,
      timeframe TEXT NOT NULL,
      timestamp TIMESTAMPTZ NOT NULL,
      open NUMERIC NOT NULL,
      high NUMERIC NOT NULL,
      low NUMERIC NOT NULL,
      close NUMERIC NOT NULL,
      volume NUMERIC DEFAULT 0,
      UNIQUE (timeframe, timestamp)
    )
  `);
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE price_data ADD COLUMN IF NOT EXISTS volume NUMERIC DEFAULT 0;
    EXCEPTION WHEN duplicate_column THEN NULL;
    END $$;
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
  await pool.query(`
    CREATE TABLE IF NOT EXISTS optimization_journal (
      id VARCHAR(64) PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      source TEXT NOT NULL DEFAULT 'chat',
      suggestions JSONB NOT NULL DEFAULT '[]',
      before_backtest_id VARCHAR(64),
      before_stats JSONB,
      after_backtest_id VARCHAR(64),
      after_stats JSONB,
      outcome TEXT DEFAULT 'pending',
      learnings TEXT
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS backtest_results (
      id VARCHAR(64) PRIMARY KEY,
      config JSONB NOT NULL,
      trades JSONB NOT NULL DEFAULT '[]',
      stats JSONB NOT NULL,
      equity_curve JSONB NOT NULL DEFAULT '[]',
      regime_counts JSONB,
      monthly_returns JSONB,
      diagnostics JSONB,
      data_source TEXT,
      archived BOOLEAN NOT NULL DEFAULT FALSE,
      archive_reason TEXT,
      label TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE backtest_results ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT FALSE`);
  await pool.query(`ALTER TABLE backtest_results ADD COLUMN IF NOT EXISTS archive_reason TEXT`);
  await pool.query(`ALTER TABLE backtest_results ADD COLUMN IF NOT EXISTS label TEXT`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS strategy_changelog (
      id SERIAL PRIMARY KEY,
      backtest_id VARCHAR(64),
      action TEXT NOT NULL,
      description TEXT,
      config_snapshot JSONB,
      stats_snapshot JSONB,
      previous_best_id VARCHAR(64),
      previous_best_stats JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS locked_params (
      key VARCHAR(64) PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS locked_params_proposals (
      id VARCHAR(64) PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      source TEXT NOT NULL DEFAULT 'ai',
      current_params JSONB NOT NULL,
      proposed_params JSONB NOT NULL,
      changed_keys JSONB NOT NULL DEFAULT '[]',
      current_stats JSONB NOT NULL,
      proposed_stats JSONB NOT NULL,
      rationale TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      backtest_id VARCHAR(64)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS param_changelog (
      id SERIAL PRIMARY KEY,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      source TEXT NOT NULL DEFAULT 'user',
      changed_keys JSONB NOT NULL DEFAULT '[]',
      old_values JSONB NOT NULL DEFAULT '{}',
      new_values JSONB NOT NULL DEFAULT '{}',
      rationale TEXT NOT NULL DEFAULT '',
      full_params JSONB NOT NULL DEFAULT '{}'
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS operator_audit_log (
      id SERIAL PRIMARY KEY,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      action TEXT NOT NULL,
      user_id TEXT,
      email TEXT,
      success BOOLEAN NOT NULL DEFAULT TRUE,
      details JSONB NOT NULL DEFAULT '{}'
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS analyst_ideas (
      id SERIAL PRIMARY KEY,
      source TEXT NOT NULL DEFAULT 'goldviewfx',
      title TEXT NOT NULL,
      url TEXT NOT NULL UNIQUE,
      content TEXT NOT NULL,
      chart_url TEXT,
      video_url TEXT,
      published_at TEXT,
      fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id SERIAL PRIMARY KEY,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      actions JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE analyst_ideas ADD COLUMN IF NOT EXISTS chart_url TEXT`);
  await pool.query(`ALTER TABLE analyst_ideas ADD COLUMN IF NOT EXISTS video_url TEXT`);
  await pool.query(`ALTER TABLE analyst_ideas ADD COLUMN IF NOT EXISTS published_at TEXT`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS market_observations (
      id SERIAL PRIMARY KEY,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      price NUMERIC NOT NULL,
      bid NUMERIC,
      ask NUMERIC,
      spread NUMERIC,
      atr_h1 NUMERIC,
      atr_h4 NUMERIC,
      regime TEXT,
      range_high NUMERIC,
      range_low NUMERIC,
      session TEXT,
      conditions JSONB NOT NULL DEFAULT '{}',
      notes TEXT
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS trade_decisions (
      id SERIAL PRIMARY KEY,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      decision TEXT NOT NULL,
      side TEXT,
      price NUMERIC NOT NULL,
      regime TEXT,
      conditions JSONB NOT NULL DEFAULT '{}',
      block_reason TEXT,
      signal_details JSONB,
      market_context JSONB NOT NULL DEFAULT '{}',
      outcome TEXT,
      pnl NUMERIC,
      notes TEXT,
      broker_order_label TEXT
    )
  `);
  await pool.query(`ALTER TABLE trade_decisions ADD COLUMN IF NOT EXISTS broker_position_id TEXT`);
  await pool.query(`ALTER TABLE trade_decisions ADD COLUMN IF NOT EXISTS broker_order_label TEXT`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS live_trades (
      id SERIAL PRIMARY KEY,
      opened_at TIMESTAMPTZ NOT NULL,
      closed_at TIMESTAMPTZ,
      side TEXT NOT NULL,
      entry_price NUMERIC NOT NULL,
      exit_price NUMERIC,
      volume NUMERIC NOT NULL DEFAULT 100,
      stop_loss NUMERIC,
      take_profit NUMERIC,
      pnl NUMERIC,
      status TEXT NOT NULL DEFAULT 'open',
      regime TEXT,
      source TEXT NOT NULL DEFAULT 'bot',
      ctrader_position_id TEXT,
      ctrader_deal_id TEXT,
      notes TEXT,
      original_volume NUMERIC,
      original_stop NUMERIC,
      tp1_done BOOLEAN DEFAULT FALSE,
      tp1_at TIMESTAMPTZ,
      trail_anchor NUMERIC,
      partial_pnl NUMERIC DEFAULT 0,
      symbol TEXT NOT NULL DEFAULT 'XAUUSD',
      trade_decision_id INTEGER,
      pnl_reconciled_at TIMESTAMPTZ
    )
  `);
  await pool.query(`ALTER TABLE live_trades ADD COLUMN IF NOT EXISTS original_volume NUMERIC`);
  await pool.query(`ALTER TABLE live_trades ADD COLUMN IF NOT EXISTS original_stop NUMERIC`);
  await pool.query(`ALTER TABLE live_trades ADD COLUMN IF NOT EXISTS tp1_done BOOLEAN DEFAULT FALSE`);
  await pool.query(`ALTER TABLE live_trades ADD COLUMN IF NOT EXISTS tp1_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE live_trades ADD COLUMN IF NOT EXISTS trail_anchor NUMERIC`);
  await pool.query(`ALTER TABLE live_trades ADD COLUMN IF NOT EXISTS partial_pnl NUMERIC DEFAULT 0`);
  // Existing databases predate durable decision-to-position attribution.
  // Keep this migration idempotent because live_trades is also created above
  // on clean installs.
  await pool.query(`ALTER TABLE live_trades ADD COLUMN IF NOT EXISTS trade_decision_id INTEGER`);
  await pool.query(`ALTER TABLE live_trades ADD COLUMN IF NOT EXISTS pnl_reconciled_at TIMESTAMPTZ`);
  // Multi-symbol: every trade is tagged with its market. Existing rows are
  // gold (the only market ever traded), hence the backfilling default.
  await pool.query(`ALTER TABLE live_trades ADD COLUMN IF NOT EXISTS symbol TEXT NOT NULL DEFAULT 'XAUUSD'`);
  // Demo experiments are deliberately isolated from live_trades/trade_decisions.
  // The primary V16 account and its accounting must never be mixed with a
  // multi-account research runner, even when they trade the same symbol.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS demo_experiment_runs (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      profile_version TEXT NOT NULL,
      profile_name TEXT NOT NULL,
      account_id BIGINT NOT NULL UNIQUE,
      symbol TEXT NOT NULL DEFAULT 'XAUUSD',
      symbol_id BIGINT,
      status TEXT NOT NULL DEFAULT 'stopped',
      config JSONB NOT NULL,
      assumptions JSONB NOT NULL DEFAULT '[]',
      initial_balance NUMERIC,
      last_balance NUMERIC,
      pause_reason TEXT,
      metadata JSONB NOT NULL DEFAULT '{}',
      started_at TIMESTAMPTZ,
      stopped_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS demo_experiment_trades (
      id SERIAL PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES demo_experiment_runs(id) ON DELETE CASCADE,
      account_id BIGINT NOT NULL,
      position_id TEXT NOT NULL,
      label TEXT,
      side TEXT NOT NULL,
      status TEXT NOT NULL,
      entry_price NUMERIC,
      exit_price NUMERIC,
      volume NUMERIC,
      stop_loss NUMERIC,
      take_profit NUMERIC,
      pnl NUMERIC,
      opened_at TIMESTAMPTZ,
      closed_at TIMESTAMPTZ,
      details JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (account_id, position_id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS demo_experiment_events (
      id SERIAL PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES demo_experiment_runs(id) ON DELETE CASCADE,
      account_id BIGINT NOT NULL,
      record_key TEXT,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      reason TEXT,
      payload JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS demo_experiment_allowed_accounts (
      account_id BIGINT PRIMARY KEY,
      trader_login TEXT,
      broker_name TEXT,
      is_demo BOOLEAN NOT NULL,
      metadata JSONB NOT NULL DEFAULT '{}',
      validated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS demo_experiment_orders (
      id SERIAL PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES demo_experiment_runs(id) ON DELETE CASCADE,
      account_id BIGINT NOT NULL,
      label TEXT NOT NULL,
      side TEXT NOT NULL,
      symbol_id BIGINT NOT NULL,
      volume NUMERIC NOT NULL,
      entry_price NUMERIC NOT NULL,
      stop_loss NUMERIC NOT NULL,
      take_profit NUMERIC NOT NULL,
      status TEXT NOT NULL,
      order_id TEXT,
      position_id TEXT,
      payload JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (account_id, label)
    )
  `);
  await pool.query(`ALTER TABLE demo_experiment_orders ADD COLUMN IF NOT EXISTS order_id TEXT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS demo_experiment_runs_status_idx ON demo_experiment_runs(status, updated_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS demo_experiment_trades_run_idx ON demo_experiment_trades(run_id, opened_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS demo_experiment_events_run_idx ON demo_experiment_events(run_id, created_at DESC)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS live_trade_repair_audit (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      live_trade_id INTEGER,
      ctrader_position_id TEXT,
      action TEXT NOT NULL,
      before_data JSONB NOT NULL DEFAULT '{}',
      after_data JSONB NOT NULL DEFAULT '{}',
      broker_deal_ids JSONB NOT NULL DEFAULT '[]',
      details JSONB NOT NULL DEFAULT '{}'
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_learnings (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      category TEXT NOT NULL,
      insight TEXT NOT NULL,
      confidence NUMERIC DEFAULT 0.5,
      source_data JSONB,
      times_reinforced INTEGER DEFAULT 1
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS situation_reports (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      report_type TEXT NOT NULL,
      session TEXT,
      slot_date DATE,
      price NUMERIC,
      bias TEXT,
      regime TEXT,
      confidence NUMERIC,
      predicted_range_low NUMERIC,
      predicted_range_high NUMERIC,
      key_levels JSONB,
      report JSONB NOT NULL,
      graded BOOLEAN NOT NULL DEFAULT FALSE,
      graded_against_id INTEGER,
      actual_high NUMERIC,
      actual_low NUMERIC,
      actual_close NUMERIC,
      accuracy_score NUMERIC,
      grade_notes TEXT
    )
  `);
  await pool.query(`ALTER TABLE situation_reports ADD COLUMN IF NOT EXISTS slot_date DATE`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_situation_reports_created_at ON situation_reports (created_at DESC)`);
  // One scheduled report per type per UTC day. on_demand reports leave slot_date NULL (excluded by the partial index).
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_situation_reports_slot ON situation_reports (report_type, slot_date) WHERE slot_date IS NOT NULL`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS morning_briefings (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      briefing_date DATE,
      headline TEXT,
      briefing JSONB NOT NULL,
      markets JSONB
    )
  `);
  // One scheduled briefing per UTC day; on-demand briefings leave briefing_date NULL.
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_morning_briefings_date ON morning_briefings (briefing_date) WHERE briefing_date IS NOT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_morning_briefings_created_at ON morning_briefings (created_at DESC)`);
  // Grading columns — added after initial schema; idempotent.
  await pool.query(`ALTER TABLE morning_briefings ADD COLUMN IF NOT EXISTS graded BOOLEAN NOT NULL DEFAULT FALSE`);
  await pool.query(`ALTER TABLE morning_briefings ADD COLUMN IF NOT EXISTS accuracy_score NUMERIC`);
  await pool.query(`ALTER TABLE morning_briefings ADD COLUMN IF NOT EXISTS grade_notes TEXT`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS daily_reviews (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      review_date DATE NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      no_trade_reason TEXT,
      loss_analysis JSONB NOT NULL DEFAULT '[]',
      profit_analysis JSONB NOT NULL DEFAULT '[]',
      day_stats JSONB NOT NULL DEFAULT '{}',
      proposed_adjustment JSONB,
      proposal_id VARCHAR(64),
      report JSONB NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'no_change'
    )
  `);
  // One review per UTC day.
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_daily_reviews_date ON daily_reviews (review_date)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_daily_reviews_created_at ON daily_reviews (created_at DESC)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS trade_plans (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      plan_date DATE NOT NULL,
      direction TEXT NOT NULL,
      entry_low NUMERIC,
      entry_high NUMERIC,
      stop_loss NUMERIC,
      take_profit NUMERIC,
      risk_per_trade TEXT,
      regime TEXT,
      reasoning TEXT,
      raw JSONB NOT NULL DEFAULT '{}'
    )
  `);
  // One plan per UTC day (latest analysis wins).
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_trade_plans_date ON trade_plans (plan_date)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_trade_plans_created_at ON trade_plans (created_at DESC)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gvz_data (
      id SERIAL PRIMARY KEY,
      date DATE NOT NULL UNIQUE,
      value NUMERIC NOT NULL
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cot_data (
      id SERIAL PRIMARY KEY,
      date DATE NOT NULL UNIQUE,
      noncomm_long INTEGER NOT NULL,
      noncomm_short INTEGER NOT NULL,
      net_position INTEGER NOT NULL,
      open_interest INTEGER NOT NULL,
      comm_long INTEGER DEFAULT 0,
      comm_short INTEGER DEFAULT 0
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sge_data (
      id SERIAL PRIMARY KEY,
      date DATE NOT NULL UNIQUE,
      sge_price_cny NUMERIC NOT NULL,
      usdcny_rate NUMERIC NOT NULL,
      sge_price_usd NUMERIC NOT NULL,
      spot_price_usd NUMERIC NOT NULL,
      premium NUMERIC NOT NULL
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_scout_settings (
      key VARCHAR(64) PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS econ_calendar_cache (
      key VARCHAR(32) PRIMARY KEY,
      payload JSONB NOT NULL,
      fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_overrides (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      mode TEXT NOT NULL DEFAULT 'shadow',
      proposal JSONB NOT NULL,
      context JSONB NOT NULL,
      reasoning TEXT NOT NULL DEFAULT '',
      confidence NUMERIC NOT NULL DEFAULT 0,
      executed BOOLEAN NOT NULL DEFAULT FALSE,
      rejection_reason TEXT,
      position_id BIGINT,
      outcome TEXT,
      pnl NUMERIC,
      closed_at TIMESTAMPTZ
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_ai_overrides_created ON ai_overrides(created_at DESC)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS learned_knowledge (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      content TEXT NOT NULL,
      summary TEXT,
      idea_count INTEGER NOT NULL DEFAULT 0,
      outcome_count INTEGER NOT NULL DEFAULT 0
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_learned_knowledge_created ON learned_knowledge(created_at DESC)`);
})().catch((err) => console.error("Failed to create tables:", err));

export class DatabaseStorage implements IStorage {
  async upsertCandles(timeframe: string, candles: Candle[]): Promise<number> {
    await priceTableReady;
    if (candles.length === 0) return 0;

    const seen = new Set<string>();
    const deduped = candles.filter(c => {
      const key = String(c.timestamp);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const batchSize = 500;
    let inserted = 0;
    for (let i = 0; i < deduped.length; i += batchSize) {
      const batch = deduped.slice(i, i + batchSize);
      const values: any[] = [];
      const placeholders: string[] = [];
      batch.forEach((c, idx) => {
        const offset = idx * 7;
        placeholders.push(
          `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7})`
        );
        values.push(timeframe, c.timestamp, c.open, c.high, c.low, c.close, c.volume ?? 0);
      });
      const result = await queryWithRetry(
        `INSERT INTO price_data (timeframe, timestamp, open, high, low, close, volume)
         VALUES ${placeholders.join(", ")}
         ON CONFLICT (timeframe, timestamp) DO UPDATE SET volume = EXCLUDED.volume WHERE price_data.volume = 0 AND EXCLUDED.volume > 0`,
        values
      );
      inserted += result.rowCount ?? 0;
    }
    return inserted;
  }

  async getCandles(timeframe: string): Promise<Candle[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT timestamp, open, high, low, close, COALESCE(volume, 0) AS volume FROM price_data
       WHERE timeframe = $1 ORDER BY timestamp ASC`,
      [timeframe]
    );
    return rows.map((r: any) => ({
      timestamp: r.timestamp instanceof Date ? r.timestamp.toISOString() : r.timestamp,
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume) || 0,
    }));
  }

  async getCandleCount(timeframe: string): Promise<number> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT COUNT(*)::int AS count FROM price_data WHERE timeframe = $1`,
      [timeframe]
    );
    return rows[0].count;
  }

  async getCandleDateRange(timeframe: string): Promise<{ from: string; to: string } | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT MIN(timestamp) AS min_ts, MAX(timestamp) AS max_ts FROM price_data WHERE timeframe = $1`,
      [timeframe]
    );
    if (!rows[0].min_ts) return null;
    const fmt = (v: any) => (v instanceof Date ? v.toISOString() : v);
    return { from: fmt(rows[0].min_ts), to: fmt(rows[0].max_ts) };
  }

  async saveBacktestResult(result: BacktestResult): Promise<BacktestResult> {
    await queryWithRetry(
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

  async insertBacktestIfNotExists(result: BacktestResult): Promise<boolean> {
    const res = await queryWithRetry(
      `INSERT INTO backtest_results (id, config, trades, stats, equity_curve, regime_counts, monthly_returns, diagnostics, data_source, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO NOTHING`,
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
    return (res.rowCount ?? 0) > 0;
  }

  async getBacktestResult(id: string): Promise<BacktestResult | undefined> {
    const { rows } = await queryWithRetry(
      `SELECT * FROM backtest_results WHERE id = $1`,
      [id]
    );
    if (rows.length === 0) return undefined;
    return this.rowToResult(rows[0]);
  }

  async listBacktestResults(): Promise<BacktestResult[]> {
    const { rows } = await queryWithRetry(
      `SELECT * FROM backtest_results WHERE archived = FALSE ORDER BY created_at DESC`
    );
    return rows.map((row) => this.rowToResult(row));
  }

  async deleteBacktestResult(id: string): Promise<void> {
    await queryWithRetry(
      `UPDATE backtest_results SET archived = TRUE, archive_reason = 'user_deleted' WHERE id = $1`,
      [id]
    );
  }

  async archiveBacktestResult(id: string, reason?: string): Promise<void> {
    await queryWithRetry(
      `UPDATE backtest_results SET archived = TRUE, archive_reason = $2 WHERE id = $1`,
      [id, reason || 'archived']
    );
  }

  async restoreBacktestResult(id: string): Promise<void> {
    await queryWithRetry(
      `UPDATE backtest_results SET archived = FALSE, archive_reason = NULL WHERE id = $1`,
      [id]
    );
  }

  async listArchivedBacktests(): Promise<BacktestResult[]> {
    const { rows } = await queryWithRetry(
      `SELECT * FROM backtest_results WHERE archived = TRUE ORDER BY created_at DESC`
    );
    return rows.map((row) => this.rowToResult(row));
  }

  async labelBacktestResult(id: string, label: string): Promise<void> {
    await queryWithRetry(
      `UPDATE backtest_results SET label = $2 WHERE id = $1`,
      [id, label]
    );
  }

  async logStrategyChange(entry: { backtestId?: string; action: string; description?: string; configSnapshot?: any; statsSnapshot?: any; previousBestId?: string; previousBestStats?: any }): Promise<void> {
    await queryWithRetry(
      `INSERT INTO strategy_changelog (backtest_id, action, description, config_snapshot, stats_snapshot, previous_best_id, previous_best_stats)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [entry.backtestId || null, entry.action, entry.description || null,
       entry.configSnapshot ? JSON.stringify(entry.configSnapshot) : null,
       entry.statsSnapshot ? JSON.stringify(entry.statsSnapshot) : null,
       entry.previousBestId || null,
       entry.previousBestStats ? JSON.stringify(entry.previousBestStats) : null]
    );
  }

  async getStrategyChangelog(): Promise<any[]> {
    const { rows } = await queryWithRetry(
      `SELECT * FROM strategy_changelog ORDER BY created_at DESC`
    );
    return rows;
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
    const config = { ...row.config };
    config.leverage = HARD_LIMITS.leverage;
    config.maxDrawdownPct = HARD_LIMITS.maxDrawdownPct;
    if (!config.startingBalance || config.startingBalance < HARD_LIMITS.minStartingBalance) config.startingBalance = HARD_LIMITS.startingBalance;
    return {
      id: row.id,
      config,
      trades: row.trades,
      stats: row.stats,
      equityCurve: row.equity_curve,
      regimeCounts: row.regime_counts,
      monthlyReturns: row.monthly_returns,
      diagnostics: { ...defaultDiagnostics, ...(row.diagnostics ?? {}) },
      dataSource: row.data_source,
      archived: row.archived ?? false,
      archiveReason: row.archive_reason ?? null,
      label: row.label ?? null,
      createdAt: row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at,
    };
  }

  async saveStrategy(strategy: SavedStrategy): Promise<SavedStrategy> {
    await priceTableReady;
    await queryWithRetry(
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
    const { rows } = await queryWithRetry(`SELECT * FROM saved_strategies WHERE id = $1`, [id]);
    if (rows.length === 0) return undefined;
    return this.rowToStrategy(rows[0]);
  }

  async getStrategyByName(name: string): Promise<SavedStrategy | undefined> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM saved_strategies WHERE LOWER(name) = LOWER($1) LIMIT 1`, [name]);
    if (rows.length === 0) return undefined;
    return this.rowToStrategy(rows[0]);
  }

  async listStrategies(): Promise<SavedStrategy[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM saved_strategies WHERE category != 'Archived' ORDER BY created_at DESC`);
    return rows.map((row: any) => this.rowToStrategy(row));
  }

  async deleteStrategy(id: string): Promise<void> {
    await priceTableReady;
    await queryWithRetry(`DELETE FROM saved_strategies WHERE id = $1`, [id]);
  }

  private rowToStrategy(row: any): SavedStrategy {
    const config = { ...row.config };
    config.leverage = HARD_LIMITS.leverage;
    config.maxDrawdownPct = HARD_LIMITS.maxDrawdownPct;
    if (!config.startingBalance || config.startingBalance < HARD_LIMITS.minStartingBalance) config.startingBalance = HARD_LIMITS.startingBalance;
    return {
      id: row.id,
      name: row.name,
      category: row.category || '',
      config,
      stats: row.stats,
      diagnostics: row.diagnostics || undefined,
      notes: row.notes || undefined,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    };
  }

  async saveJournalEntry(entry: JournalEntry): Promise<JournalEntry> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO optimization_journal (id, created_at, source, suggestions, before_backtest_id, before_stats, after_backtest_id, after_stats, outcome, learnings)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO UPDATE SET
         suggestions = EXCLUDED.suggestions,
         before_backtest_id = EXCLUDED.before_backtest_id,
         before_stats = EXCLUDED.before_stats,
         after_backtest_id = EXCLUDED.after_backtest_id,
         after_stats = EXCLUDED.after_stats,
         outcome = EXCLUDED.outcome,
         learnings = EXCLUDED.learnings`,
      [
        entry.id,
        entry.createdAt,
        entry.source,
        JSON.stringify(entry.suggestions),
        entry.beforeBacktestId || null,
        entry.beforeStats ? JSON.stringify(entry.beforeStats) : null,
        entry.afterBacktestId || null,
        entry.afterStats ? JSON.stringify(entry.afterStats) : null,
        entry.outcome || 'pending',
        entry.learnings || null,
      ]
    );
    return entry;
  }

  async insertJournalIfNotExists(entry: JournalEntry): Promise<boolean> {
    await priceTableReady;
    const res = await queryWithRetry(
      `INSERT INTO optimization_journal (id, created_at, source, suggestions, before_backtest_id, before_stats, after_backtest_id, after_stats, outcome, learnings)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO NOTHING`,
      [
        entry.id,
        entry.createdAt,
        entry.source,
        JSON.stringify(entry.suggestions),
        entry.beforeBacktestId || null,
        entry.beforeStats ? JSON.stringify(entry.beforeStats) : null,
        entry.afterBacktestId || null,
        entry.afterStats ? JSON.stringify(entry.afterStats) : null,
        entry.outcome || 'pending',
        entry.learnings || null,
      ]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async updateJournalEntry(id: string, updates: Partial<JournalEntry>): Promise<void> {
    await priceTableReady;
    const sets: string[] = [];
    const values: any[] = [];
    let idx = 1;
    if (updates.afterBacktestId !== undefined) { sets.push(`after_backtest_id = $${idx++}`); values.push(updates.afterBacktestId); }
    if (updates.afterStats !== undefined) { sets.push(`after_stats = $${idx++}`); values.push(JSON.stringify(updates.afterStats)); }
    if (updates.outcome !== undefined) { sets.push(`outcome = $${idx++}`); values.push(updates.outcome); }
    if (updates.learnings !== undefined) { sets.push(`learnings = $${idx++}`); values.push(updates.learnings); }
    if (sets.length === 0) return;
    values.push(id);
    await queryWithRetry(`UPDATE optimization_journal SET ${sets.join(', ')} WHERE id = $${idx}`, values);
  }

  async listJournalEntries(limit = 50): Promise<JournalEntry[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM optimization_journal ORDER BY created_at DESC LIMIT $1`, [limit]
    );
    return rows.map((row: any) => ({
      id: row.id,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
      source: row.source,
      suggestions: row.suggestions || [],
      beforeBacktestId: row.before_backtest_id || undefined,
      beforeStats: row.before_stats || undefined,
      afterBacktestId: row.after_backtest_id || undefined,
      afterStats: row.after_stats || undefined,
      outcome: row.outcome || 'pending',
      learnings: row.learnings || undefined,
    }));
  }

  async getLatestPendingJournal(): Promise<JournalEntry | undefined> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM optimization_journal WHERE outcome = 'pending' ORDER BY created_at DESC LIMIT 1`
    );
    if (rows.length === 0) return undefined;
    const row = rows[0];
    return {
      id: row.id,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
      source: row.source,
      suggestions: row.suggestions || [],
      beforeBacktestId: row.before_backtest_id || undefined,
      beforeStats: row.before_stats || undefined,
      afterBacktestId: row.after_backtest_id || undefined,
      afterStats: row.after_stats || undefined,
      outcome: row.outcome || 'pending',
      learnings: row.learnings || undefined,
    };
  }

  async getLockedParams(): Promise<Record<string, any> | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT value FROM locked_params WHERE key = 'current' LIMIT 1`);
    return rows.length > 0 ? rows[0].value : null;
  }

  async setLockedParams(params: Record<string, any>): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO locked_params (key, value, updated_at) VALUES ('current', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
      [JSON.stringify(params)]
    );
  }

  async appendChatMessage(entry: { role: string; content: string; actions?: any }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO chat_messages (role, content, actions) VALUES ($1, $2, $3)`,
      [entry.role, entry.content, entry.actions ? JSON.stringify(entry.actions) : null]
    );
    // Keep only the most recent 300 messages so the table never grows unbounded.
    await queryWithRetry(
      `DELETE FROM chat_messages WHERE id NOT IN (SELECT id FROM chat_messages ORDER BY id DESC LIMIT 300)`
    );
  }

  async listChatMessages(limit = 90): Promise<Array<{ role: string; content: string; actions?: any }>> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT role, content, actions FROM chat_messages ORDER BY id DESC LIMIT $1`,
      [limit]
    );
    return rows
      .reverse()
      .map((r: any) => ({ role: r.role, content: r.content, actions: r.actions || undefined }));
  }

  async clearChatMessages(): Promise<void> {
    await priceTableReady;
    await queryWithRetry(`DELETE FROM chat_messages`);
  }

  async saveLockedParamsProposal(proposal: LockedParamsProposal): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO locked_params_proposals (id, created_at, source, current_params, proposed_params, changed_keys, current_stats, proposed_stats, rationale, status, backtest_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO NOTHING`,
      [proposal.id, proposal.createdAt, proposal.source, JSON.stringify(proposal.currentParams), JSON.stringify(proposal.proposedParams), JSON.stringify(proposal.changedKeys), JSON.stringify(proposal.currentStats), JSON.stringify(proposal.proposedStats), proposal.rationale, proposal.status, proposal.backtestId || null]
    );
  }

  async getLockedParamsProposal(id: string): Promise<LockedParamsProposal | undefined> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM locked_params_proposals WHERE id = $1`, [id]);
    if (rows.length === 0) return undefined;
    const r = rows[0];
    return {
      id: r.id,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
      source: r.source,
      currentParams: r.current_params,
      proposedParams: r.proposed_params,
      changedKeys: r.changed_keys || [],
      currentStats: r.current_stats,
      proposedStats: r.proposed_stats,
      rationale: r.rationale,
      status: r.status,
      backtestId: r.backtest_id || undefined,
    };
  }

  async listLockedParamsProposals(): Promise<LockedParamsProposal[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM locked_params_proposals ORDER BY created_at DESC LIMIT 50`);
    return rows.map((r: any) => ({
      id: r.id,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
      source: r.source,
      currentParams: r.current_params,
      proposedParams: r.proposed_params,
      changedKeys: r.changed_keys || [],
      currentStats: r.current_stats,
      proposedStats: r.proposed_stats,
      rationale: r.rationale,
      status: r.status,
      backtestId: r.backtest_id || undefined,
    }));
  }

  async updateLockedParamsProposalStatus(id: string, status: "approved" | "rejected"): Promise<void> {
    await priceTableReady;
    await queryWithRetry(`UPDATE locked_params_proposals SET status = $1 WHERE id = $2`, [status, id]);
  }

  private mapDailyReview(r: any): DailyReview {
    return {
      id: r.id,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
      reviewDate: r.review_date instanceof Date ? r.review_date.toISOString().slice(0, 10) : String(r.review_date).slice(0, 10),
      summary: r.summary || "",
      noTradeReason: r.no_trade_reason ?? null,
      lossAnalysis: r.loss_analysis || [],
      profitAnalysis: r.profit_analysis || [],
      dayStats: r.day_stats || {},
      proposedAdjustment: r.proposed_adjustment ?? null,
      proposalId: r.proposal_id ?? null,
      report: r.report || {},
      status: r.status || "no_change",
    };
  }

  async saveDailyReview(review: DailyReview): Promise<number | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `INSERT INTO daily_reviews (review_date, summary, no_trade_reason, loss_analysis, profit_analysis, day_stats, proposed_adjustment, proposal_id, report, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (review_date) DO NOTHING
       RETURNING id`,
      [
        review.reviewDate,
        review.summary,
        review.noTradeReason ?? null,
        JSON.stringify(review.lossAnalysis || []),
        JSON.stringify(review.profitAnalysis || []),
        JSON.stringify(review.dayStats || {}),
        review.proposedAdjustment ? JSON.stringify(review.proposedAdjustment) : null,
        review.proposalId ?? null,
        JSON.stringify(review.report || {}),
        review.status || "no_change",
      ]
    );
    return rows.length > 0 ? rows[0].id : null;
  }

  async getDailyReviewByDate(reviewDate: string): Promise<DailyReview | undefined> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM daily_reviews WHERE review_date = $1`, [reviewDate]);
    return rows.length > 0 ? this.mapDailyReview(rows[0]) : undefined;
  }

  async listDailyReviews(opts: { from?: string; to?: string; limit?: number } = {}): Promise<DailyReview[]> {
    await priceTableReady;
    const where: string[] = [];
    const params: any[] = [];
    if (opts.from) { params.push(opts.from); where.push(`review_date >= $${params.length}`); }
    if (opts.to) { params.push(opts.to); where.push(`review_date <= $${params.length}`); }
    params.push(opts.limit ?? 60);
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const { rows } = await queryWithRetry(
      `SELECT * FROM daily_reviews ${clause} ORDER BY review_date DESC LIMIT $${params.length}`,
      params
    );
    return rows.map((r: any) => this.mapDailyReview(r));
  }

  async getDailyReview(id: number): Promise<DailyReview | undefined> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM daily_reviews WHERE id = $1`, [id]);
    return rows.length > 0 ? this.mapDailyReview(rows[0]) : undefined;
  }

  async saveParamChangelog(entry: { source: string; changedKeys: string[]; oldValues: Record<string, any>; newValues: Record<string, any>; rationale: string; fullParams: Record<string, any> }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO param_changelog (source, changed_keys, old_values, new_values, rationale, full_params)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [entry.source, JSON.stringify(entry.changedKeys), JSON.stringify(entry.oldValues), JSON.stringify(entry.newValues), entry.rationale, JSON.stringify(entry.fullParams)]
    );
  }

  async listParamChangelog(limit = 50): Promise<any[]> {
    await priceTableReady;
    const result = await queryWithRetry(
      `SELECT id, timestamp, source, changed_keys, old_values, new_values, rationale FROM param_changelog ORDER BY timestamp DESC LIMIT $1`,
      [limit]
    );
    return result.rows.map(r => ({
      id: r.id,
      timestamp: r.timestamp,
      source: r.source,
      changedKeys: r.changed_keys,
      oldValues: r.old_values,
      newValues: r.new_values,
      rationale: r.rationale,
    }));
  }

  async saveOperatorAudit(entry: { action: string; userId?: string | null; email?: string | null; success?: boolean; details?: Record<string, any> }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO operator_audit_log (action, user_id, email, success, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [entry.action, entry.userId ?? null, entry.email ?? null, entry.success ?? true, JSON.stringify(entry.details || {})]
    );
  }

  async listOperatorAudit(limit = 50): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT id, timestamp, action, user_id, email, success, details FROM operator_audit_log ORDER BY timestamp DESC LIMIT $1`,
      [limit]
    );
    return rows.map((r: any) => ({
      id: r.id,
      timestamp: r.timestamp,
      action: r.action,
      userId: r.user_id,
      email: r.email,
      success: r.success,
      details: r.details,
    }));
  }

  async saveMarketObservation(obs: {
    price: number; bid?: number; ask?: number; spread?: number;
    atrH1?: number; atrH4?: number; regime?: string;
    rangeHigh?: number; rangeLow?: number; session?: string;
    conditions?: Record<string, any>; notes?: string;
  }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO market_observations (price, bid, ask, spread, atr_h1, atr_h4, regime, range_high, range_low, session, conditions, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [obs.price, obs.bid, obs.ask, obs.spread, obs.atrH1, obs.atrH4, obs.regime,
       obs.rangeHigh, obs.rangeLow, obs.session, JSON.stringify(obs.conditions || {}), obs.notes]
    );
  }

  async getRecentObservations(limit = 50): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM market_observations ORDER BY timestamp DESC LIMIT $1`, [limit]);
    return rows;
  }

  async saveTradeDecision(dec: {
    decision: string; side?: string; price: number; regime?: string;
    conditions?: Record<string, any>; blockReason?: string;
    signalDetails?: Record<string, any>; marketContext?: Record<string, any>;
    outcome?: string; pnl?: number; notes?: string; brokerPositionId?: string; brokerOrderLabel?: string;
  }): Promise<number> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `INSERT INTO trade_decisions (decision, side, price, regime, conditions, block_reason, signal_details, market_context, outcome, pnl, notes, broker_position_id, broker_order_label)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [dec.decision, dec.side, dec.price, dec.regime, JSON.stringify(dec.conditions || {}),
       dec.blockReason, dec.signalDetails ? JSON.stringify(dec.signalDetails) : null,
       JSON.stringify(dec.marketContext || {}), dec.outcome, dec.pnl, dec.notes, dec.brokerPositionId || null, dec.brokerOrderLabel || null]
    );
    return rows[0].id;
  }

  async updateTradeDecisionOutcome(id: number, outcome: string, pnl?: number): Promise<void> {
    await priceTableReady;
    await queryWithRetry(`UPDATE trade_decisions SET outcome = $1, pnl = $2 WHERE id = $3`, [outcome, pnl, id]);
  }

  async linkTradeDecisionToPosition(id: number, positionId: string): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `UPDATE trade_decisions SET broker_position_id = $1 WHERE id = $2`,
      [positionId, id],
    );
  }

  async getTradeDecisionByBrokerLabel(label: string): Promise<{ id: number; broker_position_id: string | null } | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT id, broker_position_id FROM trade_decisions WHERE broker_order_label = $1 ORDER BY id DESC LIMIT 1`,
      [label],
    );
    return rows.length > 0 ? rows[0] : null;
  }

  async updateTradeDecisionOutcomeByPositionId(positionId: string, outcome: string, pnl?: number): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `UPDATE trade_decisions SET outcome = $1, pnl = $2
       WHERE broker_position_id = $3`,
      [outcome, pnl, positionId],
    );
  }

  async getRecentTradeDecisions(limit = 100): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM trade_decisions ORDER BY timestamp DESC LIMIT $1`, [limit]);
    return rows;
  }

  async getTradeDecisionStats(): Promise<{ total: number; entries: number; skips: number; wins: number; losses: number; totalPnl: number; total_pnl: number }> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`
      SELECT
        COUNT(*)::int as total,
        COUNT(*) FILTER (WHERE decision = 'entry')::int as entries,
        COUNT(*) FILTER (WHERE decision = 'skip')::int as skips,
        COUNT(*) FILTER (WHERE outcome = 'win')::int as wins,
        COUNT(*) FILTER (WHERE outcome = 'loss')::int as losses,
        COALESCE(SUM(pnl) FILTER (WHERE pnl IS NOT NULL), 0)::float as total_pnl
      FROM trade_decisions
    `);
    return rows[0];
  }

  async getTradeCountsByPeriod(): Promise<{ today: number; thisWeek: number; thisMonth: number; thisYear: number; allTime: number; pnlToday: number; pnlThisWeek: number; pnlThisMonth: number; pnlThisYear: number; pnlAllTime: number }> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`
      SELECT
        COUNT(*) FILTER (WHERE opened_at >= CURRENT_DATE)::int as today,
        COUNT(*) FILTER (WHERE opened_at >= date_trunc('week', CURRENT_DATE))::int as this_week,
        COUNT(*) FILTER (WHERE opened_at >= date_trunc('month', CURRENT_DATE))::int as this_month,
        COUNT(*) FILTER (WHERE opened_at >= date_trunc('year', CURRENT_DATE))::int as this_year,
        COUNT(*)::int as all_time,
        (COALESCE(SUM(pnl) FILTER (WHERE pnl IS NOT NULL AND opened_at >= CURRENT_DATE), 0)
          + COALESCE(SUM(partial_pnl) FILTER (WHERE status = 'open' AND opened_at >= CURRENT_DATE), 0))::float as pnl_today,
        (COALESCE(SUM(pnl) FILTER (WHERE pnl IS NOT NULL AND opened_at >= date_trunc('week', CURRENT_DATE)), 0)
          + COALESCE(SUM(partial_pnl) FILTER (WHERE status = 'open' AND opened_at >= date_trunc('week', CURRENT_DATE)), 0))::float as pnl_this_week,
        (COALESCE(SUM(pnl) FILTER (WHERE pnl IS NOT NULL AND opened_at >= date_trunc('month', CURRENT_DATE)), 0)
          + COALESCE(SUM(partial_pnl) FILTER (WHERE status = 'open' AND opened_at >= date_trunc('month', CURRENT_DATE)), 0))::float as pnl_this_month,
        (COALESCE(SUM(pnl) FILTER (WHERE pnl IS NOT NULL AND opened_at >= date_trunc('year', CURRENT_DATE)), 0)
          + COALESCE(SUM(partial_pnl) FILTER (WHERE status = 'open' AND opened_at >= date_trunc('year', CURRENT_DATE)), 0))::float as pnl_this_year,
        (COALESCE(SUM(pnl) FILTER (WHERE pnl IS NOT NULL), 0)
          + COALESCE(SUM(partial_pnl) FILTER (WHERE status = 'open'), 0))::float as pnl_all_time
      FROM live_trades
      WHERE COALESCE(source, '') NOT LIKE 'manual_research_%'
    `);
    return {
      today: rows[0]?.today || 0,
      thisWeek: rows[0]?.this_week || 0,
      thisMonth: rows[0]?.this_month || 0,
      thisYear: rows[0]?.this_year || 0,
      allTime: rows[0]?.all_time || 0,
      pnlToday: rows[0]?.pnl_today || 0,
      pnlThisWeek: rows[0]?.pnl_this_week || 0,
      pnlThisMonth: rows[0]?.pnl_this_month || 0,
      pnlThisYear: rows[0]?.pnl_this_year || 0,
      pnlAllTime: rows[0]?.pnl_all_time || 0,
    };
  }

  // Trailing consecutive losses across the most recent CLOSED trades with a
  // recorded P&L (newest first, stop at the first non-loss). Used to restore
  // the live trader's consecutive-loss circuit breaker after a restart —
  // without this, every 1-2h production restart reset the counter to 0 and
  // the maxConsecutiveLosses guard never fired across a loss streak.
  // Capped at the last 12h so ancient history can't permanently lock trading
  // (the live trader also decays the streak after 12h without a new loss).
  async getTrailingConsecutiveLosses(): Promise<{ streak: number; lastLossAt: Date | null }> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`
      -- NOTE: closed rows' pnl ALREADY includes partial_pnl (closeLiveTradeByPositionId
      -- writes pnl = final-leg pnl + partial_pnl), so do NOT add partial_pnl again here.
      -- Double-counting would flip a net-loss trade that took a partial TP into a "win"
      -- and silently break the loss streak.
      SELECT COALESCE(pnl, 0) AS total_pnl, closed_at
      FROM live_trades
      WHERE status = 'closed' AND pnl IS NOT NULL
        AND closed_at >= NOW() - INTERVAL '12 hours'
        AND COALESCE(source, '') NOT LIKE 'manual_research_%'
      ORDER BY closed_at DESC
      LIMIT 20
    `);
    let streak = 0;
    let lastLossAt: Date | null = null;
    for (const r of rows) {
      if (Number(r.total_pnl) < 0) {
        streak++;
        if (!lastLossAt) lastLossAt = new Date(r.closed_at);
      } else break;
    }
    return { streak, lastLossAt };
  }

  async seedHistoricalTrades(): Promise<void> {
    // Disabled intentionally. This previously inserted 3 fake demo trades ($192.98 P&L)
    // whenever the table was empty. Those placeholders had no broker position id and
    // became the ONLY rows with a P&L value, polluting every dashboard total once real
    // trades (whose P&L is recovered from the broker) accumulated. We now rely solely on
    // real broker-recorded trades, so this is a no-op kept for backwards compatibility.
    return;
  }

  // Closed trades that are missing usable P&L data and CAN be recovered from the broker
  // (they have a cTrader position id). A zero P&L needs repair only until
  // broker provenance confirms it; genuine breakeven trades must not block
  // the strategy forever.
  async listClosedTradesNeedingPnl(): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM live_trades
       WHERE status = 'closed' AND ctrader_position_id IS NOT NULL
         AND (pnl IS NULL OR (pnl = 0 AND pnl_reconciled_at IS NULL) OR entry_price IS NULL OR entry_price <= 1)
       ORDER BY opened_at`
    );
    return rows;
  }

  // Removes the legacy fake demo trades. Narrowly scoped to the exact seed signature:
  // they have NO broker position id AND one of the three hardcoded seed entry prices.
  // Real broker trades always carry a position id, so this can only ever match the seeds
  // and never a genuine (even manually inserted) trade. Returns the count deleted.
  async deleteSeedTrades(): Promise<number> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `DELETE FROM live_trades
       WHERE ctrader_position_id IS NULL
         AND entry_price IN (4720.05, 4735.44, 4780.00)
       RETURNING id`
    );
    return rows.length;
  }

  async seedCuratedStrategies(): Promise<void> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT id FROM saved_strategies WHERE id LIKE 'strat-1775982%' LIMIT 1`);
    if (rows.length > 0) {
      await this.seedHillClimbChampion();
      return;
    }
    console.log("[seed] Curated strategies not found — inserting 9 strategy catalogue entries");
    const strategies = [
      { id: "strat-1775982963975-r37w7z", name: "Conservative Guardian", category: "Low Risk", config: {"lotSize":0.01,"leverage":10,"atrPeriod":14,"wickRatio":0.35,"minRangeATR":1.5,"rewardRatio":4,"sessionMode":"London","newsAfterMin":30,"retestBuffer":12,"spreadPoints":0.3,"atrStopPeriod":14,"newsBeforeMin":30,"maxDrawdownPct":25,"rangeWidthBars":6,"slippagePoints":0.1,"entryWindowBars":0,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":2,"maxTradesPerDay":7,"midpointBandPct":0.08,"riskPerTradePct":1.5,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"atrStopMultiplier":2,"sessionORBEnabled":true,"atrRiskScaleFactor":0.65,"expansionThreshold":1.06,"atrRiskScaleEnabled":true,"reduceSizeAfterLoss":true,"trailingStopEnabled":false,"compressionThreshold":0.008,"maxConsecutiveLosses":4,"postLossCooldownBars":2,"trailingStopTriggerR":1,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":0.75,"reducedRiskPerTradePct":0.5}, stats: {"winRate":61.5,"returnPct":37.48,"returnPerDD":19.1,"totalTrades":13,"profitFactor":7.72,"maxDrawdownPct":1.96}, notes: "1.5% risk per trade with all safety nets active. Lowest drawdown, steady compounding. Best for capital preservation.", created_at: "2026-04-12 08:36:03.975+00" },
      { id: "strat-1775982963999-hnlawb", name: "Steady Compounder", category: "Low Risk", config: {"lotSize":0.01,"leverage":10,"atrPeriod":14,"wickRatio":0.35,"minRangeATR":1.5,"rewardRatio":4,"sessionMode":"London","newsAfterMin":30,"retestBuffer":12,"spreadPoints":0.3,"atrStopPeriod":14,"newsBeforeMin":30,"maxDrawdownPct":25,"rangeWidthBars":6,"slippagePoints":0.1,"entryWindowBars":0,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":2,"maxTradesPerDay":7,"midpointBandPct":0.08,"riskPerTradePct":2.5,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"atrStopMultiplier":2,"sessionORBEnabled":true,"atrRiskScaleFactor":0.65,"expansionThreshold":1.06,"atrRiskScaleEnabled":true,"reduceSizeAfterLoss":true,"trailingStopEnabled":false,"compressionThreshold":0.008,"maxConsecutiveLosses":4,"postLossCooldownBars":2,"trailingStopTriggerR":1,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":0.75,"reducedRiskPerTradePct":0.5}, stats: {"winRate":88.9,"returnPct":83.72,"returnPerDD":41.9,"totalTrades":9,"profitFactor":30.83,"maxDrawdownPct":2}, notes: "2.5% risk with all safety nets. The original champion baseline. Reliable and consistent performance.", created_at: "2026-04-12 08:36:03.999+00" },
      { id: "strat-1775982964001-8wpd31", name: "London Sniper", category: "Low Risk", config: {"lotSize":0.01,"leverage":10,"atrPeriod":14,"wickRatio":0.35,"minRangeATR":1.5,"rewardRatio":4,"sessionMode":"London","newsAfterMin":30,"retestBuffer":12,"spreadPoints":0.3,"atrStopPeriod":14,"newsBeforeMin":30,"maxDrawdownPct":25,"rangeWidthBars":6,"slippagePoints":0.1,"entryWindowBars":3,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":2,"maxTradesPerDay":7,"midpointBandPct":0.08,"riskPerTradePct":2.5,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"atrStopMultiplier":2,"sessionORBEnabled":true,"atrRiskScaleFactor":0.65,"expansionThreshold":1.06,"atrRiskScaleEnabled":true,"reduceSizeAfterLoss":true,"trailingStopEnabled":false,"compressionThreshold":0.008,"maxConsecutiveLosses":4,"postLossCooldownBars":2,"trailingStopTriggerR":1,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":0.75,"reducedRiskPerTradePct":0.5}, stats: {"winRate":80,"returnPct":76.38,"returnPerDD":46.6,"totalTrades":10,"profitFactor":15.77,"maxDrawdownPct":1.64}, notes: "2.5% risk with 3h London entry window. Extremely selective — only the best early London setups. Highest win rate in Low Risk class.", created_at: "2026-04-12 08:36:04.002+00" },
      { id: "strat-1775982964004-u63pdz", name: "Balanced Aggressor", category: "Medium Risk", config: {"lotSize":0.01,"leverage":10,"atrPeriod":14,"wickRatio":0.35,"minRangeATR":1.5,"rewardRatio":4,"sessionMode":"London","newsAfterMin":30,"retestBuffer":12,"spreadPoints":0.3,"atrStopPeriod":14,"newsBeforeMin":30,"maxDrawdownPct":25,"rangeWidthBars":6,"slippagePoints":0.1,"entryWindowBars":3,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":5,"maxTradesPerDay":7,"midpointBandPct":0.08,"riskPerTradePct":5,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"atrStopMultiplier":2,"sessionORBEnabled":true,"atrRiskScaleFactor":0.65,"expansionThreshold":1.06,"atrRiskScaleEnabled":true,"reduceSizeAfterLoss":true,"trailingStopEnabled":false,"compressionThreshold":0.008,"maxConsecutiveLosses":6,"postLossCooldownBars":2,"trailingStopTriggerR":1,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":0.75,"reducedRiskPerTradePct":0.5}, stats: {"winRate":80,"returnPct":172.22,"returnPerDD":52.8,"totalTrades":10,"profitFactor":12.61,"maxDrawdownPct":3.26}, notes: "5% risk with 3h entry window and all safety nets. Strong returns with controlled drawdown. Good balance of growth and protection.", created_at: "2026-04-12 08:36:04.004+00" },
      { id: "strat-1775982964007-hi805c", name: "Growth Engine", category: "Medium Risk", config: {"lotSize":0.01,"leverage":10,"atrPeriod":14,"wickRatio":0.35,"minRangeATR":1.5,"rewardRatio":3.5,"sessionMode":"London","newsAfterMin":30,"retestBuffer":12,"spreadPoints":0.3,"atrStopPeriod":14,"newsBeforeMin":30,"maxDrawdownPct":25,"rangeWidthBars":6,"slippagePoints":0.1,"entryWindowBars":3,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":5,"maxTradesPerDay":7,"midpointBandPct":0.08,"riskPerTradePct":7,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"atrStopMultiplier":2,"sessionORBEnabled":true,"atrRiskScaleFactor":0.65,"expansionThreshold":1.06,"atrRiskScaleEnabled":true,"reduceSizeAfterLoss":true,"trailingStopEnabled":false,"compressionThreshold":0.008,"maxConsecutiveLosses":6,"postLossCooldownBars":2,"trailingStopTriggerR":1,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":0.75,"reducedRiskPerTradePct":0.5}, stats: {"winRate":75,"returnPct":290.87,"returnPerDD":59.7,"totalTrades":12,"profitFactor":11.45,"maxDrawdownPct":4.87}, notes: "7% risk, RR 3.5, 3h entry window. Optimized for maximum growth while keeping safety nets. Excellent R/DD ratio of 59.73.", created_at: "2026-04-12 08:36:04.007+00" },
      { id: "strat-1775982964010-ftwg7m", name: "Momentum Rider", category: "Medium Risk", config: {"lotSize":0.01,"leverage":10,"atrPeriod":14,"wickRatio":0.35,"minRangeATR":1.5,"rewardRatio":4,"sessionMode":"London+NewYork","newsAfterMin":30,"retestBuffer":12,"spreadPoints":0.3,"atrStopPeriod":14,"newsBeforeMin":30,"maxDrawdownPct":25,"rangeWidthBars":6,"slippagePoints":0.1,"entryWindowBars":3,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":5,"maxTradesPerDay":7,"midpointBandPct":0.08,"riskPerTradePct":9,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"atrStopMultiplier":2,"sessionORBEnabled":true,"atrRiskScaleFactor":0.65,"expansionThreshold":1.06,"atrRiskScaleEnabled":true,"reduceSizeAfterLoss":true,"trailingStopEnabled":true,"compressionThreshold":0.008,"maxConsecutiveLosses":6,"postLossCooldownBars":2,"trailingStopTriggerR":1.5,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":0.75,"reducedRiskPerTradePct":0.5}, stats: {"winRate":70,"returnPct":505.53,"returnPerDD":86.4,"totalTrades":10,"profitFactor":14.44,"maxDrawdownPct":5.85}, notes: "9% risk with ATR scaling and trailing stops at 1.5R. Safety nets protect against large losses while trailing stops lock in outsized gains.", created_at: "2026-04-12 08:36:04.01+00" },
      { id: "strat-1775982964013-c4drjk", name: "Full Throttle", category: "High Risk", config: {"lotSize":0.01,"leverage":10,"atrPeriod":14,"wickRatio":0.35,"minRangeATR":1.5,"rewardRatio":4,"sessionMode":"London","newsAfterMin":30,"retestBuffer":12,"spreadPoints":0.3,"atrStopPeriod":14,"newsBeforeMin":30,"maxDrawdownPct":25,"rangeWidthBars":6,"slippagePoints":0.1,"entryWindowBars":2,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":8,"maxTradesPerDay":7,"midpointBandPct":0.08,"riskPerTradePct":10,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"atrStopMultiplier":2,"sessionORBEnabled":true,"atrRiskScaleFactor":0.65,"expansionThreshold":1.06,"atrRiskScaleEnabled":false,"reduceSizeAfterLoss":false,"trailingStopEnabled":false,"compressionThreshold":0.008,"maxConsecutiveLosses":6,"postLossCooldownBars":2,"trailingStopTriggerR":1,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":1,"reducedRiskPerTradePct":0.5}, stats: {"winRate":88.9,"returnPct":750.02,"returnPerDD":75,"totalTrades":9,"profitFactor":30,"maxDrawdownPct":10}, notes: "10% risk, no safety nets, RR 4:1, 2h London entry. The overall champion — 750% return with only 10% drawdown. Extremely selective: 9 trades, 89% win rate.", created_at: "2026-04-12 08:36:04.013+00" },
      { id: "strat-1775982964016-a97acy", name: "Trailing Titan", category: "High Risk", config: {"lotSize":0.01,"leverage":10,"atrPeriod":14,"wickRatio":0.35,"minRangeATR":1.5,"rewardRatio":4,"sessionMode":"London","newsAfterMin":30,"retestBuffer":12,"spreadPoints":0.3,"atrStopPeriod":14,"newsBeforeMin":30,"maxDrawdownPct":25,"rangeWidthBars":6,"slippagePoints":0.1,"entryWindowBars":3,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":8,"maxTradesPerDay":7,"midpointBandPct":0.08,"riskPerTradePct":10,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"atrStopMultiplier":2,"sessionORBEnabled":true,"atrRiskScaleFactor":0.65,"expansionThreshold":1.06,"atrRiskScaleEnabled":false,"reduceSizeAfterLoss":false,"trailingStopEnabled":true,"compressionThreshold":0.008,"maxConsecutiveLosses":6,"postLossCooldownBars":2,"trailingStopTriggerR":1.5,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":1,"reducedRiskPerTradePct":0.5}, stats: {"winRate":70,"returnPct":690.13,"returnPerDD":69,"totalTrades":10,"profitFactor":8.86,"maxDrawdownPct":10}, notes: "10% risk, no safety nets, trailing stop at 1.5R. 690% return — trailing stops lock in outsized moves while maintaining aggressive positioning.", created_at: "2026-04-12 08:36:04.016+00" },
      { id: "strat-1775982964018-zizgaz", name: "Risk-Adjusted King", category: "High Risk", config: {"lotSize":0.01,"leverage":10,"atrPeriod":14,"wickRatio":0.35,"minRangeATR":1.5,"rewardRatio":4,"sessionMode":"London+NewYork","newsAfterMin":30,"retestBuffer":12,"spreadPoints":0.3,"atrStopPeriod":14,"newsBeforeMin":30,"maxDrawdownPct":25,"rangeWidthBars":6,"slippagePoints":0.1,"entryWindowBars":3,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":5,"maxTradesPerDay":7,"midpointBandPct":0.08,"riskPerTradePct":10,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"atrStopMultiplier":2,"sessionORBEnabled":true,"atrRiskScaleFactor":0.65,"expansionThreshold":1.06,"atrRiskScaleEnabled":true,"reduceSizeAfterLoss":false,"trailingStopEnabled":false,"compressionThreshold":0.008,"maxConsecutiveLosses":6,"postLossCooldownBars":2,"trailingStopTriggerR":1,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":0.75,"reducedRiskPerTradePct":0.5}, stats: {"winRate":80,"returnPct":587.75,"returnPerDD":90.4,"totalTrades":10,"profitFactor":10.27,"maxDrawdownPct":6.5}, notes: "10% risk with ATR scaling kept on (no reduce after loss). Best R/DD ratio of 90.42 across all 75 backtests. ATR scaling provides intelligent position sizing in volatile conditions.", created_at: "2026-04-12 08:36:04.018+00" },
    ];
    for (const s of strategies) {
      await queryWithRetry(
        `INSERT INTO saved_strategies (id, name, category, config, stats, notes, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
        [s.id, s.name, s.category, JSON.stringify(s.config), JSON.stringify(s.stats), s.notes, s.created_at]
      );
    }
    console.log("[seed] 9 curated strategies seeded successfully");
    await this.seedHillClimbChampion();
  }

  async seedHillClimbChampion(): Promise<void> {
    const { rows } = await queryWithRetry(`SELECT id FROM saved_strategies WHERE id='climb-1776261572795-xftb' LIMIT 1`);
    if (rows.length > 0) return;
    console.log("[seed] Hill-Climb Champion not found — inserting");
    const config = {"endDate":"2026-04-02","lotSize":0.01,"leverage":20,"atrPeriod":14,"rsiPeriod":14,"startDate":"2026-01-01","wickRatio":0.35,"cotEnabled":false,"gvzEnabled":false,"hmmEnabled":false,"sgeEnabled":false,"minRangeATR":1.5,"rewardRatio":4,"rsiOversold":30,"sessionMode":"London","newsAfterMin":30,"peakHoursUTC":[],"retestBuffer":12,"spreadPoints":0.3,"strategyMode":"regime","atrStopPeriod":14,"avoidHoursUTC":[21,22,23,0],"newsBeforeMin":30,"rsiOverbought":70,"maxDrawdownPct":25,"rangeWidthBars":6,"rsiRewardRatio":0,"slippagePoints":0.1,"entryWindowBars":2,"gapCooldownBars":2,"gapThresholdAtr":0.5,"maxDailyLossPct":8,"maxDailyLossUSD":500,"maxTradesPerDay":7,"midpointBandPct":0.08,"mrsGarchEnabled":false,"riskPerTradePct":10,"startingBalance":3000,"commissionPerLot":0,"gapFilterEnabled":true,"maxTrendATRRatio":5,"peakHoursEnabled":false,"atrStopMultiplier":2,"avoidHoursEnabled":false,"gvzRangeThreshold":25,"gvzTrendThreshold":75,"sessionORBEnabled":true,"volumeProfileBins":24,"vpPocProximityPct":0.15,"atrRiskScaleFactor":0.65,"executionTimeframe":"1h","expansionThreshold":1.06,"mrsGarchVolScaling":false,"atrRiskScaleEnabled":false,"cotBearishThreshold":25,"cotBullishThreshold":75,"ema200FilterEnabled":false,"reduceSizeAfterLoss":false,"sgeBearishThreshold":-5,"sgeBullishThreshold":10,"trailingStopEnabled":false,"volumeProfilePeriod":50,"compressionThreshold":0.008,"maxConsecutiveLosses":6,"postLossCooldownBars":2,"regimeAdaptiveSizing":false,"trailingStopTriggerR":1,"volumeProfileEnabled":false,"atrRiskScaleThreshold":1.25,"secondTradeRiskFactor":1,"hmmConfidenceThreshold":0.85,"reducedRiskPerTradePct":0.5,"mrsGarchLowVolThreshold":25,"regimeAdaptiveSizingCap":1.25,"mrsGarchHighVolThreshold":75,"regimeAdaptiveAtrLookback":60,"volumeProfileValueAreaPct":70};
    const stats = {"avgR":0,"wins":0,"losses":0,"netPnl":0,"winRate":88.9,"rangePnl":0,"trendPnl":0,"rangeWins":0,"returnPct":993.38,"trendWins":0,"maxDrawdown":0,"rangeLosses":0,"rangeTrades":0,"totalTrades":9,"trendLosses":0,"trendTrades":0,"finalBalance":0,"profitFactor":32.43,"rangeWinRate":0,"trendWinRate":0,"avgHoldingBars":0,"maxDrawdownPct":9.99,"consecutiveWins":0,"noTradeBarCount":0,"consecutiveLosses":0};
    const notes = "NEW HIGH-RISK CHAMPION — beats Full Throttle. 993% return with sub-10% drawdown. Same execution profile as Full Throttle (10% risk, RR 4:1, 2h London entry, ATR 2x stop) but discovered via hill-climb optimisation: identical risk class, ~32% more return for the same drawdown. 9 trades, 88.9% win rate, PF 32.4.";
    await queryWithRetry(
      `INSERT INTO saved_strategies (id, name, category, config, stats, notes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW()) ON CONFLICT (id) DO NOTHING`,
      ["climb-1776261572795-xftb", "Hill-Climb Champion", "High Risk", JSON.stringify(config), JSON.stringify(stats), notes]
    );
    console.log("[seed] Hill-Climb Champion seeded successfully");
  }

  async insertLiveTrade(trade: {
    openedAt: Date | string;
    closedAt?: Date | string | null;
    side: string;
    entryPrice: number;
    exitPrice?: number | null;
    volume?: number;
    stopLoss?: number | null;
    takeProfit?: number | null;
    pnl?: number | null;
    status?: string;
    regime?: string | null;
    source?: string;
    ctraderPositionId?: string | null;
    ctraderDealId?: string | null;
    notes?: string | null;
    originalVolume?: number | null;
    originalStop?: number | null;
    symbol?: string | null;
    tradeDecisionId?: number | null;
  }): Promise<number> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `INSERT INTO live_trades (opened_at, closed_at, side, entry_price, exit_price, volume, stop_loss, take_profit, pnl, status, regime, source, ctrader_position_id, ctrader_deal_id, notes, original_volume, original_stop, symbol, trade_decision_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) RETURNING id`,
      [trade.openedAt, trade.closedAt || null, trade.side, trade.entryPrice, trade.exitPrice ?? null,
       trade.volume ?? 100, trade.stopLoss ?? null, trade.takeProfit ?? null, trade.pnl ?? null,
       trade.status || (trade.closedAt ? "closed" : "open"), trade.regime || null,
       trade.source || "bot", trade.ctraderPositionId || null, trade.ctraderDealId || null, trade.notes || null,
       trade.originalVolume ?? trade.volume ?? 100, trade.originalStop ?? trade.stopLoss ?? null,
        trade.symbol || "XAUUSD", trade.tradeDecisionId || null]
    );
    return rows[0].id;
  }

  // Updates the profit-protection management columns on an open live trade.
  // partial_pnl is ADDED (so multiple partials accumulate); notes are appended.
  async updateLiveTradeManagement(id: number, u: {
    tp1Done?: boolean;
    tp1At?: Date; // when the TP1 partial executed — anchors the runner trail across restarts
    trailAnchor?: number;
    stopLoss?: number;
    originalVolume?: number;
    originalStop?: number;
    addPartialPnl?: number;
    notesAppend?: string;
  }): Promise<void> {
    await priceTableReady;
    const sets: string[] = [];
    const vals: any[] = [];
    let idx = 1;
    if (u.tp1Done !== undefined) { sets.push(`tp1_done = $${idx++}`); vals.push(u.tp1Done); }
    if (u.tp1At !== undefined) { sets.push(`tp1_at = $${idx++}`); vals.push(u.tp1At); }
    if (u.trailAnchor !== undefined) { sets.push(`trail_anchor = $${idx++}`); vals.push(u.trailAnchor); }
    if (u.stopLoss !== undefined) { sets.push(`stop_loss = $${idx++}`); vals.push(u.stopLoss); }
    if (u.originalVolume !== undefined) { sets.push(`original_volume = $${idx++}`); vals.push(u.originalVolume); }
    if (u.originalStop !== undefined) { sets.push(`original_stop = $${idx++}`); vals.push(u.originalStop); }
    if (u.addPartialPnl !== undefined && u.addPartialPnl !== 0) { sets.push(`partial_pnl = COALESCE(partial_pnl, 0) + $${idx++}`); vals.push(u.addPartialPnl); }
    if (u.notesAppend !== undefined) {
      sets.push(`notes = CASE WHEN notes IS NULL OR notes = '' THEN $${idx} ELSE notes || ' | ' || $${idx} END`);
      vals.push(u.notesAppend);
      idx++;
    }
    if (sets.length === 0) return;
    vals.push(id);
    await queryWithRetry(`UPDATE live_trades SET ${sets.join(", ")} WHERE id = $${idx}`, vals);
  }

  async updateLiveTrade(id: number, updates: {
    closedAt?: Date | string;
    exitPrice?: number;
    pnl?: number;
    pnlReconciledAt?: Date | string;
    status?: string;
    notes?: string;
    stopLoss?: number;
    takeProfit?: number;
    entryPrice?: number;
  }): Promise<void> {
    await priceTableReady;
    const sets: string[] = [];
    const vals: any[] = [];
    let idx = 1;
    if (updates.closedAt !== undefined) { sets.push(`closed_at = $${idx++}`); vals.push(updates.closedAt); }
    if (updates.exitPrice !== undefined) { sets.push(`exit_price = $${idx++}`); vals.push(updates.exitPrice); }
    if (updates.pnl !== undefined) { sets.push(`pnl = $${idx++}`); vals.push(updates.pnl); }
    if (updates.pnlReconciledAt !== undefined) { sets.push(`pnl_reconciled_at = $${idx++}`); vals.push(updates.pnlReconciledAt); }
    if (updates.status !== undefined) { sets.push(`status = $${idx++}`); vals.push(updates.status); }
    if (updates.notes !== undefined) { sets.push(`notes = $${idx++}`); vals.push(updates.notes); }
    if (updates.stopLoss !== undefined) { sets.push(`stop_loss = $${idx++}`); vals.push(updates.stopLoss); }
    if (updates.takeProfit !== undefined) { sets.push(`take_profit = $${idx++}`); vals.push(updates.takeProfit); }
    if (updates.entryPrice !== undefined) { sets.push(`entry_price = $${idx++}`); vals.push(updates.entryPrice); }
    if (sets.length === 0) return;
    vals.push(id);
    await queryWithRetry(`UPDATE live_trades SET ${sets.join(", ")} WHERE id = $${idx}`, vals);
  }

  async listOpenLiveTrades(): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM live_trades WHERE status = 'open' ORDER BY opened_at DESC`
    );
    return rows;
  }

  async closeLiveTradeByPositionId(positionId: string, updates: {
    closedAt?: Date | string;
    exitPrice?: number;
    pnl?: number;
    pnlConfirmedByBroker?: boolean;
  }): Promise<number | null> {
    await priceTableReady;
    const exitPrice = isFinitePositive(updates.exitPrice) ? updates.exitPrice : null;
    const pnl = typeof updates.pnl === "number" && Number.isFinite(updates.pnl) ? updates.pnl : null;
    const { rows } = await queryWithRetry(
      `UPDATE live_trades
       SET closed_at = $1,
           exit_price = $2,
           pnl = CASE WHEN $3::numeric IS NULL THEN NULL ELSE $3 + COALESCE(partial_pnl, 0) END,
           pnl_reconciled_at = CASE WHEN $4 THEN NOW() ELSE NULL END,
           status = 'closed'
       WHERE ctrader_position_id = $5 AND status = 'open' RETURNING id`,
      [updates.closedAt || new Date(), exitPrice, pnl, updates.pnlConfirmedByBroker === true, positionId]
    );
    return rows.length > 0 ? rows[0].id : null;
  }

  async getOpenLiveTradeByPositionId(positionId: string): Promise<any | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM live_trades WHERE ctrader_position_id = $1 AND status = 'open' ORDER BY id DESC LIMIT 1`,
      [positionId]
    );
    return rows.length > 0 ? rows[0] : null;
  }

  async listLiveTrades(limit = 100, opts: { includeResearch?: boolean } = {}): Promise<any[]> {
    await priceTableReady;
    const where = opts.includeResearch ? "" : "WHERE COALESCE(source, '') NOT LIKE 'manual_research_%'";
    const { rows } = await queryWithRetry(
      `SELECT * FROM live_trades ${where} ORDER BY opened_at DESC LIMIT $1`, [limit]
    );
    return rows;
  }

  async createDemoExperimentRun(run: {
    id: string; profileId: string; profileVersion: string; profileName: string; accountId: number;
    symbol?: string; config: Record<string, any>; assumptions: string[]; initialBalance?: number | null;
    metadata?: Record<string, any>;
  }): Promise<any> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `INSERT INTO demo_experiment_runs
        (id, profile_id, profile_version, profile_name, account_id, symbol, config, assumptions, initial_balance, last_balance, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$9,$10::jsonb)
       RETURNING *`,
      [
        run.id, run.profileId, run.profileVersion, run.profileName, run.accountId, run.symbol || "XAUUSD",
        JSON.stringify(run.config), JSON.stringify(run.assumptions), run.initialBalance ?? null,
        JSON.stringify(run.metadata || {}),
      ],
    );
    return rows[0];
  }

  async getDemoExperimentRun(id: string): Promise<any | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM demo_experiment_runs WHERE id = $1`, [id]);
    return rows[0] || null;
  }

  async listDemoExperimentRuns(): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM demo_experiment_runs ORDER BY updated_at DESC, created_at DESC`,
    );
    return rows;
  }

  async updateDemoExperimentRun(id: string, updates: {
    status?: string; symbolId?: number | null; initialBalance?: number | null; lastBalance?: number | null; pauseReason?: string | null;
    metadata?: Record<string, any>; startedAt?: Date | null; stoppedAt?: Date | null;
  }): Promise<void> {
    await priceTableReady;
    const sets: string[] = ["updated_at = NOW()"];
    const vals: any[] = [];
    let index = 1;
    if (updates.status !== undefined) { sets.push(`status = $${index++}`); vals.push(updates.status); }
    if (updates.symbolId !== undefined) { sets.push(`symbol_id = $${index++}`); vals.push(updates.symbolId); }
    if (updates.initialBalance !== undefined) { sets.push(`initial_balance = COALESCE(initial_balance, $${index++})`); vals.push(updates.initialBalance); }
    if (updates.lastBalance !== undefined) { sets.push(`last_balance = $${index++}`); vals.push(updates.lastBalance); }
    if (updates.pauseReason !== undefined) { sets.push(`pause_reason = $${index++}`); vals.push(updates.pauseReason); }
    if (updates.metadata !== undefined) { sets.push(`metadata = $${index++}::jsonb`); vals.push(JSON.stringify(updates.metadata)); }
    if (updates.startedAt !== undefined) { sets.push(`started_at = COALESCE(started_at, $${index++})`); vals.push(updates.startedAt); }
    if (updates.stoppedAt !== undefined) { sets.push(`stopped_at = $${index++}`); vals.push(updates.stoppedAt); }
    vals.push(id);
    await queryWithRetry(`UPDATE demo_experiment_runs SET ${sets.join(", ")} WHERE id = $${index}`, vals);
  }

  async upsertDemoExperimentAllowedAccount(account: {
    accountId: number; traderLogin?: string | null; brokerName?: string | null; isDemo: boolean; metadata?: Record<string, any>;
  }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO demo_experiment_allowed_accounts (account_id, trader_login, broker_name, is_demo, metadata)
       VALUES ($1,$2,$3,$4,$5::jsonb)
       ON CONFLICT (account_id) DO UPDATE SET
         trader_login = EXCLUDED.trader_login,
         broker_name = EXCLUDED.broker_name,
         is_demo = EXCLUDED.is_demo,
         metadata = EXCLUDED.metadata,
         validated_at = NOW()`,
      [account.accountId, account.traderLogin ?? null, account.brokerName ?? null, account.isDemo, JSON.stringify(account.metadata || {})],
    );
  }

  async getDemoExperimentAllowedAccount(accountId: number): Promise<any | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM demo_experiment_allowed_accounts WHERE account_id = $1`,
      [accountId],
    );
    return rows[0] || null;
  }

  async recordDemoExperimentOrder(order: {
    runId: string; accountId: number; label: string; side: string; symbolId: number; volume: number;
    entryPrice: number; stopLoss: number; takeProfit: number; status: string; orderId?: string | number | null; payload?: Record<string, any>;
  }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO demo_experiment_orders
         (run_id, account_id, label, side, symbol_id, volume, entry_price, stop_loss, take_profit, status, order_id, payload)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
       ON CONFLICT (account_id, label) DO NOTHING`,
      [order.runId, order.accountId, order.label, order.side, order.symbolId, order.volume, order.entryPrice, order.stopLoss, order.takeProfit, order.status, order.orderId ?? null, JSON.stringify(order.payload || {})],
    );
  }

  async updateDemoExperimentOrder(label: string, updates: { status: string; positionId?: string | null; orderId?: string | number | null; payload?: Record<string, any> }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `UPDATE demo_experiment_orders
       SET status = $2,
           position_id = COALESCE($3, position_id),
            order_id = COALESCE($4, order_id),
            payload = payload || $5::jsonb,
           updated_at = NOW()
       WHERE label = $1`,
      [label, updates.status, updates.positionId ?? null, updates.orderId ?? null, JSON.stringify(updates.payload || {})],
    );
  }

  async countDemoExperimentOrderAttempts(runId: string, since: Date): Promise<number> {
    await priceTableReady;
    // Intents are recorded before broker submission, so this includes expired
    // or no-fill limits as well as orders that became positions.
    const { rows } = await queryWithRetry(
      `SELECT COUNT(*)::int AS count
         FROM demo_experiment_orders
        WHERE run_id = $1 AND created_at >= $2`,
      [runId, since],
    );
    return Number(rows[0]?.count || 0);
  }

  async listDemoExperimentUnresolvedOrders(runId: string): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM demo_experiment_orders
        WHERE run_id = $1 AND status IN (
          'pending_submission',
          'submitted',
          'ownership_unconfirmed',
          'limit_pending',
          'protective_orders_unconfirmed',
          'invalid_fill_risk',
          'confirmed'
        )
       ORDER BY created_at ASC`,
      [runId],
    );
    return rows;
  }

  async recordDemoExperimentEvent(event: {
    runId: string; accountId: number; eventType: string; severity?: string; reason?: string | null;
    recordKey?: string | null; payload?: Record<string, any>;
  }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO demo_experiment_events (run_id, account_id, record_key, event_type, severity, reason, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
      [
        event.runId, event.accountId, event.recordKey ?? null, event.eventType, event.severity || "info",
        event.reason ?? null, JSON.stringify(event.payload || {}),
      ],
    );
  }

  async upsertDemoExperimentTrade(trade: {
    runId: string; accountId: number; positionId: string; label?: string | null; side: string; status: string;
    entryPrice?: number | null; exitPrice?: number | null; volume?: number | null; stopLoss?: number | null;
    takeProfit?: number | null; pnl?: number | null; openedAt?: Date | null; closedAt?: Date | null;
    details?: Record<string, any>;
  }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO demo_experiment_trades
        (run_id, account_id, position_id, label, side, status, entry_price, exit_price, volume, stop_loss, take_profit, pnl, opened_at, closed_at, details)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)
       ON CONFLICT (account_id, position_id) DO UPDATE SET
         label = EXCLUDED.label, side = EXCLUDED.side, status = EXCLUDED.status,
         entry_price = COALESCE(EXCLUDED.entry_price, demo_experiment_trades.entry_price),
         exit_price = COALESCE(EXCLUDED.exit_price, demo_experiment_trades.exit_price),
         volume = COALESCE(EXCLUDED.volume, demo_experiment_trades.volume),
         stop_loss = COALESCE(EXCLUDED.stop_loss, demo_experiment_trades.stop_loss),
         take_profit = COALESCE(EXCLUDED.take_profit, demo_experiment_trades.take_profit),
         pnl = COALESCE(EXCLUDED.pnl, demo_experiment_trades.pnl),
         opened_at = COALESCE(EXCLUDED.opened_at, demo_experiment_trades.opened_at),
         closed_at = COALESCE(EXCLUDED.closed_at, demo_experiment_trades.closed_at),
         details = demo_experiment_trades.details || EXCLUDED.details,
         updated_at = NOW()`,
      [
        trade.runId, trade.accountId, trade.positionId, trade.label ?? null, trade.side, trade.status,
        trade.entryPrice ?? null, trade.exitPrice ?? null, trade.volume ?? null, trade.stopLoss ?? null,
        trade.takeProfit ?? null, trade.pnl ?? null, trade.openedAt ?? null, trade.closedAt ?? null,
        JSON.stringify(trade.details || {}),
      ],
    );
  }

  async listDemoExperimentTrades(runId: string, limit = 100): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM demo_experiment_trades WHERE run_id = $1 ORDER BY opened_at DESC NULLS LAST, id DESC LIMIT $2`,
      [runId, limit],
    );
    return rows;
  }

  async getDemoExperimentSummary(): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `WITH trade_stats AS (
         SELECT run_id,
                COUNT(*)::int AS trade_count,
                COUNT(*) FILTER (WHERE status = 'open')::int AS open_trade_count,
                COALESCE(SUM(pnl) FILTER (WHERE status = 'closed'), 0)::numeric AS realized_pnl,
                COUNT(*) FILTER (WHERE status = 'closed' AND pnl > 0)::int AS wins,
                COUNT(*) FILTER (WHERE status = 'closed' AND pnl < 0)::int AS losses
         FROM demo_experiment_trades
         GROUP BY run_id
       ), event_stats AS (
         SELECT run_id, MAX(created_at) AS last_event_at
         FROM demo_experiment_events
         GROUP BY run_id
       )
       SELECT r.*,
              COALESCE(t.trade_count, 0)::int AS trade_count,
              COALESCE(t.open_trade_count, 0)::int AS open_trade_count,
              COALESCE(t.realized_pnl, 0)::numeric AS realized_pnl,
              COALESCE(t.wins, 0)::int AS wins,
              COALESCE(t.losses, 0)::int AS losses,
              e.last_event_at
       FROM demo_experiment_runs r
       LEFT JOIN trade_stats t ON t.run_id = r.id
       LEFT JOIN event_stats e ON e.run_id = r.id
       ORDER BY r.updated_at DESC, r.created_at DESC`,
    );
    return rows;
  }

  async getLiveTrade(id: string): Promise<any | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM live_trades WHERE id = $1`, [id]
    );
    return rows.length > 0 ? rows[0] : null;
  }

  async listClosedLiveTradesForBrokerRepair(): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM live_trades
       WHERE status = 'closed' AND ctrader_position_id IS NOT NULL
       ORDER BY opened_at ASC`
    );
    return rows;
  }

  async saveTradeRepairAudit(entry: {
    tradeId?: number | null; positionId?: string | null; action: string; before?: Record<string, any>;
    after?: Record<string, any>; brokerDealIds?: string[]; details?: Record<string, any>;
  }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO live_trade_repair_audit
       (live_trade_id, ctrader_position_id, action, before_data, after_data, broker_deal_ids, details)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb)`,
      [
        entry.tradeId ?? null, entry.positionId ?? null, entry.action,
        JSON.stringify(entry.before ?? {}), JSON.stringify(entry.after ?? {}),
        JSON.stringify(entry.brokerDealIds ?? []), JSON.stringify(entry.details ?? {}),
      ],
    );
  }

  async applyBrokerTradeRepair(repair: {
    tradeId: number; positionId: string; pnl: number; exitPrice?: number; entryPrice?: number;
    closedAt?: string; brokerDealIds: string[]; reason: string;
  }): Promise<void> {
    await priceTableReady;
    if (!Number.isFinite(repair.pnl)) throw new Error(`Invalid broker repair P&L for trade ${repair.tradeId}`);
    const current = await this.getLiveTrade(String(repair.tradeId));
    if (!current) throw new Error(`Live trade ${repair.tradeId} no longer exists`);

    const exitPrice = isFinitePositive(repair.exitPrice) ? repair.exitPrice : null;
    const entryPrice = isFinitePositive(repair.entryPrice) ? repair.entryPrice : null;
    const before = {
      pnl: current.pnl, entryPrice: current.entry_price, exitPrice: current.exit_price,
      closedAt: current.closed_at, symbol: current.symbol,
    };
    await queryWithRetry(
      `UPDATE live_trades
       SET pnl = $1,
           exit_price = COALESCE($2, exit_price),
           entry_price = COALESCE($3, entry_price),
           closed_at = COALESCE($4::timestamptz, closed_at),
           notes = CASE WHEN notes IS NULL OR notes = '' THEN $5 ELSE notes || ' | ' || $5 END
       WHERE id = $6 AND ctrader_position_id = $7`,
      [
        repair.pnl, exitPrice, entryPrice, repair.closedAt ?? null,
        `broker-history repair: ${repair.reason}`, repair.tradeId, repair.positionId,
      ],
    );
    await this.saveTradeRepairAudit({
      tradeId: repair.tradeId,
      positionId: repair.positionId,
      action: "repaired_from_broker_deals",
      before,
      after: { pnl: repair.pnl, exitPrice, entryPrice, closedAt: repair.closedAt ?? null, symbol: current.symbol },
      brokerDealIds: repair.brokerDealIds,
      details: { reason: repair.reason, symbolPreserved: true },
    });
  }

  async getLiveTradeStats(): Promise<{ total: number; wins: number; losses: number; open: number; totalPnl: number; winRate: number }> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`
      SELECT
        COUNT(*)::int as total,
        COUNT(*) FILTER (WHERE status = 'closed' AND pnl > 0)::int as wins,
        COUNT(*) FILTER (WHERE status = 'closed' AND pnl <= 0)::int as losses,
        COUNT(*) FILTER (WHERE status = 'open')::int as open,
        COALESCE(SUM(pnl) FILTER (WHERE status = 'closed'), 0)::float as total_pnl
      FROM live_trades
      WHERE COALESCE(source, '') NOT LIKE 'manual_research_%'
    `);
    const r = rows[0];
    const closed = r.wins + r.losses;
    return {
      total: r.total,
      wins: r.wins,
      losses: r.losses,
      open: r.open,
      totalPnl: r.total_pnl,
      winRate: closed > 0 ? Math.round((r.wins / closed) * 1000) / 10 : 0,
    };
  }

  async saveTradePlan(plan: TradePlanInput): Promise<number | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `INSERT INTO trade_plans (plan_date, direction, entry_low, entry_high, stop_loss, take_profit, risk_per_trade, regime, reasoning, raw)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (plan_date) DO UPDATE SET
         created_at = NOW(),
         direction = EXCLUDED.direction,
         entry_low = EXCLUDED.entry_low,
         entry_high = EXCLUDED.entry_high,
         stop_loss = EXCLUDED.stop_loss,
         take_profit = EXCLUDED.take_profit,
         risk_per_trade = EXCLUDED.risk_per_trade,
         regime = EXCLUDED.regime,
         reasoning = EXCLUDED.reasoning,
         raw = EXCLUDED.raw
       RETURNING id`,
      [plan.planDate, plan.direction, plan.entryLow, plan.entryHigh, plan.stopLoss, plan.takeProfit,
       plan.riskPerTrade ?? null, plan.regime ?? null, plan.reasoning ?? null, JSON.stringify(plan.raw ?? {})]
    );
    return rows.length > 0 ? rows[0].id : null;
  }

  async getActiveTradePlan(): Promise<any | null> {
    await priceTableReady;
    // Only today's plan (UTC) counts as active — never surface a stale prior-day plan.
    const { rows } = await queryWithRetry(
      `SELECT * FROM trade_plans WHERE plan_date = (NOW() AT TIME ZONE 'UTC')::date ORDER BY created_at DESC LIMIT 1`
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: r.id,
      createdAt: r.created_at,
      planDate: typeof r.plan_date === "string" ? r.plan_date : new Date(r.plan_date).toISOString().slice(0, 10),
      direction: r.direction,
      entryLow: r.entry_low != null ? Number(r.entry_low) : null,
      entryHigh: r.entry_high != null ? Number(r.entry_high) : null,
      stopLoss: r.stop_loss != null ? Number(r.stop_loss) : null,
      takeProfit: r.take_profit != null ? Number(r.take_profit) : null,
      riskPerTrade: r.risk_per_trade,
      regime: r.regime,
      reasoning: r.reasoning,
      raw: r.raw ?? {},
    };
  }

  async deleteLiveTrade(id: number): Promise<void> {
    await priceTableReady;
    await queryWithRetry(`DELETE FROM live_trades WHERE id = $1`, [id]);
  }

  // Wipes live trade records and trade plans for a fresh start (e.g. going live
  // on a new account). Deliberately KEEPS trade_decisions and ai_overrides —
  // those are the AI's learning journal. Also keeps backtests, saved strategies,
  // and all AI learning (learned_knowledge, ai_learnings, analyst_ideas,
  // daily_reviews, situation_reports), plus market data and config.
  // Returns per-table counts.
  async resetLiveTradingData(): Promise<{
    liveTrades: number;
    tradePlans: number;
  }> {
    await priceTableReady;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const lt = await client.query(`DELETE FROM live_trades`);
      const tp = await client.query(`DELETE FROM trade_plans`);
      await client.query("COMMIT");
      return {
        liveTrades: lt.rowCount ?? 0,
        tradePlans: tp.rowCount ?? 0,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async saveLearning(category: string, insight: string, confidence = 0.5, sourceData?: Record<string, any>): Promise<void> {
    await priceTableReady;
    const { rows: existing } = await queryWithRetry(
      `SELECT id, insight, confidence, times_reinforced FROM ai_learnings WHERE category = $1 ORDER BY times_reinforced DESC, confidence DESC LIMIT 50`,
      [category]
    );
    const normalize = (s: string) => s.toLowerCase().replace(/\$[\d.]+/g, '$X').replace(/\d+(\.\d+)?%/g, 'X%').replace(/p\d+/gi, 'PX').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
    const normNew = normalize(insight);
    const words = (s: string) => new Set(s.split(' ').filter(w => w.length > 3));
    const newWords = words(normNew);
    let matchId: number | null = null;
    for (const row of existing) {
      const normOld = normalize(row.insight);
      const oldWords = words(normOld);
      const intersection = [...newWords].filter(w => oldWords.has(w));
      const similarity = intersection.length / Math.max(newWords.size, oldWords.size, 1);
      if (similarity > 0.6) {
        matchId = row.id;
        break;
      }
    }
    if (matchId) {
      await queryWithRetry(
        `UPDATE ai_learnings SET times_reinforced = times_reinforced + 1, confidence = LEAST(confidence + 0.05, 1.0), insight = $2 WHERE id = $1`,
        [matchId, insight]
      );
    } else {
      await queryWithRetry(
        `INSERT INTO ai_learnings (category, insight, confidence, source_data) VALUES ($1,$2,$3,$4)`,
        [category, insight, confidence, sourceData ? JSON.stringify(sourceData) : null]
      );
    }
  }

  async getLearnings(category?: string, minConfidence = 0): Promise<any[]> {
    await priceTableReady;
    let query = `SELECT * FROM ai_learnings WHERE confidence >= $1`;
    const params: any[] = [minConfidence];
    if (category) {
      query += ` AND category = $2`;
      params.push(category);
    }
    query += ` ORDER BY confidence DESC, times_reinforced DESC LIMIT 100`;
    const { rows } = await queryWithRetry(query, params);
    return rows;
  }

  async getObservationCount(): Promise<number> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT COUNT(*)::int as count FROM market_observations`);
    return rows[0].count;
  }

  async saveSituationReport(r: {
    reportType: string; session?: string; slotDate?: string | null; price?: number; bias?: string; regime?: string;
    confidence?: number; predictedRangeLow?: number; predictedRangeHigh?: number;
    keyLevels?: Record<string, any>; report: Record<string, any>;
  }): Promise<number | null> {
    await priceTableReady;
    if (!isFinitePositive(r.price)) {
      throw new Error(`Refusing to persist situation report with invalid price: ${r.price}`);
    }
    // ON CONFLICT enforces one scheduled report per (type, day) at the DB level —
    // restart-safe even if two processes race. Returns null when a row already exists.
    const { rows } = await queryWithRetry(
      `INSERT INTO situation_reports (report_type, session, slot_date, price, bias, regime, confidence, predicted_range_low, predicted_range_high, key_levels, report)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (report_type, slot_date) WHERE slot_date IS NOT NULL DO NOTHING
       RETURNING id`,
      [r.reportType, r.session, r.slotDate ?? null, r.price, r.bias, r.regime, r.confidence,
       r.predictedRangeLow, r.predictedRangeHigh,
       r.keyLevels ? JSON.stringify(r.keyLevels) : null, JSON.stringify(r.report)]
    );
    return rows[0]?.id ?? null;
  }

  async listSituationReports(opts: { from?: string; to?: string; type?: string; limit?: number } = {}): Promise<any[]> {
    await priceTableReady;
    const conditions: string[] = [];
    const params: any[] = [];
    if (opts.from) { params.push(opts.from); conditions.push(`created_at >= $${params.length}`); }
    if (opts.to) { params.push(opts.to); conditions.push(`created_at <= $${params.length}`); }
    if (opts.type) { params.push(opts.type); conditions.push(`report_type = $${params.length}`); }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    params.push(opts.limit ?? 200);
    const { rows } = await queryWithRetry(
      `SELECT * FROM situation_reports ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return rows;
  }

  async getSituationReport(id: number): Promise<any | undefined> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM situation_reports WHERE id = $1`, [id]);
    return rows[0];
  }

  async getLatestUngraded(reportType: string, sinceISO: string): Promise<any | undefined> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM situation_reports WHERE report_type = $1 AND graded = FALSE AND created_at >= $2 ORDER BY created_at DESC LIMIT 1`,
      [reportType, sinceISO]
    );
    return rows[0];
  }

  async updateSituationReportGrade(id: number, g: {
    gradedAgainstId?: number; actualHigh?: number; actualLow?: number; actualClose?: number;
    accuracyScore?: number; gradeNotes?: string;
  }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `UPDATE situation_reports SET graded = TRUE, graded_against_id = $2, actual_high = $3, actual_low = $4, actual_close = $5, accuracy_score = $6, grade_notes = $7 WHERE id = $1`,
      [id, g.gradedAgainstId, g.actualHigh, g.actualLow, g.actualClose, g.accuracyScore, g.gradeNotes]
    );
  }

  async upsertGVZData(data: { date: string; value: number }[]): Promise<number> {
    await priceTableReady;
    if (data.length === 0) return 0;
    let inserted = 0;
    for (const row of data) {
      try {
        await queryWithRetry(
          `INSERT INTO gvz_data (date, value) VALUES ($1, $2) ON CONFLICT (date) DO UPDATE SET value = $2`,
          [row.date, row.value]
        );
        inserted++;
      } catch (err: any) {
        if (!err.message?.includes("duplicate")) {
          console.error(`[GVZ] Failed to insert ${row.date}: ${err.message}`);
        }
      }
    }
    return inserted;
  }

  async getGVZData(limit = 500): Promise<{ date: string; value: number }[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT date::text, value::float FROM gvz_data ORDER BY date DESC LIMIT $1`,
      [limit]
    );
    return rows.reverse();
  }

  async getLatestGVZ(): Promise<{ date: string; value: number } | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT date::text, value::float FROM gvz_data ORDER BY date DESC LIMIT 1`
    );
    return rows[0] || null;
  }

  async getGVZForDate(date: string): Promise<number | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT value::float FROM gvz_data WHERE date <= $1 ORDER BY date DESC LIMIT 1`,
      [date]
    );
    return rows[0]?.value || null;
  }

  async saveEconCalendarCache(events: unknown[], fetchedAt: string): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO econ_calendar_cache (key, payload, fetched_at) VALUES ('real_feed', $1::jsonb, $2)
       ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, fetched_at = EXCLUDED.fetched_at`,
      [JSON.stringify(events), fetchedAt]
    );
  }

  async getEconCalendarCache(): Promise<{ events: unknown[]; fetchedAt: string } | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT payload, fetched_at FROM econ_calendar_cache WHERE key = 'real_feed'`
    );
    if (!rows[0]) return null;
    return { events: rows[0].payload, fetchedAt: new Date(rows[0].fetched_at).toISOString() };
  }

  async upsertCOTData(data: { date: string; noncommLong: number; noncommShort: number; netPosition: number; openInterest: number; commLong?: number; commShort?: number }[]): Promise<number> {
    await priceTableReady;
    if (data.length === 0) return 0;
    let inserted = 0;
    for (const row of data) {
      try {
        await queryWithRetry(
          `INSERT INTO cot_data (date, noncomm_long, noncomm_short, net_position, open_interest, comm_long, comm_short)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (date) DO UPDATE SET noncomm_long=$2, noncomm_short=$3, net_position=$4, open_interest=$5, comm_long=$6, comm_short=$7`,
          [row.date, row.noncommLong, row.noncommShort, row.netPosition, row.openInterest, row.commLong ?? 0, row.commShort ?? 0]
        );
        inserted++;
      } catch (err: any) {
        if (!err.message?.includes("duplicate")) {
          console.error(`[COT] Failed to insert ${row.date}: ${err.message}`);
        }
      }
    }
    return inserted;
  }

  async getCOTData(limit = 260): Promise<{ date: string; noncommLong: number; noncommShort: number; netPosition: number; openInterest: number }[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT date::text, noncomm_long::int as "noncommLong", noncomm_short::int as "noncommShort", net_position::int as "netPosition", open_interest::int as "openInterest" FROM cot_data ORDER BY date DESC LIMIT $1`,
      [limit]
    );
    return rows.reverse();
  }

  async getLatestCOT(): Promise<{ date: string; noncommLong: number; noncommShort: number; netPosition: number; openInterest: number } | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT date::text, noncomm_long::int as "noncommLong", noncomm_short::int as "noncommShort", net_position::int as "netPosition", open_interest::int as "openInterest" FROM cot_data ORDER BY date DESC LIMIT 1`
    );
    return rows[0] || null;
  }

  async getCOTForDate(date: string): Promise<{ netPosition: number; openInterest: number } | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT net_position::int as "netPosition", open_interest::int as "openInterest" FROM cot_data WHERE date <= $1 ORDER BY date DESC LIMIT 1`,
      [date]
    );
    return rows[0] || null;
  }

  async upsertSGEData(data: { date: string; sgePriceCny: number; usdcnyRate: number; sgePriceUsd: number; spotPriceUsd: number; premium: number }[]): Promise<number> {
    await priceTableReady;
    if (data.length === 0) return 0;
    let inserted = 0;
    for (const row of data) {
      try {
        await queryWithRetry(
          `INSERT INTO sge_data (date, sge_price_cny, usdcny_rate, sge_price_usd, spot_price_usd, premium)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (date) DO UPDATE SET sge_price_cny=$2, usdcny_rate=$3, sge_price_usd=$4, spot_price_usd=$5, premium=$6`,
          [row.date, row.sgePriceCny, row.usdcnyRate, row.sgePriceUsd, row.spotPriceUsd, row.premium]
        );
        inserted++;
      } catch (err: any) {
        if (!err.message?.includes("duplicate")) {
          console.error(`[SGE] Failed to insert ${row.date}: ${err.message}`);
        }
      }
    }
    return inserted;
  }

  async getSGEData(limit = 500): Promise<{ date: string; premium: number; sgePriceUsd: number; spotPriceUsd: number; usdcnyRate: number }[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT date::text, premium::float, sge_price_usd::float as "sgePriceUsd", spot_price_usd::float as "spotPriceUsd", usdcny_rate::float as "usdcnyRate" FROM sge_data ORDER BY date DESC LIMIT $1`,
      [limit]
    );
    return rows.reverse();
  }

  async getLatestSGE(): Promise<{ date: string; premium: number; sgePriceUsd: number } | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT date::text, premium::float, sge_price_usd::float as "sgePriceUsd" FROM sge_data ORDER BY date DESC LIMIT 1`
    );
    return rows[0] || null;
  }

  async getSGEForDate(date: string): Promise<number | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT premium::float FROM sge_data WHERE date <= $1 ORDER BY date DESC LIMIT 1`,
      [date]
    );
    return rows[0]?.premium ?? null;
  }

  async getScoutSettings(): Promise<{ mode: "strict" | "shadow" | "adaptive"; killSwitch: boolean; minConfidence: number; intervalMinutes: number }> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT key, value FROM ai_scout_settings`);
    const map: Record<string, any> = {};
    for (const r of rows) map[r.key] = r.value;
    return {
      mode: (map.mode ?? "strict") as "strict" | "shadow" | "adaptive",
      killSwitch: Boolean(map.killSwitch ?? false),
      minConfidence: Number(map.minConfidence ?? 0.7),
      intervalMinutes: Number(map.intervalMinutes ?? 10),
    };
  }

  async setScoutSettings(updates: Partial<{ mode: "strict" | "shadow" | "adaptive"; killSwitch: boolean; minConfidence: number; intervalMinutes: number }>): Promise<void> {
    await priceTableReady;
    for (const [k, v] of Object.entries(updates)) {
      if (v === undefined) continue;
      await queryWithRetry(
        `INSERT INTO ai_scout_settings (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`,
        [k, JSON.stringify(v)]
      );
    }
  }

  async saveMorningBriefing(b: { briefingDate?: string | null; headline?: string | null; briefing: Record<string, any>; markets?: Record<string, any>[] }): Promise<number | null> {
    await priceTableReady;
    if (b.markets?.some((market: any) => !isFinitePositive(market?.price))) {
      throw new Error("Refusing to persist morning briefing containing an invalid market price");
    }
    // ON CONFLICT enforces one scheduled briefing per UTC day (restart/race safe).
    const { rows } = await queryWithRetry(
      `INSERT INTO morning_briefings (briefing_date, headline, briefing, markets)
       VALUES ($1,$2,$3::jsonb,$4::jsonb)
       ON CONFLICT (briefing_date) WHERE briefing_date IS NOT NULL DO NOTHING
       RETURNING id`,
      [b.briefingDate ?? null, b.headline ?? null, JSON.stringify(b.briefing), b.markets ? JSON.stringify(b.markets) : null]
    );
    return rows[0]?.id ?? null;
  }

  async listMorningBriefings(opts: { from?: string; to?: string; date?: string; limit?: number } = {}): Promise<any[]> {
    await priceTableReady;
    const conditions: string[] = [];
    const params: any[] = [];
    if (opts.from) { params.push(opts.from); conditions.push(`created_at >= $${params.length}`); }
    if (opts.to) { params.push(opts.to); conditions.push(`created_at <= $${params.length}`); }
    if (opts.date) { params.push(opts.date); conditions.push(`briefing_date = $${params.length}`); }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    params.push(opts.limit ?? 30);
    const { rows } = await queryWithRetry(
      `SELECT * FROM morning_briefings ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return rows;
  }

  async getMorningBriefing(id: number): Promise<any | undefined> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT * FROM morning_briefings WHERE id = $1`, [id]);
    return rows[0];
  }

  async getLatestUngradedBriefing(sinceISO: string): Promise<any | undefined> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT * FROM morning_briefings WHERE graded = FALSE AND briefing_date IS NOT NULL AND created_at >= $1 ORDER BY created_at DESC LIMIT 1`,
      [sinceISO]
    );
    return rows[0];
  }

  async updateMorningBriefingGrade(id: number, g: { accuracyScore: number; gradeNotes: string }): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `UPDATE morning_briefings SET graded = TRUE, accuracy_score = $2, grade_notes = $3 WHERE id = $1`,
      [id, g.accuracyScore, g.gradeNotes]
    );
  }

  async getMorningWatchlist(): Promise<string[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`SELECT value FROM ai_scout_settings WHERE key = 'morningWatchlist'`);
    const v = rows[0]?.value;
    if (Array.isArray(v) && v.length > 0 && v.every((s: any) => typeof s === "string")) return v;
    const { DEFAULT_WATCHLIST } = await import("./morning-briefing");
    return DEFAULT_WATCHLIST;
  }

  async setMorningWatchlist(symbols: string[]): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `INSERT INTO ai_scout_settings (key, value, updated_at) VALUES ('morningWatchlist', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`,
      [JSON.stringify(symbols)]
    );
  }

  async saveAiOverride(entry: { mode: string; proposal: any; context: any; reasoning: string; confidence: number; executed: boolean; rejectionReason?: string; positionId?: number | null }): Promise<number> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `INSERT INTO ai_overrides (mode, proposal, context, reasoning, confidence, executed, rejection_reason, position_id)
       VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6, $7, $8) RETURNING id`,
      [entry.mode, JSON.stringify(entry.proposal), JSON.stringify(entry.context), entry.reasoning, entry.confidence, entry.executed, entry.rejectionReason ?? null, entry.positionId ?? null]
    );
    return rows[0].id;
  }

  async updateAiOverrideOutcome(positionId: number, outcome: string, pnl: number): Promise<void> {
    await priceTableReady;
    await queryWithRetry(
      `UPDATE ai_overrides SET outcome=$1, pnl=$2, closed_at=NOW() WHERE position_id=$3 AND outcome IS NULL`,
      [outcome, pnl, positionId]
    );
  }

  async listAiOverrides(limit: number = 50): Promise<any[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT id, created_at, mode, proposal, context, reasoning, confidence, executed, rejection_reason, position_id, outcome, pnl, closed_at
       FROM ai_overrides ORDER BY created_at DESC LIMIT $1`,
      [limit]
    );
    return rows.map(r => ({
      id: r.id,
      createdAt: r.created_at,
      mode: r.mode,
      proposal: r.proposal,
      context: r.context,
      reasoning: r.reasoning,
      confidence: Number(r.confidence),
      executed: r.executed,
      rejectionReason: r.rejection_reason,
      positionId: r.position_id != null ? Number(r.position_id) : null,
      outcome: r.outcome,
      pnl: r.pnl != null ? Number(r.pnl) : null,
      closedAt: r.closed_at,
    }));
  }

  async getAiOverrideStats(): Promise<{ totalProposals: number; executed: number; shadow: number; rejected: number; closedTrades: number; wins: number; losses: number; winRate: number; totalPnl: number; avgConfidence: number }> {
    await priceTableReady;
    const { rows } = await queryWithRetry(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE executed = TRUE)::int AS executed,
        COUNT(*) FILTER (WHERE mode = 'shadow')::int AS shadow,
        COUNT(*) FILTER (WHERE rejection_reason IS NOT NULL)::int AS rejected,
        COUNT(*) FILTER (WHERE outcome IS NOT NULL)::int AS closed,
        COUNT(*) FILTER (WHERE pnl::float > 0)::int AS wins,
        COUNT(*) FILTER (WHERE pnl::float < 0)::int AS losses,
        COALESCE(SUM(pnl::float), 0) AS total_pnl,
        COALESCE(AVG(confidence::float), 0) AS avg_conf
      FROM ai_overrides
    `);
    const r = rows[0];
    const closed = Number(r.closed) || 0;
    const wins = Number(r.wins) || 0;
    return {
      totalProposals: Number(r.total),
      executed: Number(r.executed),
      shadow: Number(r.shadow),
      rejected: Number(r.rejected),
      closedTrades: closed,
      wins,
      losses: Number(r.losses),
      winRate: closed > 0 ? (wins / closed) * 100 : 0,
      totalPnl: Number(r.total_pnl),
      avgConfidence: Number(r.avg_conf),
    };
  }

  async saveLearnedKnowledge(entry: { content: string; summary?: string | null; ideaCount?: number; outcomeCount?: number }): Promise<number | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `INSERT INTO learned_knowledge (content, summary, idea_count, outcome_count)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [entry.content, entry.summary ?? null, entry.ideaCount ?? 0, entry.outcomeCount ?? 0]
    );
    return rows[0]?.id ?? null;
  }

  async getLatestLearnedKnowledge(): Promise<LearnedKnowledge | null> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT id, created_at, content, summary, idea_count, outcome_count
       FROM learned_knowledge ORDER BY created_at DESC LIMIT 1`
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: r.id,
      createdAt: r.created_at,
      content: r.content,
      summary: r.summary,
      ideaCount: Number(r.idea_count) || 0,
      outcomeCount: Number(r.outcome_count) || 0,
    };
  }

  async listLearnedKnowledge(limit: number = 20): Promise<LearnedKnowledge[]> {
    await priceTableReady;
    const { rows } = await queryWithRetry(
      `SELECT id, created_at, content, summary, idea_count, outcome_count
       FROM learned_knowledge ORDER BY created_at DESC LIMIT $1`,
      [limit]
    );
    return rows.map(r => ({
      id: r.id,
      createdAt: r.created_at,
      content: r.content,
      summary: r.summary,
      ideaCount: Number(r.idea_count) || 0,
      outcomeCount: Number(r.outcome_count) || 0,
    }));
  }

  async restoreLearnedKnowledge(id: number): Promise<LearnedKnowledge | null> {
    await priceTableReady;
    const { rows: src } = await queryWithRetry(
      `SELECT content, summary, idea_count, outcome_count
       FROM learned_knowledge WHERE id = $1`,
      [id]
    );
    if (src.length === 0) return null;
    const s = src[0];
    const { rows } = await queryWithRetry(
      `INSERT INTO learned_knowledge (content, summary, idea_count, outcome_count)
       VALUES ($1, $2, $3, $4)
       RETURNING id, created_at, content, summary, idea_count, outcome_count`,
      [s.content, s.summary ?? null, Number(s.idea_count) || 0, Number(s.outcome_count) || 0]
    );
    const r = rows[0];
    return {
      id: r.id,
      createdAt: r.created_at,
      content: r.content,
      summary: r.summary,
      ideaCount: Number(r.idea_count) || 0,
      outcomeCount: Number(r.outcome_count) || 0,
    };
  }
}

export const storage = new DatabaseStorage();
