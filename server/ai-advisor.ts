import { openai } from "./replit_integrations/audio/client";
import { z } from "zod";
import type { BacktestResult, BacktestConfig, BacktestStats, Trade } from "../shared/schema";
import type { AsianMarketSnapshot, EconomicEvent } from "./data-fetcher";

export type AdvisorRequest = {
  backtestId?: string;
  stats?: BacktestStats;
  config?: BacktestConfig;
  trades?: Trade[];
  monthlyReturns?: { month: string; return: number; trades: number }[];
  regimeCounts?: { range: number; trend: number; no_trade: number };
  asianMarkets?: AsianMarketSnapshot[];
  upcomingEvents?: EconomicEvent[];
  userQuestion?: string;
};

export type AdvisorResponse = {
  marketAnalysis: string;
  patternObservations: string;
  parameterSuggestions: ParameterSuggestion[];
  riskWarnings: string[];
  overallAssessment: string;
};

export type ParameterSuggestion = {
  parameter: string;
  currentValue: string | number;
  suggestedValue: string | number;
  rationale: string;
  expectedImpact: string;
};

const advisorResponseSchema = z.object({
  marketAnalysis: z.string().default("No market analysis available."),
  patternObservations: z.string().default("No patterns identified."),
  parameterSuggestions: z.array(z.object({
    parameter: z.string(),
    currentValue: z.union([z.string(), z.number()]),
    suggestedValue: z.union([z.string(), z.number()]),
    rationale: z.string(),
    expectedImpact: z.string(),
  })).default([]),
  riskWarnings: z.array(z.string()).default([]),
  overallAssessment: z.string().default("Unable to generate assessment."),
});

export const analyzeRequestSchema = z.object({
  backtestId: z.string().optional(),
  userQuestion: z.string().max(1000).optional(),
});

export const chatRequestSchema = z.object({
  message: z.string().min(1).max(1000),
  context: z.object({
    backtestId: z.string().optional(),
  }).optional(),
});

let lastCallTimestamp = 0;
const MIN_INTERVAL_MS = 3000;

export function checkRateLimit(): boolean {
  const now = Date.now();
  if (now - lastCallTimestamp < MIN_INTERVAL_MS) {
    return false;
  }
  lastCallTimestamp = now;
  return true;
}

function buildSystemPrompt(): string {
  return `You are an expert quantitative trading advisor specializing in XAUUSD (Gold) strategies. You analyze backtest results from a 3-state regime classifier (Range/Trend/No-Trade) that trades gold using H4 structure detection and H1 execution.

The strategy uses:
- ATR-based stop losses (configurable multiplier × H1 ATR)
- Fixed reward:risk ratio (default 4:1)
- Range trading: rejection entries at H4 support/resistance extremes
- Trend trading: breakout acceptance with retest confirmation
- No-trade filter: midpoint dead zone, news blackouts, session filters
- Gap detection: blocks entries after large open-vs-prev-close gaps
- Session Opening Range Bias (ORB): first H1 candle of session sets directional filter

Key configurable parameters:
- atrPeriod (5-50, default 14)
- atrStopMultiplier (0.5-5, default 2.0)
- rewardRatio (1-20, default 4.0)
- compressionThreshold (0.001-0.1, default 0.012) — H4 BB width for range detection
- expansionThreshold (1.01-3, default 1.2) — ATR ratio for trend detection
- rangeWidthBars (5-50, default 12) — lookback for H4 range
- midpointBandPct (0.01-0.5, default 0.15) — no-trade zone width
- retestBuffer (0.1-20, default 2.0) — acceptance retest tolerance
- wickRatio (0.5-5, default 1.2) — rejection candle validation
- sessionMode — London+NewYork, London, NewYork, All
- gapThresholdAtr (0.1-5, default 0.5) — gap detection sensitivity
- gapCooldownBars (1-12, default 3)

When analyzing results:
1. Focus on win rate vs reward ratio relationship (4:1 R:R needs ~25%+ win rate to be profitable)
2. Examine regime distribution — too many no-trade bars suggests overly strict filters
3. Look for consecutive loss streaks and drawdown patterns
4. Compare range vs trend trade performance
5. Consider monthly seasonality patterns
6. If Asian market data is provided, assess how current Asian session momentum might affect gold

Always respond with valid JSON matching this exact structure:
{
  "marketAnalysis": "string — current market context assessment based on available data",
  "patternObservations": "string — patterns found in the backtest results",
  "parameterSuggestions": [
    {
      "parameter": "parameter name",
      "currentValue": "current value",
      "suggestedValue": "suggested value",
      "rationale": "why this change",
      "expectedImpact": "what improvement to expect"
    }
  ],
  "riskWarnings": ["array of risk warnings"],
  "overallAssessment": "string — overall strategy health and next steps"
}`;
}

function buildUserPrompt(req: AdvisorRequest): string {
  const parts: string[] = [];

  if (req.config) {
    parts.push(`## Current Configuration
${JSON.stringify(req.config, null, 2)}`);
  }

  if (req.stats) {
    parts.push(`## Backtest Statistics
- Total Trades: ${req.stats.totalTrades}
- Win Rate: ${req.stats.winRate}%
- Net P&L: $${req.stats.netPnl.toFixed(2)} (${req.stats.returnPct}%)
- Profit Factor: ${req.stats.profitFactor}x
- Max Drawdown: $${req.stats.maxDrawdown.toFixed(2)} (${req.stats.maxDrawdownPct.toFixed(1)}%)
- Average R: ${req.stats.avgR}R
- Range Trades: ${req.stats.rangeTrades} (Win: ${req.stats.rangeWinRate}%, P&L: $${req.stats.rangePnl.toFixed(2)})
- Trend Trades: ${req.stats.trendTrades} (Win: ${req.stats.trendWinRate}%, P&L: $${req.stats.trendPnl.toFixed(2)})
- No-Trade Bars: ${req.stats.noTradeBarCount}
- Consecutive Wins: ${req.stats.consecutiveWins}
- Consecutive Losses: ${req.stats.consecutiveLosses}
- Avg Holding Bars: ${req.stats.avgHoldingBars}`);
  }

  if (req.regimeCounts) {
    const total = req.regimeCounts.range + req.regimeCounts.trend + req.regimeCounts.no_trade;
    parts.push(`## Regime Distribution
- Range bars: ${req.regimeCounts.range} (${((req.regimeCounts.range / total) * 100).toFixed(1)}%)
- Trend bars: ${req.regimeCounts.trend} (${((req.regimeCounts.trend / total) * 100).toFixed(1)}%)
- No-trade bars: ${req.regimeCounts.no_trade} (${((req.regimeCounts.no_trade / total) * 100).toFixed(1)}%)`);
  }

  if (req.monthlyReturns && req.monthlyReturns.length > 0) {
    parts.push(`## Monthly Returns
${req.monthlyReturns.map(m => `${m.month}: ${m.return >= 0 ? '+' : ''}${m.return.toFixed(2)}% (${m.trades} trades)`).join('\n')}`);
  }

  if (req.trades && req.trades.length > 0) {
    const last20 = req.trades.slice(-20);
    parts.push(`## Recent Trades (last ${last20.length})
${last20.map(t => `${t.entryTime.substring(0, 10)} ${t.side.toUpperCase()} ${t.regime} | Entry: ${t.entryPrice.toFixed(2)} Exit: ${t.exitPrice.toFixed(2)} | ${t.exitReason} | ${t.resultR >= 0 ? '+' : ''}${t.resultR}R ($${t.pnl.toFixed(2)})`).join('\n')}`);
  }

  if (req.asianMarkets && req.asianMarkets.length > 0) {
    parts.push(`## Current Asian Market Session
${req.asianMarkets.map(a => `${a.name} (${a.symbol}): ${a.price.toLocaleString()} | ${a.changePct >= 0 ? '+' : ''}${a.changePct.toFixed(2)}%`).join('\n')}`);
  }

  if (req.upcomingEvents && req.upcomingEvents.length > 0) {
    const upcoming = req.upcomingEvents
      .filter(e => new Date(e.timestamp) >= new Date())
      .slice(0, 10);
    if (upcoming.length > 0) {
      parts.push(`## Upcoming Economic Events
${upcoming.map(e => `${e.timestamp.substring(0, 16)} | ${e.event} (${e.impact} impact)`).join('\n')}`);
    }
  }

  if (req.userQuestion) {
    parts.push(`## User Question
${req.userQuestion}`);
  }

  if (parts.length === 0) {
    parts.push("No backtest data provided. Please provide general XAUUSD strategy guidance for a 3-state regime classifier approach.");
  }

  return parts.join('\n\n');
}

export async function getAdvisorAnalysis(req: AdvisorRequest): Promise<AdvisorResponse> {
  const systemPrompt = buildSystemPrompt();
  const userPrompt = buildUserPrompt(req);

  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.7,
    max_tokens: 2000,
    response_format: { type: "json_object" },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error("No response from AI advisor");
  }

  const raw = JSON.parse(content);
  const parsed = advisorResponseSchema.parse(raw);

  return parsed as AdvisorResponse;
}
