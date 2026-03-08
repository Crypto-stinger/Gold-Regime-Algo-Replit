import { z } from "zod";

export const backtestConfigSchema = z.object({
  startingBalance: z.number().min(100).max(1000000).default(1500),
  rewardRatio: z.number().min(1).max(20).default(4),
  atrPeriod: z.number().min(5).max(50).default(14),
  atrMultiplier: z.number().min(0.5).max(5).default(1.5),
  regimeThreshold: z.number().min(1.05).max(2).default(1.2),
  riskPercent: z.number().min(0.1).max(10).default(1),
  fromDate: z.string().default("2023-01-01"),
  toDate: z.string().default("2024-12-31"),
});

export type BacktestConfig = z.infer<typeof backtestConfigSchema>;

export type Candle = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  atr?: number;
  regime?: "trend" | "range" | "neutral";
};

export type Trade = {
  id: string;
  entryTime: string;
  exitTime: string;
  direction: "long" | "short";
  regime: "trend" | "range";
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskAmount: number;
  pnl: number;
  pnlPercent: number;
  result: "win" | "loss";
  balance: number;
  holdingHours: number;
};

export type EquityPoint = {
  time: string;
  balance: number;
  drawdown: number;
  drawdownPct: number;
  tradeCount: number;
};

export type BacktestStats = {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  totalPnl: number;
  totalPnlPercent: number;
  profitFactor: number;
  maxDrawdown: number;
  maxDrawdownPercent: number;
  sharpeRatio: number;
  finalBalance: number;
  avgWin: number;
  avgLoss: number;
  bestTrade: number;
  worstTrade: number;
  avgHoldingHours: number;
  trendTrades: number;
  rangeTrades: number;
  trendWinRate: number;
  rangeWinRate: number;
  expectancy: number;
  consecutiveWins: number;
  consecutiveLosses: number;
};

export type BacktestResult = {
  id: string;
  config: BacktestConfig;
  trades: Trade[];
  stats: BacktestStats;
  equityCurve: EquityPoint[];
  regimeDistribution: { trend: number; range: number; neutral: number };
  monthlyReturns: { month: string; return: number; trades: number }[];
  createdAt: string;
};
