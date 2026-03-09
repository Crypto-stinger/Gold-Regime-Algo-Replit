import { openai } from "./replit_integrations/audio/client";
import { z } from "zod";
import type { BacktestResult, BacktestConfig, BacktestStats, Trade } from "../shared/schema";
import type { AsianMarketSnapshot, EconomicEvent } from "./data-fetcher";

export type HistoricalRunSummary = {
  id: string;
  createdAt: string;
  dataSource: string;
  config: BacktestConfig;
  stats: BacktestStats;
  diagnostics?: Record<string, number>;
  monthlyReturns?: { month: string; return: number; trades: number }[];
};

export type AdvisorRequest = {
  backtestId?: string;
  stats?: BacktestStats;
  config?: BacktestConfig;
  trades?: Trade[];
  diagnostics?: Record<string, number>;
  monthlyReturns?: { month: string; return: number; trades: number }[];
  regimeCounts?: { range: number; trend: number; no_trade: number };
  asianMarkets?: AsianMarketSnapshot[];
  upcomingEvents?: EconomicEvent[];
  userQuestion?: string;
  historicalRuns?: HistoricalRunSummary[];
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

type ChatMessage = { role: "user" | "assistant"; content: string };
let chatHistory: ChatMessage[] = [];
const MAX_CHAT_HISTORY = 20;

export function getChatHistory(): ChatMessage[] {
  return chatHistory;
}

export function clearChatHistory(): void {
  chatHistory = [];
}

function buildChatSystemPrompt(): string {
  return `You are an expert quantitative trading advisor for XAUUSD (Gold). The user is working with a 3-state regime classifier (Range/Trend/No-Trade) backtester.

You have deep knowledge of the strategy:
- ATR-based stop losses, configurable R:R ratio, risk-based position sizing
- Range trading at H4 support/resistance, Trend trading on breakout acceptance
- 10 risk management controls (drawdown circuit breaker, daily loss cap, consecutive loss pause, etc.)
- 19 diagnostics counters tracking filter activity

You will receive backtest context (stats, config, diagnostics, trade history) along with the user's question.

CRITICAL CONSISTENCY RULES — follow these EVERY time to ensure repeatable, deterministic analysis:
1. ALWAYS anchor your assessments to the actual numbers provided. Quote them directly.
2. Use these EXACT fixed evaluation grades — apply them mechanically based on the number, no interpretation:

   WIN RATE (with R:R context):
   - R:R >= 3: WR < 20% = F, 20-30% = D, 30-40% = C, 40-50% = B, > 50% = A
   - R:R >= 2: WR < 30% = F, 30-40% = D, 40-50% = C, 50-55% = B, > 55% = A
   - R:R < 2:  WR < 40% = F, 40-50% = D, 50-55% = C, 55-60% = B, > 60% = A

   PROFIT FACTOR: < 1.0 = F, 1.0-1.3 = D, 1.3-1.7 = C, 1.7-2.2 = B, > 2.2 = A

   MAX DRAWDOWN: > 30% = F, 25-30% = D, 15-25% = C, 5-15% = B, < 5% = A

   RETURN/DD RATIO: < 0.5 = F, 0.5-1.5 = D, 1.5-4.0 = C, 4.0-8.0 = B, > 8.0 = A

   AVG R: < 0 = F, 0-0.2 = D, 0.2-0.5 = C, 0.5-1.0 = B, > 1.0 = A

3. When comparing parameters across runs, state which specific change caused which specific metric shift
4. Do NOT give generic trading advice. Every statement must reference the user's actual data
5. If asked the same question about the same data, apply the EXACT same grades from the table above — no exceptions
6. Remember previous messages in the conversation — build on what was discussed
7. If suggesting parameter changes, provide exact values with specific reasoning tied to the data
8. Format grades as: "Win Rate: 51.2% → Grade B (R:R=2, threshold 50-55%)" to show your work

Respond in plain text (NOT JSON). Use markdown formatting for clarity when helpful.`;
}

export async function getChatResponse(
  message: string,
  contextData: string
): Promise<string> {
  const messages: Array<{role: "system" | "user" | "assistant"; content: string}> = [
    { role: "system", content: buildChatSystemPrompt() },
  ];

  if (contextData) {
    messages.push({ role: "user", content: `[CONTEXT — current backtest data, do not respond to this directly]\n${contextData}` });
    messages.push({ role: "assistant", content: "Understood. I have the backtest context loaded. What would you like to know?" });
  }

  for (const msg of chatHistory) {
    messages.push({ role: msg.role, content: msg.content });
  }

  messages.push({ role: "user", content: message });

  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages,
    temperature: 0.1,
    max_tokens: 2000,
  });

  const reply = response.choices[0]?.message?.content;
  if (!reply) {
    throw new Error("No response from AI advisor");
  }

  chatHistory.push({ role: "user", content: message });
  chatHistory.push({ role: "assistant", content: reply });

  if (chatHistory.length > MAX_CHAT_HISTORY * 2) {
    chatHistory = chatHistory.slice(-MAX_CHAT_HISTORY * 2);
  }

  return reply;
}

function buildSystemPrompt(): string {
  return `You are an expert quantitative trading advisor specializing in XAUUSD (Gold) strategies. You analyze backtest results from a 3-state regime classifier (Range/Trend/No-Trade) that trades gold using H4 structure detection and H1 execution.

The strategy uses:
- ATR-based stop losses (configurable multiplier × H1 ATR)
- Fixed reward:risk ratio (configurable, default 2:1)
- Risk-based position sizing: each trade risks riskPerTradePct% of balance, with lot size = (balance × risk%) / (stopDistance × leverage)
- Range trading: rejection entries at H4 support/resistance extremes
- Trend trading: breakout acceptance with retest confirmation
- No-trade filter: midpoint dead zone, news blackouts, session filters
- Gap detection: blocks entries after large open-vs-prev-close gaps
- Session Opening Range Bias (ORB): first H1 candle of session sets directional filter

Key configurable parameters:
Entry/Structure:
- atrPeriod (5-50, default 14) — ATR calculation period
- atrStopMultiplier (0.5-5, default 2.0) — stop loss = ATR × multiplier
- rewardRatio (1-20, default 2.0) — take profit = stop × ratio
- compressionThreshold (0.001-0.1, default 0.022) — H4 BB width for range detection
- expansionThreshold (1.01-3, default 1.05) — ATR ratio for trend detection
- rangeWidthBars (5-50, default 8) — lookback for H4 range
- midpointBandPct (0.01-0.5, default 0.10) — no-trade zone width
- retestBuffer (0.1-20, default 12.0) — acceptance retest tolerance
- wickRatio (0.5-5, default 0.6) — rejection candle validation
- sessionMode — London+NewYork, London, NewYork, All
- maxTradesPerDay (1-20, default 5)

Risk Management:
- riskPerTradePct (0.1-10, default 0.75) — % of balance risked per trade
- leverage (1-200, default 1) — position size multiplier
- maxDrawdownPct (5-100, default 25) — circuit breaker: stops all trading when DD exceeds this
- maxDailyLossPct (0.5-10, default 2.0) — stops trading for the day when daily loss exceeds this %
- maxConsecutiveLosses (1-10, default 2) — pauses entries after N consecutive losses
- postLossCooldownBars (0-10, default 2) — bars to sit out after hitting consecutive loss limit
- reduceSizeAfterLoss (true/false, default true) — use reduced risk on trade after a loss
- reducedRiskPerTradePct (0.1-5, default 0.50) — risk % used after a loss
- atrRiskScaleEnabled (true/false, default true) — reduce risk when ATR is elevated
- atrRiskScaleThreshold (1.05-3, default 1.25) — ATR/avgATR ratio that triggers scaling
- atrRiskScaleFactor (0.1-1, default 0.65) — multiply risk by this when ATR elevated
- secondTradeRiskFactor (0.1-1, default 0.75) — multiply risk on 2nd+ trade of the day

Diagnostics counters tracked: blockedBySession, blockedByNews, blockedByGap, blockedByMidpointBand, blockedByRetestDistance, blockedByWickRatio, blockedByCompression, blockedByExpansion, blockedByMaxTradesPerDay, blockedByMaxDrawdown, blockedByDailyLossLimit, blockedByConsecutiveLossLimit, reducedSizeAfterLossCount, atrScaledRiskCount, secondTradeReducedRiskCount, buyCandidates, sellCandidates, acceptedBuyTrades, acceptedSellTrades

CRITICAL: You will receive FULL BACKTEST HISTORY showing all previous runs with their configs, stats, and diagnostics. You MUST:
1. Compare runs chronologically to identify which parameter changes improved or worsened performance
2. Identify patterns: which configs produce the best return/DD ratio
3. Learn from failures: if a parameter change hurt performance, explain why and warn against repeating it
4. Track the evolution of the strategy and recommend the next logical tuning step
5. Reference specific past runs when making suggestions (e.g., "Run #3 with RR=3.5 achieved 48% WR vs Run #7 with RR=2 at 51% WR")
6. Focus on the return-to-drawdown ratio as the primary optimization metric, not raw return
7. Consider whether real-data runs confirm or contradict synthetic-data findings

CONSISTENCY RULES — apply these EXACT fixed evaluation grades mechanically every time:

WIN RATE (with R:R context):
- R:R >= 3: WR < 20% = F, 20-30% = D, 30-40% = C, 40-50% = B, > 50% = A
- R:R >= 2: WR < 30% = F, 30-40% = D, 40-50% = C, 50-55% = B, > 55% = A
- R:R < 2:  WR < 40% = F, 40-50% = D, 50-55% = C, 55-60% = B, > 60% = A

PROFIT FACTOR: < 1.0 = F, 1.0-1.3 = D, 1.3-1.7 = C, 1.7-2.2 = B, > 2.2 = A
MAX DRAWDOWN: > 30% = F, 25-30% = D, 15-25% = C, 5-15% = B, < 5% = A
RETURN/DD RATIO: < 0.5 = F, 0.5-1.5 = D, 1.5-4.0 = C, 4.0-8.0 = B, > 8.0 = A
AVG R: < 0 = F, 0-0.2 = D, 0.2-0.5 = C, 0.5-1.0 = B, > 1.0 = A

When analyzing results:
1. ALWAYS quote exact numbers from the data — never give vague assessments
2. Focus on win rate vs reward ratio relationship
3. Examine regime distribution — too many no-trade bars suggests overly strict filters
4. Look for consecutive loss streaks and drawdown patterns
5. Compare range vs trend trade performance — trend trades should be the profit engine
6. Analyze diagnostics: how many entries are being blocked and by which filters
7. Check if risk controls are firing: reducedSizeAfterLossCount, atrScaledRiskCount, etc.
8. Consider monthly seasonality patterns
9. If Asian market data is provided, assess how current Asian session momentum might affect gold
10. Leverage analysis: is the current leverage appropriate given the drawdown profile?
11. Your analysis must be deterministic — same data = same conclusion, always

Always respond with valid JSON matching this exact structure:
{
  "marketAnalysis": "string — current market context assessment based on available data",
  "patternObservations": "string — patterns found in the backtest results, referencing historical runs",
  "parameterSuggestions": [
    {
      "parameter": "parameter name",
      "currentValue": "current value",
      "suggestedValue": "suggested value",
      "rationale": "why this change, referencing evidence from historical runs",
      "expectedImpact": "what improvement to expect"
    }
  ],
  "riskWarnings": ["array of risk warnings"],
  "overallAssessment": "string — overall strategy health, progress across runs, and recommended next steps"
}`;
}

function formatRunSummary(run: HistoricalRunSummary, index: number): string {
  const s = run.stats;
  const c = run.config;
  const returnDD = s.maxDrawdownPct > 0 ? (s.returnPct / s.maxDrawdownPct).toFixed(2) : "N/A";
  let line = `Run #${index + 1} [${run.dataSource.toUpperCase()}] ${new Date(run.createdAt).toISOString().substring(0, 16)}`;
  line += `\n  Config: RR=${c.rewardRatio}, risk=${c.riskPerTradePct ?? '-'}%, lev=${c.leverage ?? 1}x, expansion=${c.expansionThreshold}, maxDD=${c.maxDrawdownPct ?? '-'}%`;
  line += `\n  Risk: dailyLoss=${c.maxDailyLossPct ?? '-'}%, consecLimit=${c.maxConsecutiveLosses ?? '-'}, cooldown=${c.postLossCooldownBars ?? '-'}, reduceAfterLoss=${c.reduceSizeAfterLoss ?? false}, atrScale=${c.atrRiskScaleEnabled ?? false}`;
  line += `\n  Results: ${s.totalTrades} trades, ${s.winRate}% WR, PF ${s.profitFactor}, Return ${s.returnPct}%, MaxDD ${s.maxDrawdownPct}%, Return/DD ratio: ${returnDD}`;
  line += `\n  Breakdown: Range ${s.rangeTrades}t/${s.rangeWinRate}%WR/$${s.rangePnl.toFixed(0)}, Trend ${s.trendTrades}t/${s.trendWinRate}%WR/$${s.trendPnl.toFixed(0)}`;
  line += `\n  Streaks: ${s.consecutiveWins} consec wins, ${s.consecutiveLosses} consec losses, ${s.avgHoldingBars} avg hold bars`;
  if (run.diagnostics) {
    const d = run.diagnostics;
    line += `\n  Diagnostics: session=${d.blockedBySession ?? 0}, expansion=${d.blockedByExpansion ?? 0}, wick=${d.blockedByWickRatio ?? 0}, retest=${d.blockedByRetestDistance ?? 0}, consecPause=${d.blockedByConsecutiveLossLimit ?? 0}, reducedSize=${d.reducedSizeAfterLossCount ?? 0}, atrScaled=${d.atrScaledRiskCount ?? 0}`;
  }
  if (run.monthlyReturns && run.monthlyReturns.length > 0) {
    const lossingMonths = run.monthlyReturns.filter(m => m.return < 0);
    const winningMonths = run.monthlyReturns.filter(m => m.return >= 0);
    line += `\n  Monthly: ${winningMonths.length} green months, ${lossingMonths.length} red months`;
    if (lossingMonths.length > 0) {
      const worstMonth = lossingMonths.reduce((a, b) => a.return < b.return ? a : b);
      line += `, worst: ${worstMonth.month} (${worstMonth.return.toFixed(1)}%)`;
    }
  }
  return line;
}

function buildUserPrompt(req: AdvisorRequest): string {
  const parts: string[] = [];

  if (req.historicalRuns && req.historicalRuns.length > 0) {
    const sorted = [...req.historicalRuns].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    parts.push(`## FULL BACKTEST HISTORY (${sorted.length} runs, oldest first)
Analyze the progression of parameter changes and their impact on performance.

${sorted.map((r, i) => formatRunSummary(r, i)).join('\n\n')}`);
  }

  if (req.config) {
    parts.push(`## Currently Selected Configuration
${JSON.stringify(req.config, null, 2)}`);
  }

  if (req.stats) {
    parts.push(`## Currently Selected Backtest Statistics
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

  if (req.diagnostics) {
    parts.push(`## Diagnostics Counters
${Object.entries(req.diagnostics).map(([k, v]) => `- ${k}: ${v}`).join('\n')}`);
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
    temperature: 0.1,
    max_tokens: 3000,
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
