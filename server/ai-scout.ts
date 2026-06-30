import { openai as replit_openai } from "./replit_integrations/audio/client";
import { storage, pool } from "./storage";
import { LiveTrader } from "./live-trader";
import { calcATR } from "./regime-engine";

const openai = replit_openai;

let scoutInterval: NodeJS.Timeout | null = null;
let activeTrader: LiveTrader | null = null;
let lastCycleAt: Date | null = null;
let lastCycleLog: string[] = [];
let cycleInProgress = false;

export function registerScoutTrader(trader: LiveTrader | null) {
  activeTrader = trader;
}

export function getScoutStatus() {
  return {
    running: scoutInterval != null,
    lastCycleAt: lastCycleAt?.toISOString() ?? null,
    lastCycleLog: [...lastCycleLog].slice(-30),
    cycleInProgress,
  };
}

async function fetchFredLatest(seriesId: string): Promise<{ value: number; date: string; prev: number | null } | null> {
  const key = process.env.FRED_API_KEY;
  if (!key) return null;
  try {
    const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${seriesId}&api_key=${key}&file_type=json&sort_order=desc&limit=10`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const json: any = await res.json();
    const obs = (json.observations ?? []).filter((o: any) => o.value !== "." && o.value != null);
    if (obs.length === 0) return null;
    const latest = obs[0];
    const prev = obs.length > 1 ? Number(obs[1].value) : null;
    return { value: Number(latest.value), date: latest.date, prev };
  } catch {
    return null;
  }
}

function getAsianSessionLevels(h1Bars: { timestamp: string; high: number; low: number }[]): { high: number; low: number; bars: number } | null {
  if (!h1Bars.length) return null;
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sessionStart = todayUtc.getTime();
  const sessionEnd = todayUtc.getTime() + 7 * 60 * 60 * 1000;
  const sessionBars = h1Bars.filter(b => {
    const t = new Date(b.timestamp).getTime();
    return t >= sessionStart && t < sessionEnd;
  });
  if (sessionBars.length === 0) {
    const yesterdayStart = sessionStart - 24 * 60 * 60 * 1000;
    const yesterdayEnd = sessionEnd - 24 * 60 * 60 * 1000;
    const yBars = h1Bars.filter(b => {
      const t = new Date(b.timestamp).getTime();
      return t >= yesterdayStart && t < yesterdayEnd;
    });
    if (yBars.length === 0) return null;
    return {
      high: Math.max(...yBars.map(b => b.high)),
      low: Math.min(...yBars.map(b => b.low)),
      bars: yBars.length,
    };
  }
  return {
    high: Math.max(...sessionBars.map(b => b.high)),
    low: Math.min(...sessionBars.map(b => b.low)),
    bars: sessionBars.length,
  };
}

async function getTimeOfDayEdge(): Promise<{ hour: number; trades: number; winRate: number; avgPnl: number }[]> {
  try {
    const { rows } = await pool.query(`
      SELECT
        EXTRACT(HOUR FROM (open_time AT TIME ZONE 'UTC'))::int AS hour,
        COUNT(*)::int AS trades,
        COUNT(*) FILTER (WHERE pnl::float > 0)::int AS wins,
        COALESCE(AVG(pnl::float), 0) AS avg_pnl
      FROM live_trades
      WHERE pnl IS NOT NULL AND open_time > NOW() - INTERVAL '60 days'
      GROUP BY hour
      ORDER BY hour
    `);
    return rows.map((r: any) => ({
      hour: Number(r.hour),
      trades: Number(r.trades),
      winRate: r.trades > 0 ? (Number(r.wins) / Number(r.trades)) * 100 : 0,
      avgPnl: Number(r.avg_pnl),
    }));
  } catch {
    return [];
  }
}

function computeVolScalingFactor(currentATR: number, avgATR: number): number {
  if (avgATR <= 0) return 1;
  const ratio = currentATR / avgATR;
  if (ratio < 0.7) return 1.15;
  if (ratio < 1.0) return 1.0;
  if (ratio < 1.4) return 0.85;
  return 0.6;
}

async function getRecentOverrideOutcomes(limit: number = 20): Promise<any[]> {
  const list = await storage.listAiOverrides(limit * 2);
  return list.filter(o => o.outcome != null).slice(0, limit).map(o => ({
    side: o.proposal?.side,
    confidence: o.confidence,
    pnl: o.pnl,
    outcome: o.outcome,
    rationaleSnippet: (o.reasoning || "").slice(0, 120),
  }));
}

export async function gatherScoutContext() {
  if (!activeTrader) return null;
  const analysis = activeTrader.getAnalysis?.();
  if (!analysis) return null;

  const h1Bars: any[] = (activeTrader as any).h1Bars ?? [];
  const h4Bars: any[] = (activeTrader as any).h4Bars ?? [];
  const atrH1Series = calcATR(h1Bars as any, analysis.params?.atrPeriod ?? 14);
  const recentATRs = atrH1Series.slice(-50);
  const avgATR = recentATRs.length > 0 ? recentATRs.reduce((a, b) => a + b, 0) / recentATRs.length : analysis.indicators.atrH1;
  const volFactor = computeVolScalingFactor(analysis.indicators.atrH1, avgATR);

  const asian = getAsianSessionLevels(h1Bars);
  const [dxy, us10y, edgeMap, recentOutcomes, lockedParams] = await Promise.all([
    fetchFredLatest("DTWEXBGS"),
    fetchFredLatest("DGS10"),
    getTimeOfDayEdge(),
    getRecentOverrideOutcomes(20),
    storage.getLockedParams(),
  ]);

  const analystFeeds: Record<string, any> = {};
  try {
    const ideas = await pool.query(
      `SELECT DISTINCT ON (source) source, title, content, fetched_at
       FROM analyst_ideas WHERE source IN ('goldviewfx','projectsyndicate')
       ORDER BY source, fetched_at DESC`
    );
    for (const r of ideas.rows) {
      analystFeeds[r.source] = {
        title: r.title,
        summary: String(r.content || "").slice(0, 700),
        fetchedAt: r.fetched_at,
      };
    }
  } catch {}

  const currentHour = new Date().getUTCHours();
  const hourEdge = edgeMap.find(e => e.hour === currentHour);

  return {
    timestamp: new Date().toISOString(),
    currentPrice: analysis.currentPrice,
    regime: analysis.regime,
    range: analysis.range,
    indicators: {
      atrH1: analysis.indicators.atrH1,
      atrH4: analysis.indicators.atrH4,
      avgATR,
      bbWidthH4: analysis.indicators.bbWidthH4,
      atrExpanding: analysis.indicators.atrExpanding,
      bbCompressed: analysis.indicators.bbCompressed,
    },
    volScalingFactor: volFactor,
    asianSession: asian,
    dxy: dxy ? { value: dxy.value, date: dxy.date, dailyChange: dxy.prev != null ? ((dxy.value - dxy.prev) / dxy.prev) * 100 : null } : null,
    us10y: us10y ? { value: us10y.value, date: us10y.date, dailyChange: us10y.prev != null ? us10y.value - us10y.prev : null } : null,
    timeOfDayEdge: {
      currentHourUtc: currentHour,
      currentHourStats: hourEdge ?? null,
      topHours: edgeMap.filter(e => e.trades >= 5 && e.winRate >= 55).slice(0, 5),
    },
    analystFeeds,
    performance: analysis.performance,
    openPositions: analysis.openPositions.length,
    recentOverrideOutcomes: recentOutcomes,
    lockedParams: {
      riskPerTradePct: lockedParams?.riskPerTradePct ?? 2,
      atrStopMultiplier: lockedParams?.atrStopMultiplier ?? 2,
      rewardRatio: lockedParams?.rewardRatio ?? 3,
      maxDrawdownPct: lockedParams?.maxDrawdownPct ?? 25,
      maxTradesPerDay: lockedParams?.maxTradesPerDay ?? 5,
      sessionMode: lockedParams?.sessionMode ?? "London",
    },
  };
}

interface ScoutProposal {
  side: "buy" | "sell";
  entry: number;
  stopLoss: number;
  takeProfit: number;
  sizePct: number;
  confidence: number;
  reasoning: string;
  setupName: string;
}

async function callScoutLLM(context: any): Promise<ScoutProposal | null> {
  const prompt = `You are an elite XAUUSD discretionary trader operating an AI override system. Your job: find HIGH-CONVICTION trade opportunities the locked rule-based strategy might miss.

CURRENT MARKET SNAPSHOT:
${JSON.stringify(context, null, 2)}

YOUR TASK:
Decide if there is a HIGH-CONVICTION opportunity right now (confidence >= 0.7). If not, return null.

HARD RULES:
- sizePct must be <= ${context.lockedParams.riskPerTradePct} (locked risk per trade)
- R:R (|tp-entry| / |entry-sl|) must be >= 1.5
- SL distance must be >= ${(context.indicators.atrH1 * 0.8).toFixed(2)} (ATR floor)
- entry must be near current price ${context.currentPrice} (within 0.5% — this is for market entry, not limit)
- For BUY: stopLoss < entry < takeProfit. For SELL: takeProfit < entry < stopLoss.

CONTEXT WEIGHTING RUBRIC (MOST → LEAST IMPORTANT — do not invert this):
1. **PRIMARY (DIRECTIONAL BIAS): \`analystFeeds\` — 4-source consensus.** The four feeds are: GoldViewFX (Mr Gold), ProjectSyndicate (Institutional/SMC), VasilyTrader, and UnitedSignals. Apply a CONSENSUS RULE: classify each feed as bullish / bearish / neutral based on its most recent idea. **Trade only if at least 3 of the 4 agree on direction.** If the count is 2-2 or worse, set decision="no_trade" with reasoning "no analyst consensus". When 3+ agree, the trade direction MUST match that consensus. Note in reasoning which feeds aligned and which dissented.
2. **EXECUTION: live price action + Asian session high/low** — for sweep/reversal setups around London open and for actual entry/SL placement. Price must respect the consensus direction (e.g. don't short into clear bullish momentum even if 3/4 feeds were bearish — wait for a pullback).
3. **CONFIRMATION: DXY & US10Y daily change** — DXY down = gold tailwind. Rising 10Y yields = headwind. Use these only to add or reduce conviction, never to set direction.
4. **GVZ percentile** — soft regime confirmation only (high P% = trend-friendly, low P% = range-friendly). Do NOT use for directional bias. COT data has been removed from context entirely as it was mis-calibrated to the post-2024 regime.
5. **LEARNING: \`recentOverrideOutcomes\`** — if recent trades on this side at similar levels lost, downweight the setup or skip.
6. **SIZING: volScalingFactor ${context.volScalingFactor}** — already factor this multiplier into your sizePct.
7. **TIMING: \`timeOfDayEdge\`** — prefer hours that historically produced wins when possible.

OUTPUT FORMAT — return ONLY valid JSON, no markdown:
{
  "decision": "trade" | "no_trade",
  "side": "buy" | "sell",
  "entry": <number>,
  "stopLoss": <number>,
  "takeProfit": <number>,
  "sizePct": <number, <= ${context.lockedParams.riskPerTradePct}>,
  "confidence": <0..1>,
  "setupName": "<short label e.g. 'Asian sweep + DXY bearish'>",
  "reasoning": "<2-3 sentences explaining the setup, why now, what could invalidate it>"
}

If decision is "no_trade", reasoning is still required (why nothing actionable).`;

  try {
    const res = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || "gpt-5",
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      max_completion_tokens: 3000,
    });
    const content = res.choices[0]?.message?.content || "{}";
    const parsed = JSON.parse(content);
    if (parsed.decision !== "trade") return null;
    return {
      side: parsed.side,
      entry: Number(parsed.entry),
      stopLoss: Number(parsed.stopLoss),
      takeProfit: Number(parsed.takeProfit),
      sizePct: Number(parsed.sizePct),
      confidence: Number(parsed.confidence),
      reasoning: String(parsed.reasoning || ""),
      setupName: String(parsed.setupName || "AI Scout setup"),
    };
  } catch (err: any) {
    console.error("[AI-Scout] LLM call failed:", err.message);
    return null;
  }
}

interface GuardrailResult {
  ok: boolean;
  reason?: string;
}

function evaluateGuardrails(p: ScoutProposal, ctx: any): GuardrailResult {
  if (!["buy", "sell"].includes(p.side)) return { ok: false, reason: `Invalid side: ${p.side}` };
  if (!Number.isFinite(p.entry) || !Number.isFinite(p.stopLoss) || !Number.isFinite(p.takeProfit)) {
    return { ok: false, reason: "Non-finite price levels" };
  }
  const slDist = Math.abs(p.entry - p.stopLoss);
  const tpDist = Math.abs(p.takeProfit - p.entry);
  if (slDist <= 0) return { ok: false, reason: "Stop loss equals entry" };
  const rr = tpDist / slDist;
  if (rr < 1.5) return { ok: false, reason: `R:R ${rr.toFixed(2)} below 1.5 floor` };
  const atrFloor = ctx.indicators.atrH1 * 0.8;
  if (slDist < atrFloor) return { ok: false, reason: `SL distance ${slDist.toFixed(2)} below ATR floor ${atrFloor.toFixed(2)}` };
  if (p.side === "buy" && (p.stopLoss >= p.entry || p.takeProfit <= p.entry)) {
    return { ok: false, reason: "BUY direction wrong (sl/tp on wrong side)" };
  }
  if (p.side === "sell" && (p.stopLoss <= p.entry || p.takeProfit >= p.entry)) {
    return { ok: false, reason: "SELL direction wrong (sl/tp on wrong side)" };
  }
  if (p.sizePct > ctx.lockedParams.riskPerTradePct) {
    return { ok: false, reason: `sizePct ${p.sizePct} exceeds locked riskPerTradePct ${ctx.lockedParams.riskPerTradePct}` };
  }
  if (p.sizePct <= 0) return { ok: false, reason: `sizePct must be positive` };
  const priceDeviation = Math.abs(p.entry - ctx.currentPrice) / ctx.currentPrice;
  if (priceDeviation > 0.005) {
    return { ok: false, reason: `Entry ${p.entry} too far from current ${ctx.currentPrice} (${(priceDeviation * 100).toFixed(2)}%)` };
  }
  if (ctx.openPositions > 0) return { ok: false, reason: "Position already open" };
  if (ctx.performance.tradesToday >= ctx.lockedParams.maxTradesPerDay) {
    return { ok: false, reason: `Daily trade cap (${ctx.lockedParams.maxTradesPerDay}) reached` };
  }
  if (ctx.performance.drawdown >= ctx.lockedParams.maxDrawdownPct) {
    return { ok: false, reason: `Drawdown ${ctx.performance.drawdown.toFixed(1)}% at/above cap ${ctx.lockedParams.maxDrawdownPct}%` };
  }
  return { ok: true };
}

export async function runScoutCycle(): Promise<{ status: string; detail: string }> {
  if (cycleInProgress) return { status: "skipped", detail: "Cycle already in progress" };
  cycleInProgress = true;
  lastCycleAt = new Date();
  lastCycleLog = [];
  const log = (m: string) => { lastCycleLog.push(`[${new Date().toLocaleTimeString()}] ${m}`); console.log(`AI Scout: ${m}`); };

  try {
    const settings = await storage.getScoutSettings();
    if (settings.mode === "strict") {
      log("Mode is STRICT — scout is paused");
      return { status: "paused", detail: "Strict mode" };
    }
    if (settings.killSwitch) {
      log("Kill switch ON — no proposals");
      return { status: "killed", detail: "Kill switch active" };
    }
    if (!activeTrader || !activeTrader.isRunning) {
      log("Live trader not running — skip");
      return { status: "skipped", detail: "Trader offline" };
    }

    log("Gathering market context...");
    const ctx = await gatherScoutContext();
    if (!ctx) {
      log("Couldn't pull together enough market context this cycle — skipping.");
      return { status: "error", detail: "No context" };
    }

    log(`Asking the AI for a read on the market — gold is at $${ctx.currentPrice.toFixed(2)}, regime is "${ctx.regime}", ATR ${ctx.indicators.atrH1.toFixed(2)}, DXY ${ctx.dxy?.value ?? "unavailable"}.`);
    const proposal = await callScoutLLM(ctx);

    if (!proposal) {
      log("AI sees no clean trade setup right now — standing down.");
      await storage.saveAiOverride({
        mode: settings.mode, proposal: { decision: "no_trade" }, context: ctx,
        reasoning: "LLM declined — no high-conviction opportunity", confidence: 0,
        executed: false, rejectionReason: undefined, positionId: null,
      });
      return { status: "no_trade", detail: "LLM declined" };
    }

    log(`AI proposes a ${proposal.side.toUpperCase()} at $${proposal.entry.toFixed(2)} (stop $${proposal.stopLoss.toFixed(2)}, target $${proposal.takeProfit.toFixed(2)}) — confidence ${(proposal.confidence * 100).toFixed(0)}%, setup "${proposal.setupName}".`);

    if (proposal.confidence < settings.minConfidence) {
      const reason = `Confidence ${proposal.confidence.toFixed(2)} below threshold ${settings.minConfidence}`;
      log(`Rejecting the proposal — ${reason}.`);
      await storage.saveAiOverride({
        mode: settings.mode, proposal, context: ctx, reasoning: proposal.reasoning,
        confidence: proposal.confidence, executed: false, rejectionReason: reason, positionId: null,
      });
      return { status: "rejected", detail: reason };
    }

    const guard = evaluateGuardrails(proposal, ctx);
    if (!guard.ok) {
      log(`Risk guardrail blocked the trade — ${guard.reason}.`);
      await storage.saveAiOverride({
        mode: settings.mode, proposal, context: ctx, reasoning: proposal.reasoning,
        confidence: proposal.confidence, executed: false, rejectionReason: guard.reason, positionId: null,
      });
      return { status: "rejected", detail: guard.reason || "guardrail" };
    }

    if (settings.mode === "shadow") {
      log("Shadow mode — logging proposal without executing");
      await storage.saveAiOverride({
        mode: "shadow", proposal, context: ctx, reasoning: proposal.reasoning,
        confidence: proposal.confidence, executed: false, rejectionReason: "shadow_mode", positionId: null,
      });
      return { status: "shadow_logged", detail: `Would have ${proposal.side} @ $${proposal.entry.toFixed(2)}` };
    }

    log("Adaptive mode — executing override trade");
    const result = await activeTrader.manualTrade({
      side: proposal.side,
      stopLossPrice: proposal.stopLoss,
      takeProfitPrice: proposal.takeProfit,
      riskPercent: proposal.sizePct,
    });

    if (!result.success) {
      log(`Tried to place the trade but it failed — ${result.details}.`);
      await storage.saveAiOverride({
        mode: "adaptive", proposal, context: ctx, reasoning: proposal.reasoning,
        confidence: proposal.confidence, executed: false, rejectionReason: result.details, positionId: null,
      });
      return { status: "exec_failed", detail: result.details };
    }

    const positions = (activeTrader as any).api?.currentPositions ?? [];
    const positionId = positions.length > 0 ? positions[0].positionId : null;
    log(`Trade placed${positionId ? ` (cTrader position ${positionId})` : " (cTrader didn't return a position id)"}.`);
    await storage.saveAiOverride({
      mode: "adaptive", proposal, context: ctx, reasoning: proposal.reasoning,
      confidence: proposal.confidence, executed: true, rejectionReason: undefined, positionId,
    });
    return { status: "executed", detail: `${proposal.side.toUpperCase()} @ ~$${proposal.entry.toFixed(2)}` };
  } catch (err: any) {
    console.error("[AI-Scout] Cycle error:", err);
    lastCycleLog.push(`ERROR: ${err.message}`);
    return { status: "error", detail: err.message };
  } finally {
    cycleInProgress = false;
  }
}

export async function startScout() {
  if (scoutInterval) return;
  const settings = await storage.getScoutSettings();
  const intervalMs = Math.max(2, settings.intervalMinutes) * 60 * 1000;
  console.log(`AI Scout: starting up — will check the market every ${settings.intervalMinutes} minute(s) in "${settings.mode}" mode.`);
  scoutInterval = setInterval(() => { runScoutCycle().catch(e => console.error("[AI-Scout] cycle error:", e)); }, intervalMs);
  setTimeout(() => { runScoutCycle().catch(() => {}); }, 30 * 1000);
}

export function stopScout() {
  if (scoutInterval) { clearInterval(scoutInterval); scoutInterval = null; }
}

export async function notifyOverrideClosed(positionId: number, pnl: number) {
  const outcome = pnl >= 0 ? "win" : "loss";
  try {
    await storage.updateAiOverrideOutcome(positionId, outcome, pnl);
  } catch (err: any) {
    console.error("[AI-Scout] Failed to update outcome:", err.message);
  }
}
