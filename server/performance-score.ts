import { storage } from "./storage";
import { getLockedParams } from "./locked-params";
import { HARD_LIMITS } from "./hard-limits";

/**
 * Simple self-scoring "report card" for the bot. It turns the bot's REAL closed
 * live trades into a single 0-100 score, a grade, a winning-day streak and an
 * encouraging reward message. The daily self-review reads this score so the bot
 * has a clear, motivating target to grow over time — without changing any of the
 * trading rules or HARD LIMITS. Deliberately kept simple and derived from data
 * the bot already records.
 */

export type ScoreComponent = {
  label: string;
  points: number;
  max: number;
  detail: string;
};

export type PerformanceScore = {
  score: number;
  grade: string;
  stars: number;
  label: string;
  streak: number;
  streakType: "win" | "loss" | "none";
  trend: number;
  message: string;
  warmingUp: boolean;
  stats: {
    closedTrades: number;
    winRate: number;
    netPnl: number;
    returnPct: number;
    maxDrawdownPct: number;
    greenDays: number;
    tradingDays: number;
  };
  components: ScoreComponent[];
};

const MIN_TRADES_TO_GRADE = 3;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function utcDay(ts: any): string {
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function tsMillis(ts: any): number {
  const t = new Date(ts).getTime();
  return isNaN(t) ? 0 : t;
}

type RawScore = {
  score: number;
  pProfit: number;
  pWin: number;
  pRisk: number;
  pConsistency: number;
  netPnl: number;
  returnPct: number;
  winRate: number;
  maxDD: number;
  greenDays: number;
  tradingDays: number;
  dayPnl: Record<string, number>;
  count: number;
};

/** Pure scoring over a set of closed trades (ascending by close time). */
function computeFromTrades(closedAsc: any[], startingBalance: number): RawScore {
  let balance = startingBalance;
  let peak = startingBalance;
  let maxDD = 0;
  let wins = 0;
  const dayPnl: Record<string, number> = {};

  for (const t of closedAsc) {
    const pnl = Number(t.pnl) || 0;
    balance += pnl;
    if (balance > peak) peak = balance;
    const dd = peak > 0 ? ((peak - balance) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
    if (pnl > 0) wins++;
    const day = utcDay(t.closed_at || t.opened_at);
    dayPnl[day] = (dayPnl[day] || 0) + pnl;
  }

  const count = closedAsc.length;
  const netPnl = balance - startingBalance;
  const returnPct = startingBalance > 0 ? (netPnl / startingBalance) * 100 : 0;
  const winRate = count > 0 ? (wins / count) * 100 : 0;

  const days = Object.keys(dayPnl);
  const tradingDays = days.length;
  const greenDays = days.filter((d) => dayPnl[d] > 0).length;

  const totalProfit = days.reduce((a, d) => a + (dayPnl[d] > 0 ? dayPnl[d] : 0), 0);
  const maxDayProfit = days.reduce((m, d) => Math.max(m, dayPnl[d] > 0 ? dayPnl[d] : 0), 0);
  const dominance = totalProfit > 0 ? maxDayProfit / totalProfit : 0;

  // Profitability: -10% return -> 0 pts, 0% -> 20, +10% -> 40 (capped).
  const pProfit = clamp(((returnPct + 10) / 20) * 40, 0, 40);
  // Win quality: 0% -> 0, 60%+ -> full 25 (4:1 RR means even ~25% WR is profitable).
  const pWin = clamp((winRate / 60) * 25, 0, 25);
  // Risk control: lower drawdown vs the hard cap = more points.
  const ddCap = HARD_LIMITS.maxDrawdownPct;
  const pRisk = clamp((1 - maxDD / ddCap) * 20, 0, 20);
  // Consistency: share of green days, halved if one day dominates total profit.
  let pConsistency = (tradingDays > 0 ? greenDays / tradingDays : 0) * 15;
  if (dominance > 0.6) pConsistency *= 0.5;
  pConsistency = clamp(pConsistency, 0, 15);

  const score = Math.round(clamp(pProfit + pWin + pRisk + pConsistency, 0, 100));

  return {
    score, pProfit, pWin, pRisk, pConsistency,
    netPnl, returnPct, winRate, maxDD, greenDays, tradingDays, dayPnl, count,
  };
}

function gradeFor(score: number): { grade: string; stars: number; label: string } {
  if (score >= 85) return { grade: "A", stars: 5, label: "Excellent" };
  if (score >= 70) return { grade: "B", stars: 4, label: "Strong" };
  if (score >= 55) return { grade: "C", stars: 3, label: "Steady" };
  if (score >= 40) return { grade: "D", stars: 2, label: "Finding its feet" };
  return { grade: "F", stars: 1, label: "Needs work" };
}

/** Consecutive most-recent trading days that were all green (or all red). */
function computeStreak(dayPnl: Record<string, number>): { streak: number; type: "win" | "loss" | "none" } {
  const days = Object.keys(dayPnl).sort().reverse();
  if (days.length === 0) return { streak: 0, type: "none" };
  const first = dayPnl[days[0]];
  if (first === 0) return { streak: 0, type: "none" };
  const wantWin = first > 0;
  let streak = 0;
  for (const d of days) {
    const v = dayPnl[d];
    if (wantWin ? v > 0 : v < 0) streak++;
    else break;
  }
  return { streak, type: wantWin ? "win" : "loss" };
}

function buildMessage(score: number, streak: number, streakType: string, trend: number, warmingUp: boolean): string {
  if (warmingUp) return "Still warming up — needs a few more closed trades before it can grade itself fairly.";
  if (streakType === "win" && streak >= 5) return `On a roll — ${streak} winning days in a row! Keep doing what's working.`;
  if (streakType === "win" && streak >= 2) return `Building momentum — ${streak} green days back to back.`;
  if (streakType === "loss" && streak >= 3) return `Rough patch — ${streak} losing days. Reviewing what's going wrong before pressing on.`;
  if (trend > 0) return `Improving — score is up ${trend} since before today. Trending the right way.`;
  if (trend < 0) return `Slipped ${Math.abs(trend)} points — worth a close look at today's losses.`;
  if (score >= 70) return "Solid and steady. Holding the line.";
  return "Holding steady — gathering more evidence before any big moves.";
}

export async function computePerformanceScore(): Promise<PerformanceScore> {
  const params = (await getLockedParams()) || {};
  const startingBalance = Number(params.startingBalance) || HARD_LIMITS.startingBalance;

  const all = await storage.listLiveTrades(1000000);
  // Only grade trades that have a REAL recorded outcome (a non-null pnl). Trades closed
  // by the broker-reconcile sweep as stale orphans have pnl = NULL and must NOT count —
  // otherwise they dilute win-rate, inflate the trade count, and add fake flat days.
  const closed = all
    .filter((t: any) => t.status === "closed" && t.pnl != null && !String(t.source || "").startsWith("manual_research_"))
    .sort((a: any, b: any) => tsMillis(a.closed_at || a.opened_at) - tsMillis(b.closed_at || b.opened_at));

  const warmingUp = closed.length < MIN_TRADES_TO_GRADE;
  const cur = computeFromTrades(closed, startingBalance);

  // Trend = score now vs score using only trades closed before today (UTC).
  const today = utcDay(new Date());
  const beforeToday = closed.filter((t: any) => utcDay(t.closed_at || t.opened_at) < today);
  let trend = 0;
  if (beforeToday.length >= MIN_TRADES_TO_GRADE) {
    const prev = computeFromTrades(beforeToday, startingBalance);
    trend = cur.score - prev.score;
  }

  const { streak, type: streakType } = computeStreak(cur.dayPnl);
  const { grade, stars, label } = gradeFor(cur.score);
  const message = buildMessage(cur.score, streak, streakType, trend, warmingUp);

  const components: ScoreComponent[] = [
    { label: "Profitability", points: Math.round(cur.pProfit), max: 40, detail: `${cur.returnPct >= 0 ? "+" : ""}${cur.returnPct.toFixed(1)}% return` },
    { label: "Win quality", points: Math.round(cur.pWin), max: 25, detail: `${cur.winRate.toFixed(0)}% win rate` },
    { label: "Risk control", points: Math.round(cur.pRisk), max: 20, detail: `${cur.maxDD.toFixed(1)}% max drawdown (cap ${HARD_LIMITS.maxDrawdownPct}%)` },
    { label: "Consistency", points: Math.round(cur.pConsistency), max: 15, detail: `${cur.greenDays}/${cur.tradingDays} green days` },
  ];

  return {
    score: cur.score,
    grade, stars, label,
    streak, streakType,
    trend,
    message,
    warmingUp,
    stats: {
      closedTrades: cur.count,
      winRate: Math.round(cur.winRate * 10) / 10,
      netPnl: Math.round(cur.netPnl * 100) / 100,
      returnPct: Math.round(cur.returnPct * 100) / 100,
      maxDrawdownPct: Math.round(cur.maxDD * 100) / 100,
      greenDays: cur.greenDays,
      tradingDays: cur.tradingDays,
    },
    components,
  };
}
