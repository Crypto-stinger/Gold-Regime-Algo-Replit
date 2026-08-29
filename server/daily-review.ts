import { openai as replit_openai } from "./replit_integrations/audio/client";
import { storage } from "./storage";
import { getDailyAnalysis } from "./ai-advisor";
import { computePerformanceScore } from "./performance-score";
import { PROFESSIONAL_METHODOLOGY } from "./knowledge";
import { getLearnedKnowledgeForPrompt } from "./strategy-learner";
import { isLearningPaused, LEARNING_PAUSED_REASON } from "./learning-mode";
import type { DailyReview, DailyReviewAdjustment } from "./storage";

const openai = replit_openai;
const AI_MODEL = process.env.OPENAI_MODEL || "gpt-5";

// Daily review runs once per UTC weekday after the trading day has effectively
// closed (NY close 20:00 UTC + rollover 21-22 UTC = no-trade window). 21:30 UTC
// captures the full day's activity without waiting for the dead overnight hours.
const REVIEW_HOUR_UTC = 21;
const REVIEW_MINUTE_UTC = 30;

/**
 * Parameters the daily review is ALLOWED to nudge. HARD LIMITS (leverage,
 * maxDrawdownPct, startingBalance) are deliberately excluded and can never be
 * proposed here. Each entry caps how far a single day's nudge may move the value
 * so adjustments stay small, incremental and reversible.
 */
const TUNABLE: Record<string, { min: number; max: number; maxStep: number; label: string }> = {
  entryWindowBars: { min: 0, max: 12, maxStep: 3, label: "Entry window (hours after session open)" },
  maxTradesPerDay: { min: 1, max: 10, maxStep: 2, label: "Max trades per day" },
  maxConsecutiveLosses: { min: 1, max: 20, maxStep: 2, label: "Consecutive-loss cut-off" },
  riskPerTradePct: { min: 0.1, max: 10, maxStep: 0.25, label: "Risk per trade (%)" },
  rewardRatio: { min: 1, max: 20, maxStep: 0.5, label: "Reward:risk ratio" },
  atrStopMultiplier: { min: 0.5, max: 5, maxStep: 0.5, label: "ATR stop multiplier" },
  midpointBandPct: { min: 0.01, max: 0.5, maxStep: 0.03, label: "Midpoint band (%)" },
  retestBuffer: { min: 0.5, max: 50, maxStep: 6, label: "Retest buffer" },
  wickRatio: { min: 0.3, max: 5, maxStep: 0.1, label: "Wick ratio" },
  minRangeATR: { min: 0, max: 10, maxStep: 0.5, label: "Min range ATR (narrow-range filter)" },
  maxTrendATRRatio: { min: 1, max: 20, maxStep: 1, label: "Max trend ATR ratio (extreme-vol filter)" },
  compressionThreshold: { min: 0.001, max: 0.1, maxStep: 0.01, label: "Compression threshold" },
  expansionThreshold: { min: 1.0, max: 3, maxStep: 0.15, label: "Expansion threshold" },
  newsBeforeMin: { min: 0, max: 240, maxStep: 15, label: "News blackout before (min)" },
  newsAfterMin: { min: 0, max: 240, maxStep: 15, label: "News blackout after (min)" },
  newsGuardMonFriExtraMin: { min: 0, max: 120, maxStep: 15, label: "Mon/Fri extra news blackout (min)" },
  postLossCooldownBars: { min: 0, max: 20, maxStep: 2, label: "Post-loss cooldown bars" },
};

function utcDateStr(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

function startOfUtcDayMs(d = new Date()): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0);
}

type DayData = {
  decisions: any[];
  blockReasonCounts: Record<string, number>;
  entryCount: number;
  closedTrades: any[];
  wins: any[];
  losses: any[];
  dayPnl: number;
  brokerDeals: any[];
};

/** Gather everything that happened during the given UTC day. */
async function gatherDayData(dayStartMs: number): Promise<DayData> {
  const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000;
  const inDay = (ts: any) => {
    if (!ts) return false;
    const t = new Date(ts).getTime();
    return t >= dayStartMs && t < dayEndMs;
  };

  const allDecisions = await storage.getRecentTradeDecisions(800);
  const decisions = allDecisions.filter((d: any) => inDay(d.timestamp));

  const blockReasonCounts: Record<string, number> = {};
  let entryCount = 0;
  for (const d of decisions) {
    const decision = String(d.decision || "").toLowerCase();
    if (decision.includes("enter") || decision.includes("entry") || decision.includes("trade")) {
      entryCount++;
    }
    const reason = d.block_reason || (decision.includes("skip") || decision.includes("no_trade") ? "unspecified" : null);
    if (reason) blockReasonCounts[reason] = (blockReasonCounts[reason] || 0) + 1;
  }

  const allTrades = await storage.listLiveTrades(300);
  const closedTrades = allTrades.filter((t: any) =>
    t.status === "closed" &&
    inDay(t.closed_at) &&
    !String(t.source || "").startsWith("manual_research_")
  );
  const wins = closedTrades.filter((t: any) => Number(t.pnl) > 0);
  const losses = closedTrades.filter((t: any) => Number(t.pnl) <= 0);
  const dayPnl = closedTrades.reduce((s: number, t: any) => s + (Number(t.pnl) || 0), 0);

  // Broker deal history — exact fills, commissions, execution timestamps from cTrader
  let brokerDeals: any[] = [];
  try {
    const { getActiveCTraderAPI } = await import("./routes");
    const api = getActiveCTraderAPI();
    if (api?.isConnected) {
      const deals = await api.getDealHistory(dayStartMs, 200);
      brokerDeals = deals.filter((d: any) => inDay(d.executionTimestamp));
    }
  } catch { /* broker unavailable — review continues with DB data only */ }

  return { decisions, blockReasonCounts, entryCount, closedTrades, wins, losses, dayPnl, brokerDeals };
}

function trimTrade(t: any) {
  return {
    side: t.side,
    entry: Number(t.entry_price),
    exit: t.exit_price != null ? Number(t.exit_price) : null,
    pnl: t.pnl != null ? Number(t.pnl) : null,
    regime: t.regime,
    stopLoss: t.stop_loss != null ? Number(t.stop_loss) : null,
    takeProfit: t.take_profit != null ? Number(t.take_profit) : null,
    notes: t.notes || null,
  };
}

function clampToStep(key: string, from: number, to: number): number | null {
  const spec = TUNABLE[key];
  if (!spec) return null;
  let v = to;
  // Enforce single-day step cap.
  if (v > from + spec.maxStep) v = from + spec.maxStep;
  if (v < from - spec.maxStep) v = from - spec.maxStep;
  // Enforce absolute bounds.
  v = Math.max(spec.min, Math.min(spec.max, v));
  // Round integers for count-style params.
  const intKeys = ["entryWindowBars", "maxTradesPerDay", "maxConsecutiveLosses", "newsBeforeMin", "newsAfterMin", "postLossCooldownBars", "retestBuffer"];
  if (intKeys.includes(key)) v = Math.round(v);
  else v = Math.round(v * 1000) / 1000;
  if (v === from) return null; // No-op after clamping.
  return v;
}

/**
 * Run the daily self-review for the current UTC day, persist the narrative, and —
 * if the AI recommends one — create a PENDING locked-params proposal (source
 * `daily_review`) for the user to approve. Nothing is applied automatically.
 * Idempotent: a review already stored for the day is left untouched.
 */
export async function generateDailyReview(opts: { onDemand?: boolean; reviewDate?: string } = {}): Promise<{ id: number | null; review: DailyReview | null }> {
  // Default to "now"; a scheduled catch-up may target a specific prior day.
  const dayDate = opts.reviewDate ? new Date(`${opts.reviewDate}T12:00:00.000Z`) : new Date();
  const reviewDate = opts.reviewDate ?? utcDateStr(dayDate);

  if (!opts.onDemand) {
    const existing = await storage.getDailyReviewByDate(reviewDate);
    if (existing) return { id: existing.id ?? null, review: existing };
  }

  const data = await gatherDayData(startOfUtcDayMs(dayDate));

  const lockedParams = (await storage.getLockedParams()) || {};
  const currentTunables: Record<string, any> = {};
  for (const k of Object.keys(TUNABLE)) {
    if (lockedParams[k] !== undefined) currentTunables[k] = lockedParams[k];
  }

  let marketContext = "";
  try {
    const analysis = await getDailyAnalysis();
    marketContext = `Regime: ${analysis.marketOverview?.regime ?? "?"}, trend: ${analysis.marketOverview?.trend ?? "?"}, price: $${analysis.marketOverview?.currentPrice ?? "?"}. ${analysis.summary ?? ""}`;
  } catch {
    marketContext = "(market context unavailable)";
  }

  let priorLearnings: any[] = [];
  try {
    priorLearnings = (await storage.getLearnings("daily_review", 0)).slice(0, 8);
  } catch { /* non-fatal */ }

  let learnedEdge = "";
  try {
    learnedEdge = await getLearnedKnowledgeForPrompt();
  } catch { /* non-fatal */ }

  let perf: any = null;
  try {
    perf = await computePerformanceScore();
  } catch { /* non-fatal */ }
  const reportCard = perf
    ? `Score: ${perf.score}/100 (grade ${perf.grade} — ${perf.label}). ${perf.streakType === "win" ? `Winning-day streak: ${perf.streak}.` : perf.streakType === "loss" ? `Losing-day streak: ${perf.streak}.` : ""} Trend vs before today: ${perf.trend > 0 ? "+" : ""}${perf.trend}. Breakdown: ${perf.components.map((c: any) => `${c.label} ${c.points}/${c.max}`).join(", ")}.`
    : "(score unavailable)";

  const tunableSpec = Object.entries(TUNABLE).map(([k, s]) =>
    `- ${k} (${s.label}): current=${currentTunables[k] ?? "?"}, allowed range ${s.min}..${s.max}, max single-day change ±${s.maxStep}`
  ).join("\n");

  const prompt = `You are the sole accountable operator of an XAUUSD (gold) live trading system. The trading day (UTC ${reviewDate}) has closed. I review what I did and explain it honestly. I take full responsibility for every trade, every no-trade decision, every win, and every loss. I MUST NOT trade blindly — every observation must be grounded in the data below. I reason like the professional whose methodology is below — I diagnose my own entries/exits in terms of market structure, liquidity, zones and confluence, not vague hunches.

Think SWING-FIRST and smart-money: I judge each entry/exit against the higher-timeframe (Daily/H4) structure and the liquidity it was hunting, treating the swing read as the base case and any intraday/day trade as a situational exception. When a loss or skip happened, I ask whether I fought the HTF swing bias or chased a low-timeframe move that lacked a swing/liquidity reason. My lessons preferentially reinforce durable swing, liquidity and smart-money technique. (This shapes my reasoning and lessons only; it does NOT mean proposing changes to my live engine's trade frequency or locked strategy beyond the single small tunable nudge allowed below.)

HARD LIMITS (never propose changes to these): leverage = 100, max drawdown = 10%, starting balance >= $100,000.

${PROFESSIONAL_METHODOLOGY}${learnedEdge}

=== TODAY'S ACTIVITY ===
Trade decisions logged: ${data.decisions.length} (entries/attempts: ${data.entryCount})
Why I did NOT enter (block reason -> count): ${JSON.stringify(data.blockReasonCounts)}
Closed trades today: ${data.closedTrades.length} | wins: ${data.wins.length} | losses: ${data.losses.length} | day P&L: $${data.dayPnl.toFixed(2)}
Winning trades: ${JSON.stringify(data.wins.map(trimTrade))}
Losing trades: ${JSON.stringify(data.losses.map(trimTrade))}

Structural-level warnings from today's attempts (SR awareness): ${(() => {
  const srWarnings = data.decisions
    .filter((d: any) => d?.signal_details?.srWarning)
    .map((d: any) => `- ${d.decision || "?"} @ $${d.price ?? "?"}: ${String(d.signal_details.srWarning)}`);
  return srWarnings.length > 0 ? srWarnings.join("\n") : "(none)";
})()}

=== BROKER JOURNAL (exact fills from cTrader) ===
${data.brokerDeals.length > 0 ? data.brokerDeals.map((d: any) => `- deal ${d.dealId}: ${d.tradeSide} @ $${d.executionPrice?.toFixed(2) ?? '?'}, vol=${d.volume}, commission=$${d.commission?.toFixed(2) ?? '?'}, status=${d.dealStatus}${d.closePositionDetail ? `, closeProfit=$${d.closePositionDetail.profit?.toFixed(2) ?? '?'}, swap=$${d.closePositionDetail.swap?.toFixed(2) ?? '?'}` : ''}`).join('\n') : '(no broker deals returned; server may have been offline)'}

Market context: ${marketContext}

=== THIS MORNING'S PRE-MARKET BRIEFING (read-only multi-market edge scan) ===
${await (async () => {
  try {
    const rows = await storage.listMorningBriefings({ date: reviewDate, limit: 1 });
    const b = rows[0]?.briefing;
    if (!b) return "(no morning briefing was generated today)";
    const ranks = Array.isArray(b.rankings) ? b.rankings.map((r: any) => `- #${r.rank} ${r.market} [${r.stance}] edge ${r.edgeScore}/100: ${r.reasoning}`).join("\n") : "";
    return `${b.headline ?? ""}\n${b.summary ?? ""}\n${ranks}\nDid today's price action confirm or refute this morning's ranked view? Note lessons about the scan's reliability.`;
  } catch { return "(unavailable)"; }
})()}

=== ECONOMIC CALENDAR / NEWS RISK (be news-aware; extra caution Mondays & Fridays) ===
${await (async () => {
  try {
    const { buildNewsRiskSummary } = await import("./news-guard");
    const { getCachedData } = await import("./data-fetcher");
    return buildNewsRiskSummary(getCachedData().events).text;
  } catch { return "(calendar unavailable — news guard fails safe)"; }
})()}
Weigh imminent high-impact events (and Monday-gap / Friday-squaring days) in your analysis, lessons, and any tunable proposal. Losses taken into news are entry-timing lessons, not stop-placement lessons.

=== MY EXECUTIVE DIRECTIVES (halt/block/risk-reduce orders I issued to my own live trader) ===
${await (async () => {
  try {
    const { listDirectives } = await import("./ai-directives");
    const now = Date.now();
    const statusOf = (d: any) => d.revokedAt ? "revoked" : (new Date(d.expiresAt).getTime() <= now ? "expired" : "active");
    const recent = (await listDirectives(20)).filter((d: any) => {
      const t = new Date(d.createdAt).getTime();
      return t >= startOfUtcDayMs(dayDate) || statusOf(d) === "active";
    });
    if (recent.length === 0) return "(none active or issued today)";
    return recent.map((d: any) => `- #${d.id} ${d.type}${d.riskMultiplier ? ` x${d.riskMultiplier}` : ""} [${statusOf(d)}] (${d.source}) — ${d.rationale}${d.revokeReason ? ` (revoked: ${d.revokeReason})` : ""}`).join("\n");
  } catch { return "(unavailable)"; }
})()}
Review these honestly: were they justified by evidence? Did they prevent losses or block good trades? Note lessons about my own use of this authority.

=== CURRENT TUNABLE PARAMETERS (you may propose AT MOST ONE small change) ===
${tunableSpec}

=== WHAT WORKED / DIDN'T (prior daily learnings) ===
${priorLearnings.map((l: any) => `- ${l.insight}`).join("\n") || "(none yet)"}

=== YOUR REPORT CARD (this is YOUR score to grow over time) ===
${reportCard}
This score rewards real, durable performance: steady profit, decent win rate, low drawdown and consistency (no single lucky day carrying everything). Your long-term goal is to grow this score. A higher score is the reward for trading well — but NEVER chase the score by taking bigger risks; it falls when drawdown rises or one day dominates.

=== YOUR TASK ===
1. Explain why I did or did not trade today (reference the actual block reasons / counts).
2. For each loss, explain the most likely reason it lost (entry quality, regime, stop placement, news, volatility). Pay special attention to any SR warnings — if a trade fought a daily structural level, note this as a likely cause.
3. For each win, explain why it worked so the behaviour can be reinforced.
4. COMPARE my closed trades against the broker journal (exact fills, times, commissions). Flag any discrepancies: missing fills, wrong prices, unrecorded commissions, trades the broker knows about but my DB doesn't (orphan fills), or the reverse (phantom DB trades). If broker data is missing ("no broker deals returned"), note this and rely on DB data only, but warn that the review is incomplete without the broker's ground truth.
5. Briefly reflect on your report card: did today's trading help or hurt your score, and why? What would raise it over the coming days WITHOUT taking on more risk?
6. Decide whether ONE small parameter nudge is justified by today's evidence. Only propose a change if the data clearly supports it. If today was uneventful or evidence is weak, propose NO change (this is the correct default). Any change must be small, within the allowed range and step, and reversible.

Respond ONLY as JSON:
{
  "noTradeReason": "<short explanation of why it didn't trade, or why it did — reference block reasons; null if not applicable>",
  "lossAnalysis": [{"trade": "<side @ entry>", "reason": "<why it lost>", "lesson": "<what to learn>"}],
  "profitAnalysis": [{"trade": "<side @ entry>", "reason": "<why it won>", "reinforce": "<what to keep doing>"}],
  "summary": "<3-4 sentence plain-English verdict on the day>",
  "adjustment": {"key": "<one tunable key or empty>", "to": <number>, "rationale": "<evidence-backed reason tied to today>", "expectedEffect": "<what this should improve>"} ,
  "noChangeReason": "<if no adjustment, why holding steady is correct>"
}
If proposing no change, set "adjustment" to null and fill "noChangeReason".`;

  const response = await openai.chat.completions.create({
    model: AI_MODEL,
    messages: [{ role: "user", content: prompt }],
    max_completion_tokens: 4000,
    response_format: { type: "json_object" },
  });

  const raw = response.choices[0]?.message?.content ?? "{}";
  let parsed: any = {};
  try { parsed = JSON.parse(raw); } catch { parsed = {}; }

  // Validate and (if valid) materialise the proposed nudge.
  let proposedAdjustment: DailyReviewAdjustment | null = null;
  let proposalId: string | null = null;
  let status = "no_change";

  const adj = parsed.adjustment;
  const learningPaused = isLearningPaused();
  if (learningPaused && adj && adj.key) {
    // The review narrative below is still saved; we only suppress the actuator
    // (creating a pending parameter-change proposal) so the AI cannot self-tune
    // off currently-unreliable P&L data.
    console.log(`[DailyReview] ${reviewDate} — parameter nudge SUPPRESSED (${LEARNING_PAUSED_REASON}): ${adj.key} -> ${adj.to}`);
  }
  if (!learningPaused && adj && adj.key && TUNABLE[adj.key] && typeof adj.to === "number") {
    const from = Number(currentTunables[adj.key]);
    if (Number.isFinite(from)) {
      const clamped = clampToStep(adj.key, from, Number(adj.to));
      if (clamped != null) {
        proposedAdjustment = {
          key: adj.key,
          from,
          to: clamped,
          rationale: String(adj.rationale || "Daily review nudge"),
          expectedEffect: String(adj.expectedEffect || ""),
        };
        proposalId = `daily-review-${reviewDate}-${Math.random().toString(36).slice(2, 8)}`;
        const zeroStats = { returnPct: 0, maxDrawdownPct: 0, winRate: 0, totalTrades: 0, profitFactor: 0 };
        const proposedParams = { ...lockedParams, [adj.key]: clamped };
        await storage.saveLockedParamsProposal({
          id: proposalId,
          createdAt: new Date().toISOString(),
          source: "daily_review",
          currentParams: lockedParams,
          proposedParams,
          changedKeys: [adj.key],
          currentStats: zeroStats,
          proposedStats: zeroStats,
          rationale: `[Daily review ${reviewDate}] ${proposedAdjustment.rationale} Expected: ${proposedAdjustment.expectedEffect}`,
          status: "pending",
        });
        status = "proposed";
      }
    }
  }

  const review: DailyReview = {
    reviewDate,
    summary: String(parsed.summary || ""),
    noTradeReason: parsed.noTradeReason ?? parsed.noChangeReason ?? null,
    lossAnalysis: Array.isArray(parsed.lossAnalysis) ? parsed.lossAnalysis : [],
    profitAnalysis: Array.isArray(parsed.profitAnalysis) ? parsed.profitAnalysis : [],
    dayStats: {
      decisions: data.decisions.length,
      entries: data.entryCount,
      blockReasons: data.blockReasonCounts,
      closedTrades: data.closedTrades.length,
      wins: data.wins.length,
      losses: data.losses.length,
      dayPnl: Math.round(data.dayPnl * 100) / 100,
      brokerDeals: data.brokerDeals.map((d: any) => ({
        dealId: d.dealId,
        tradeSide: d.tradeSide,
        executionPrice: d.executionPrice,
        volume: d.volume,
        commission: d.commission,
        dealStatus: d.dealStatus,
        executionTimestamp: d.executionTimestamp,
        closeProfit: d.closePositionDetail?.profit ?? null,
        closeSwap: d.closePositionDetail?.swap ?? null,
      })),
      score: perf ? { value: perf.score, grade: perf.grade, label: perf.label, trend: perf.trend, streak: perf.streak, streakType: perf.streakType } : null,
    },
    proposedAdjustment,
    proposalId,
    report: { ...parsed, noChangeReason: parsed.noChangeReason ?? null },
    status,
  };

  const id = await storage.saveDailyReview(review);

  // Feed a learning back so future reviews build on today's reasoning.
  try {
    const learning = `[DAILY REVIEW ${reviewDate}] ${review.summary} ` +
      (proposedAdjustment
        ? `Proposed nudge (pending approval): ${proposedAdjustment.key} ${proposedAdjustment.from} -> ${proposedAdjustment.to} — ${proposedAdjustment.rationale}`
        : `No change proposed. ${parsed.noChangeReason || "Held steady."}`);
    await storage.saveLearning("daily_review", learning, 0.5, {
      reviewDate, dayStats: review.dayStats, proposalId,
    });
  } catch { /* non-fatal */ }

  if (id == null && !opts.onDemand) {
    const existing = await storage.getDailyReviewByDate(reviewDate);
    return { id: existing?.id ?? null, review: existing ?? review };
  }

  console.log(`[DailyReview] ${reviewDate} — ${review.status}${proposedAdjustment ? ` (${proposedAdjustment.key} ${proposedAdjustment.from}->${proposedAdjustment.to})` : ""}, P&L $${review.dayStats.dayPnl}`);
  return { id, review };
}

// ─── Restart-safe scheduler (mirrors situation-report.ts reconcileToday) ───────
let schedulerInterval: ReturnType<typeof setInterval> | null = null;
const generatingDates = new Set<string>();

function nowMsOfDay(now: Date): number {
  return ((now.getUTCHours() * 60 + now.getUTCMinutes()) * 60 + now.getUTCSeconds()) * 1000;
}

async function reconcileDay(dateStr: string): Promise<void> {
  if (generatingDates.has(dateStr)) return;
  if (await storage.getDailyReviewByDate(dateStr)) return; // Already done.

  generatingDates.add(dateStr);
  try {
    await generateDailyReview({ reviewDate: dateStr });
  } catch (err: any) {
    console.error(`[DailyReview] Generate ${dateStr} failed (will retry next tick):`, err.message);
  } finally {
    generatingDates.delete(dateStr);
  }
}

async function reconcileToday(): Promise<void> {
  const now = new Date();
  const slotMs = (REVIEW_HOUR_UTC * 60 + REVIEW_MINUTE_UTC) * 60 * 1000;
  const todayClosed = nowMsOfDay(now) >= slotMs;

  // Bounded catch-up: the production server restarts every 1-2h and can sleep,
  // so an outage spanning a full 21:30 UTC window could otherwise miss a day
  // permanently. On every tick we (re)attempt today (once its window has passed)
  // AND the most recent prior weekday — whose window is always already closed.
  // Limiting to one prior day keeps the catch-up cheap and avoids back-filling
  // stale history on a fresh deploy.
  const today = utcDateStr(now);
  const prevWeekday = previousWeekdayStr(now);

  // Today: only once the trading day has closed and it's a weekday.
  const todayIsWeekday = now.getUTCDay() !== 0 && now.getUTCDay() !== 6;
  if (todayIsWeekday && todayClosed) {
    await reconcileDay(today);
  }

  // Previous weekday (its 21:30 window is guaranteed past). Skip if it's today
  // (can't happen) or already generated.
  if (prevWeekday !== today) {
    await reconcileDay(prevWeekday);
  }
}

// Most recent weekday strictly before `now` (skips Sat/Sun).
function previousWeekdayStr(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  do {
    d.setUTCDate(d.getUTCDate() - 1);
  } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return utcDateStr(d);
}

export function startDailyReviewScheduler(): void {
  if (schedulerInterval) clearInterval(schedulerInterval);
  reconcileToday().catch(err => console.error("[DailyReview] startup reconcile error:", err.message));
  schedulerInterval = setInterval(() => {
    reconcileToday().catch(err => console.error("[DailyReview] reconcile error:", err.message));
  }, 60 * 1000);
  console.log(`[DailyReview] Scheduler started — runs ${REVIEW_HOUR_UTC}:${String(REVIEW_MINUTE_UTC).padStart(2, "0")} UTC on weekdays. Startup catch-up enabled.`);
}

export function stopDailyReviewScheduler(): void {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}
