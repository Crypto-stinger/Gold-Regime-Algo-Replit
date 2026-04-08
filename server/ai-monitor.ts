import { openai as replit_openai } from "./replit_integrations/audio/client";
import { storage } from "./storage";
import { getCachedData, getDataFreshness, getLatestGVZ, getGVZPercentileForValue, getLatestCOT } from "./data-fetcher";
import { getLockedParams } from "./locked-params";
import { calcATR, calcBBWidth } from "./regime-engine";
import { getWatchdogStatus } from "./system-watchdog";
import type { LiveTrader } from "./live-trader";

const openai = replit_openai;
const AI_MODEL = process.env.OPENAI_MODEL || "gpt-4o";

let monitorInterval: NodeJS.Timeout | null = null;
let startupTimeout: NodeJS.Timeout | null = null;
let activeLiveTrader: LiveTrader | null = null;
let lastReviewHour = -1;

export function setMonitorTrader(trader: LiveTrader) {
  activeLiveTrader = trader;
}

export function startAIMonitor(trader: LiveTrader) {
  activeLiveTrader = trader;
  if (monitorInterval) clearInterval(monitorInterval);

  monitorInterval = setInterval(() => {
    runMonitorCycle().catch(err => console.error("[AI Monitor] cycle error:", err.message));
  }, 5 * 60 * 1000);

  if (startupTimeout) clearTimeout(startupTimeout);
  startupTimeout = setTimeout(() => {
    startupTimeout = null;
    runInitialReview().catch(err => console.error("[AI Monitor] initial review error:", err.message));
  }, 30000);

  console.log("[AI Monitor] Started — reviewing market every 5 minutes, deep analysis every hour");
}

async function runInitialReview() {
  if (!activeLiveTrader || !activeLiveTrader.isRunning) return;
  console.log("[AI Monitor] Running startup review");
  lastReviewHour = new Date().getUTCHours();
  await runHourlyReview();
}

export function stopAIMonitor() {
  if (startupTimeout) {
    clearTimeout(startupTimeout);
    startupTimeout = null;
  }
  if (monitorInterval) {
    clearInterval(monitorInterval);
    monitorInterval = null;
  }
  console.log("[AI Monitor] Stopped");
}

async function runMonitorCycle() {
  if (!activeLiveTrader || !activeLiveTrader.isRunning) return;

  const now = new Date();
  const utcDay = now.getUTCDay();
  const utcHour = now.getUTCHours();

  const isMarketHours = utcDay >= 1 && utcDay <= 5 && utcHour >= 6 && utcHour <= 22;

  if (utcHour !== lastReviewHour) {
    lastReviewHour = utcHour;
    if (isMarketHours) {
      await runHourlyReview();
    } else if (utcHour % 4 === 0) {
      await runHourlyReview();
    }
  }
}

async function runHourlyReview() {
  try {
    const state = activeLiveTrader!.getState();
    const analysis = activeLiveTrader!.getAnalysis();
    const decisions = await storage.getRecentTradeDecisions(20);
    const observations = await storage.getRecentObservations(12);
    const learnings = await storage.getLearnings(undefined, 0.3);
    const decisionStats = await storage.getTradeDecisionStats();
    const cached = getCachedData();
    const params = await getLockedParams();

    const events = (cached as any)?.events || [];
    const upcomingEvents = events
      .filter((e: any) => new Date(e.timestamp || e.date).getTime() > Date.now())
      .slice(0, 5);

    const recentDecisionSummary = decisions.slice(0, 10).map((d: any) => {
      return `${new Date(d.timestamp).toISOString().substring(11, 16)} UTC | ${d.decision.toUpperCase()} | ${d.block_reason || d.side || '-'} | price=$${Number(d.price).toFixed(2)} | regime=${d.regime}`;
    }).join('\n');

    const observationSummary = observations.slice(0, 6).map((o: any) => {
      return `${new Date(o.timestamp).toISOString().substring(11, 16)} UTC | $${Number(o.price).toFixed(2)} | spread=$${Number(o.spread || 0).toFixed(2)} | ATR_H1=$${Number(o.atr_h1 || 0).toFixed(2)} | regime=${o.regime}`;
    }).join('\n');

    const learningSummary = learnings.slice(0, 20).map((l: any) => {
      return `[${l.category}] (conf=${Number(l.confidence).toFixed(1)}, seen=${l.times_reinforced}x): ${l.insight}`;
    }).join('\n');

    const watchdog = getWatchdogStatus();
    const recentWatchdogErrors = watchdog.recentEvents
      .filter((e: any) => e.severity === "error" && (Date.now() - new Date(e.timestamp).getTime()) < 60 * 60 * 1000)
      .map((e: any) => `${new Date(e.timestamp).toISOString().substring(11, 16)} UTC | [${e.source}] ${e.message}`)
      .join('\n');
    const healthSummary = watchdog.checks
      .filter((c: any) => c.status !== "ok")
      .map((c: any) => `[${c.status.toUpperCase()}] ${c.name}: ${c.message}`)
      .join('\n');

    const prompt = `You are the AI brain of a XAUUSD algorithmic trading system running on a live demo account (treated as real money). Your role is to continuously learn from real market behavior and improve over time.

## SYSTEM HEALTH
${healthSummary || 'All systems healthy'}

## RECENT SYSTEM ERRORS (last hour)
${recentWatchdogErrors || 'No errors'}

## MARKET HOURS
XAUUSD market: Sunday 22:00 UTC – Friday 22:00 UTC. Closed all Saturday and Sunday until 22:00.
Current time: ${new Date().toUTCString()}
Market status: ${(() => { const d = new Date(); const day = d.getUTCDay(); const h = d.getUTCHours(); if (day === 6) return 'CLOSED (Saturday)'; if (day === 0 && h < 22) return 'CLOSED (Sunday pre-open)'; if (day === 5 && h >= 22) return 'CLOSED (Friday post-close)'; return 'OPEN'; })()}

## CURRENT STATE
- Price: $${state.currentPrice.toFixed(2)}
- Regime: ${state.regime}
- GVZ (Gold Volatility Index): ${(() => { const g = getLatestGVZ(); return g ? `${Number(g.value).toFixed(1)} (P${getGVZPercentileForValue(Number(g.value))}, date=${g.date})` : 'N/A'; })()}
- COT (Commitment of Traders): ${(() => { const c = getLatestCOT(); return c ? `Net ${c.netPosition.toLocaleString()} (P${c.percentile}, ${c.sentiment}, date=${c.date})` : 'N/A'; })()}
- Positions: ${state.positions.length} open
- Today's P&L: $${state.dailyPnl.toFixed(2)}
- Total P&L: $${state.totalPnl.toFixed(2)}
- Trades today: ${state.tradestoday}/${params.maxTradesPerDay}
- Consecutive losses: ${state.consecutiveLosses}/${params.maxConsecutiveLosses}
- Balance: $${(state.params.startingBalance + state.totalPnl).toFixed(2)}

## RECENT DECISIONS (last 10)
${recentDecisionSummary || 'No decisions recorded yet'}

## RECENT MARKET OBSERVATIONS (hourly snapshots)
${observationSummary || 'No observations yet'}

## LIFETIME STATS
- Total decisions: ${decisionStats.total} (${decisionStats.entries} entries, ${decisionStats.skips} skips)
- Outcomes: ${decisionStats.wins} wins, ${decisionStats.losses} losses
- Total realized P&L: $${Number(decisionStats.total_pnl || 0).toFixed(2)}

## YOUR ACCUMULATED LEARNINGS
${learningSummary || 'No learnings yet — this is a fresh start. Begin building knowledge.'}

## UPCOMING EVENTS
${upcomingEvents.map((e: any) => `${e.timestamp || e.date} | ${e.title || e.event}`).join('\n') || 'None upcoming'}

## LOCKED PARAMETERS
ATR Stop: ${params.atrStopMultiplier}x | RR: ${params.rewardRatio}:1 | Risk: ${params.riskPerTradePct}%
Session: ${params.sessionMode} | Compression: ${params.compressionThreshold} | Expansion: ${params.expansionThreshold}
GVZ Filter: ${params.gvzEnabled !== false ? 'ENABLED' : 'DISABLED'} | Range threshold: P${params.gvzRangeThreshold ?? 25} | Trend threshold: P${params.gvzTrendThreshold ?? 75}
COT Filter: ${params.cotEnabled !== false ? 'ENABLED' : 'DISABLED'} | Bullish threshold: P${params.cotBullishThreshold ?? 75} | Bearish threshold: P${params.cotBearishThreshold ?? 25}
Avoid Hours: ${params.avoidHoursEnabled !== false ? 'ENABLED' : 'DISABLED'} | Hours (UTC): ${(params.avoidHoursUTC || [21,22,23,0]).join(',')}
Peak Hours: ${params.peakHoursEnabled ? 'ENABLED' : 'DISABLED'}${params.peakHoursEnabled && params.peakHoursUTC?.length ? ' | Hours (UTC): ' + params.peakHoursUTC.join(',') : ''}

## GVZ INTERPRETATION GUIDE
The GVZ (Gold Volatility Index) is the CBOE's implied volatility index for gold options — it measures how much the market EXPECTS gold to move.
- GVZ Percentile is a 252-day (1 trading year) rolling rank of the current GVZ value vs history.
- P<25 = LOW implied volatility → market expects calm, mean-reverting price action → CONFIRMS RANGE regime. Best for range-bound entries at support/resistance.
- P>75 = HIGH implied volatility → market expects large moves → CONFIRMS TREND regime. Best for breakout/momentum entries.
- P25-P75 = NEUTRAL — GVZ neither confirms nor denies the technical regime signal. The system relies purely on BB width, ADX, and ATR.
- DISAGREEMENT: When technical indicators say "range" but GVZ says "high vol" (or vice versa), the system blocks trades (no_trade). This is a SAFETY feature — learn when these disagreements happen and what follows.
- Track whether GVZ-filtered trades have better outcomes than non-filtered ones. Note when GVZ transitions predict regime changes.

## COT (COMMITMENT OF TRADERS) INTERPRETATION GUIDE
COT data from CFTC shows speculative (non-commercial) positioning in Gold futures — it reveals what "smart money" is doing.
- Net Position = Non-Commercial Long - Non-Commercial Short contracts. Positive = speculators are net long (bullish).
- Percentile is a 156-week (3-year) rolling rank of current net position vs history.
- P>75 = EXTREMELY BULLISH positioning → speculators heavily long → confirms upside trend breakouts, blocks short breakouts (don't fight the crowd).
- P<25 = EXTREMELY BEARISH positioning → speculators heavily short or reduced longs → confirms downside trend, blocks long breakouts.
- P25-P75 = NEUTRAL positioning — COT doesn't override technical signals.
- COT is WEEKLY data (released Fridays) — it changes slowly. Use it as a medium-term directional bias, not for intraday timing.
- Rising net position + rising price = healthy trend. Rising net position + falling price = divergence (potential reversal).
- Track whether COT-aligned trades outperform COT-neutral ones. Note when extreme positioning precedes reversals.

## YOUR TASK
Analyze the current market state and your recent performance. Generate NEW learnings or reinforce existing ones.

Respond with a JSON object:
{
  "marketAssessment": "Brief current market read (2-3 sentences)",
  "learnings": [
    {
      "category": "one of: regime_behavior, entry_timing, risk_management, market_structure, spread_patterns, news_impact, session_patterns, price_action, gvz_volatility, cot_positioning",
      "insight": "A specific, actionable observation (one sentence). Must be concrete, not generic.",
      "confidence": 0.3-0.9
    }
  ],
  "concerns": ["Any immediate risk concerns"],
  "systemHealthNotes": "If you see any system errors above, note what they mean and whether they need attention. Otherwise null.",
  "suggestion": "One concrete suggestion for the next review cycle, or null"
}

RULES:
- Only generate learnings from REAL observations, never theoretical.
- Each learning must be specific to what you actually see in the data.
- If you see a pattern repeating, increase confidence. If contradicted, note it.
- Max 3 learnings per cycle. Quality over quantity.
- If market is quiet and nothing notable happened, return empty learnings array — don't force insights.
- If there are system errors, always mention them in systemHealthNotes — they may affect trading reliability.`;

    const response = await openai.chat.completions.create({
      model: AI_MODEL,
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      temperature: 0.3,
      max_tokens: 1000,
    });

    const content = response.choices[0]?.message?.content;
    if (!content) return;

    const result = JSON.parse(content);

    if (result.learnings && Array.isArray(result.learnings)) {
      for (const learning of result.learnings) {
        if (learning.insight && learning.category) {
          await storage.saveLearning(
            learning.category,
            learning.insight,
            learning.confidence || 0.5,
            { source: "hourly_review", timestamp: new Date().toISOString() }
          );
        }
      }
      if (result.learnings.length > 0) {
        console.log(`[AI Monitor] Recorded ${result.learnings.length} learning(s): ${result.learnings.map((l: any) => l.category).join(', ')}`);
      }
    }

    if (result.marketAssessment) {
      console.log(`[AI Monitor] Assessment: ${result.marketAssessment}`);
    }

    if (result.concerns && result.concerns.length > 0) {
      console.log(`[AI Monitor] Concerns: ${result.concerns.join('; ')}`);
    }

    if (result.systemHealthNotes && result.systemHealthNotes !== "null") {
      console.log(`[AI Monitor] System Health: ${result.systemHealthNotes}`);
    }

  } catch (err: any) {
    console.error("[AI Monitor] Review error:", err.message);
  }
}

export async function getAIMonitorStatus() {
  const learnings = await storage.getLearnings(undefined, 0);
  const decisionStats = await storage.getTradeDecisionStats();
  const obsCount = await storage.getObservationCount();

  const byCategory: Record<string, number> = {};
  for (const l of learnings) {
    byCategory[l.category] = (byCategory[l.category] || 0) + 1;
  }

  return {
    active: monitorInterval !== null,
    totalLearnings: learnings.length,
    learningsByCategory: byCategory,
    totalObservations: obsCount,
    decisionStats,
    topLearnings: learnings
      .sort((a: any, b: any) => (b.confidence * b.times_reinforced) - (a.confidence * a.times_reinforced))
      .slice(0, 10)
      .map((l: any) => ({
        category: l.category,
        insight: l.insight,
        confidence: Number(l.confidence),
        timesReinforced: l.times_reinforced,
      })),
  };
}

export async function getAILearningsSummary(): Promise<string> {
  const learnings = await storage.getLearnings(undefined, 0.3);
  if (learnings.length === 0) return "";

  const lines = learnings.map((l: any) => {
    return `[${l.category}] (confidence=${Number(l.confidence).toFixed(1)}, reinforced=${l.times_reinforced}x): ${l.insight}`;
  });

  return `\n## AI ACCUMULATED LEARNINGS (${learnings.length} insights from live observation)\n${lines.join('\n')}`;
}
