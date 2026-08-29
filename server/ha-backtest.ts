// ---------------------------------------------------------------------------
// Heikin Ashi 5-minute trend-following backtest engine
//
// Philosophy (per the Chairman): the Heikin Ashi 5-minute chart "cuts out the
// noise" — a run of solid same-colour HA candles marks an obvious move (like
// the 4000 bounce to 4100) that the S/R engine can miss. This engine tests
// that idea honestly on real minute data before anything touches the live bot.
//
// Rules implemented (kept deliberately simple and human-readable):
//  ENTRY  — after `confirmBars` consecutive same-colour HA candles; optional
//           "strong candle" filter (green with no lower wick / red with no
//           upper wick — the classic HA strength signal).
//  EXIT   — HA colour flip (trend over), OR a disaster stop at
//           stopAtrMult × ATR from entry (real-price stop, honoured
//           intrabar), OR end of data.
//  COSTS  — spread + slippage charged on entry, slippage on exit.
//  RISK   — position sized in OUNCES so stop distance × oz = balance × risk%.
//           Daily loss halt and max-trades-per-day rails apply.
// ---------------------------------------------------------------------------

import type { Candle } from "../shared/schema";

export type HAConfig = {
  confirmBars: number;        // consecutive same-colour HA candles required to enter
  strongCandleFilter: boolean;// require no adverse wick on the trigger candle
  stopAtrMult: number;        // disaster stop distance in ATRs (real prices)
  atrPeriod: number;
  riskPerTradePct: number;    // % of balance risked per trade
  startingBalance: number;
  spreadPoints: number;
  slippagePoints: number;
  maxTradesPerDay: number;
  maxDailyLossUSD: number;    // stop trading for the day once breached
  minAtr: number;             // skip entries when ATR below this (dead market)
  exitFlipBars: number;       // consecutive opposite-colour HA candles required to exit (1 = classic)
  barMinutes: 5 | 15;         // HA chart timeframe
  overnightBlackout: boolean; // no NEW entries 21:00–02:00 UTC (mirrors live rail)
};

export type HATrade = {
  entryTime: string;
  exitTime: string;
  side: "buy" | "sell";
  entry: number;
  exit: number;
  ounces: number;
  pnl: number;
  exitReason: "flip" | "stop" | "eod";
  barsHeld: number;
};

export type HAResult = {
  config: HAConfig;
  trades: HATrade[];
  stats: {
    totalTrades: number;
    wins: number;
    losses: number;
    winRate: number;          // %
    netPnl: number;
    grossProfit: number;
    grossLoss: number;
    profitFactor: number;
    maxDrawdownPct: number;
    avgWin: number;
    avgLoss: number;
    avgBarsHeld: number;
    endBalance: number;
    exitBreakdown: Record<string, number>;
  };
};

// ── Aggregate 1-minute candles into 5-minute candles (UTC slots) ──
export function aggregateTo5Min(m1: Candle[]): Candle[] {
  const out: Candle[] = [];
  let slotKey = "";
  let cur: Candle | null = null;
  for (const c of m1) {
    const t = new Date(c.timestamp);
    const slotMin = Math.floor(t.getUTCMinutes() / 5) * 5;
    const key = `${t.toISOString().slice(0, 13)}:${slotMin}`;
    if (key !== slotKey) {
      if (cur) out.push(cur);
      slotKey = key;
      const slotStart = new Date(t);
      slotStart.setUTCMinutes(slotMin, 0, 0);
      cur = { timestamp: slotStart.toISOString(), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume ?? 0 };
    } else if (cur) {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume = (cur.volume ?? 0) + (c.volume ?? 0);
    }
  }
  if (cur) out.push(cur);
  return out;
}

export type HACandle = Candle & { haOpen: number; haHigh: number; haLow: number; haClose: number; green: boolean };

// ── Heikin Ashi transform (standard formulas) ──
export function toHeikinAshi(candles: Candle[]): HACandle[] {
  const out: HACandle[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? (c.open + c.close) / 2 : (out[i - 1].haOpen + out[i - 1].haClose) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    out.push({ ...c, haOpen, haHigh, haLow, haClose, green: haClose >= haOpen });
  }
  return out;
}

function calcAtrSeries(candles: Candle[], period: number): number[] {
  const atr: number[] = new Array(candles.length).fill(0);
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    const tr = i === 0
      ? candles[i].high - candles[i].low
      : Math.max(
          candles[i].high - candles[i].low,
          Math.abs(candles[i].high - candles[i - 1].close),
          Math.abs(candles[i].low - candles[i - 1].close),
        );
    if (i < period) { sum += tr; atr[i] = sum / (i + 1); }
    else atr[i] = (atr[i - 1] * (period - 1) + tr) / period;
  }
  return atr;
}

const inBlackout = (h: number) => h >= 21 || h < 2;

export function aggregateTo(m1: Candle[], minutes: number): Candle[] {
  if (minutes === 5) return aggregateTo5Min(m1);
  // reuse the 5-min path then merge 3 slots for 15-min
  const five = aggregateTo5Min(m1);
  const out: Candle[] = [];
  let cur: Candle | null = null; let key = "";
  for (const c of five) {
    const t = new Date(c.timestamp);
    const slotMin = Math.floor(t.getUTCMinutes() / minutes) * minutes;
    const k = `${t.toISOString().slice(0, 13)}:${slotMin}`;
    if (k !== key) { if (cur) out.push(cur); key = k;
      const st = new Date(t); st.setUTCMinutes(slotMin, 0, 0);
      cur = { timestamp: st.toISOString(), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume ?? 0 };
    } else if (cur) { cur.high = Math.max(cur.high, c.high); cur.low = Math.min(cur.low, c.low); cur.close = c.close; cur.volume = (cur.volume ?? 0) + (c.volume ?? 0); }
  }
  if (cur) out.push(cur);
  return out;
}

export function runHABacktest(m1: Candle[], config: HAConfig): HAResult {
  const bars5 = aggregateTo(m1, config.barMinutes);
  const ha = toHeikinAshi(bars5);
  const atr = calcAtrSeries(bars5, config.atrPeriod);

  let balance = config.startingBalance;
  let peak = balance;
  let maxDrawdownPct = 0;
  const trades: HATrade[] = [];
  const dailyPnl: Record<string, number> = {};
  const dailyLoss: Record<string, number> = {}; // GROSS losses only (matches V16 rail)
  const dailyTrades: Record<string, number> = {};

  let open: { side: "buy" | "sell"; entry: number; stop: number; ounces: number; entryTime: string; entryIdx: number } | null = null;

  for (let i = config.confirmBars + 1; i < ha.length; i++) {
    const bar = ha[i];
    const day = bar.timestamp.slice(0, 10);
    const hour = new Date(bar.timestamp).getUTCHours();

    // ── manage the open position on this bar ──
    if (open) {
      let exit: number | null = null;
      let reason: HATrade["exitReason"] = "flip";
      // Disaster stop honoured intrabar against REAL prices.
      if (open.side === "buy" && bar.low <= open.stop) { exit = open.stop; reason = "stop"; }
      else if (open.side === "sell" && bar.high >= open.stop) { exit = open.stop; reason = "stop"; }
      else {
        // Exit only after `exitFlipBars` consecutive opposite-colour HA
        // candles (1 = classic flip exit; 2 = give the trend room).
        let oppRun = 0;
        for (let k = i; k >= 0 && (open.side === "buy" ? !ha[k].green : ha[k].green); k--) oppRun++;
        if (oppRun >= config.exitFlipBars) { exit = bar.close; reason = "flip"; }
      }
      if (exit !== null) {
        const slip = config.slippagePoints * 0.5; // half slippage on exit — same convention as the V16 engine
        const px = open.side === "buy" ? exit - slip : exit + slip;
        const pnl = (open.side === "buy" ? px - open.entry : open.entry - px) * open.ounces;
        balance += pnl;
        dailyPnl[day] = (dailyPnl[day] ?? 0) + pnl;
        if (pnl < 0) dailyLoss[day] = (dailyLoss[day] ?? 0) + Math.abs(pnl);
        trades.push({
          entryTime: open.entryTime, exitTime: bar.timestamp, side: open.side,
          entry: open.entry, exit: px, ounces: open.ounces, pnl, exitReason: reason,
          barsHeld: i - open.entryIdx,
        });
        peak = Math.max(peak, balance);
        maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - balance) / peak) * 100);
        open = null;
      }
      if (open) continue; // still holding — never stack entries
    }

    // ── entry evaluation on the closed bar ──
    if ((dailyLoss[day] ?? 0) >= config.maxDailyLossUSD) continue; // gross-loss rail, same policy as V16
    if ((dailyTrades[day] ?? 0) >= config.maxTradesPerDay) continue;
    if (config.overnightBlackout && inBlackout(hour)) continue;
    if (atr[i] < config.minAtr) continue;

    // confirmBars consecutive same-colour HA candles ending at bar i
    const colour = bar.green;
    let run = 0;
    for (let k = i; k >= 0 && ha[k].green === colour; k--) run++;
    if (run !== config.confirmBars) continue; // enter exactly once, on the Nth candle

    if (config.strongCandleFilter) {
      // classic HA strength: green with no lower wick / red with no upper wick
      const wickTol = 0.05; // points
      if (colour && bar.haLow < bar.haOpen - wickTol) continue;
      if (!colour && bar.haHigh > bar.haOpen + wickTol) continue;
    }

    const side: "buy" | "sell" = colour ? "buy" : "sell";
    const rawEntry = bar.close;
    const entry = side === "buy"
      ? rawEntry + config.spreadPoints + config.slippagePoints
      : rawEntry - config.spreadPoints - config.slippagePoints;
    const stopDist = atr[i] * config.stopAtrMult;
    if (stopDist <= 0) continue;
    const riskDollars = balance * (config.riskPerTradePct / 100);
    const ounces = riskDollars / stopDist;
    const stop = side === "buy" ? entry - stopDist : entry + stopDist;

    open = { side, entry, stop, ounces, entryTime: bar.timestamp, entryIdx: i };
    dailyTrades[day] = (dailyTrades[day] ?? 0) + 1;
  }

  // force-close at end of data
  if (open) {
    const last = ha[ha.length - 1];
    const px = open.side === "buy" ? last.close - config.slippagePoints * 0.5 : last.close + config.slippagePoints * 0.5;
    const pnl = (open.side === "buy" ? px - open.entry : open.entry - px) * open.ounces;
    balance += pnl;
    peak = Math.max(peak, balance);
    maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - balance) / peak) * 100);
    trades.push({
      entryTime: open.entryTime, exitTime: last.timestamp, side: open.side,
      entry: open.entry, exit: px, ounces: open.ounces, pnl, exitReason: "eod",
      barsHeld: ha.length - 1 - open.entryIdx,
    });
  }

  const wins = trades.filter(t => t.pnl > 0);
  const losses = trades.filter(t => t.pnl <= 0);
  const grossProfit = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const exitBreakdown: Record<string, number> = {};
  for (const t of trades) exitBreakdown[t.exitReason] = (exitBreakdown[t.exitReason] ?? 0) + 1;

  return {
    config,
    trades,
    stats: {
      totalTrades: trades.length,
      wins: wins.length,
      losses: losses.length,
      winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
      netPnl: balance - config.startingBalance,
      grossProfit,
      grossLoss,
      profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
      maxDrawdownPct,
      avgWin: wins.length ? grossProfit / wins.length : 0,
      avgLoss: losses.length ? grossLoss / losses.length : 0,
      avgBarsHeld: trades.length ? trades.reduce((s, t) => s + t.barsHeld, 0) / trades.length : 0,
      endBalance: balance,
      exitBreakdown,
    },
  };
}
