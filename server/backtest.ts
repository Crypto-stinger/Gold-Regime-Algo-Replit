import { randomUUID } from "crypto";
import type { BacktestConfig, BacktestResult, BacktestStats, Candle, EquityPoint, Trade } from "../shared/schema";

// ─── Price Generator ─────────────────────────────────────────────────────────

function generateH1Candles(fromDate: Date, toDate: Date): Candle[] {
  const candles: Candle[] = [];
  let price = 1980 + Math.random() * 80; // start ~$1980-2060
  const ms = 60 * 60 * 1000;
  let current = new Date(fromDate);

  // regime state
  let regimeTimer = 0;
  let regimeDuration = 200 + Math.floor(Math.random() * 300);
  let isUptrend = Math.random() > 0.5;
  let regimeType: "trend" | "range" | "neutral" = "trend";
  let nextRegimeChange = 100 + Math.floor(Math.random() * 200);

  while (current <= toDate) {
    // skip weekends
    const dow = current.getUTCDay();
    if (dow === 0 || dow === 6) {
      current = new Date(current.getTime() + ms);
      continue;
    }

    regimeTimer++;
    if (regimeTimer >= nextRegimeChange) {
      regimeTimer = 0;
      nextRegimeChange = 100 + Math.floor(Math.random() * 300);
      const roll = Math.random();
      if (roll < 0.4) { regimeType = "trend"; isUptrend = !isUptrend; }
      else if (roll < 0.8) { regimeType = "range"; }
      else { regimeType = "neutral"; }
    }

    const baseVol = 3.5 + Math.random() * 2;
    let drift = 0;

    if (regimeType === "trend") {
      drift = isUptrend ? 0.25 + Math.random() * 0.3 : -(0.25 + Math.random() * 0.3);
    } else if (regimeType === "range") {
      // mean revert to a center
      drift = (1980 - price) * 0.003;
    } else {
      drift = (Math.random() - 0.5) * 0.4;
    }

    const noise = (Math.random() - 0.5) * baseVol * 2;
    const change = drift + noise;
    const open = price;
    price = Math.max(1600, Math.min(2800, price + change));
    const close = price;

    const highExtra = Math.random() * baseVol * 1.5;
    const lowExtra = Math.random() * baseVol * 1.5;
    const high = Math.max(open, close) + highExtra;
    const low = Math.min(open, close) - lowExtra;

    candles.push({
      time: current.toISOString(),
      open: +open.toFixed(2),
      high: +high.toFixed(2),
      low: +low.toFixed(2),
      close: +close.toFixed(2),
      regime: regimeType,
    });

    current = new Date(current.getTime() + ms);
  }

  return candles;
}

// ─── ATR Calculation ─────────────────────────────────────────────────────────

function calcATR(candles: Candle[], period: number): number[] {
  const trs: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i === 0) {
      trs.push(candles[i].high - candles[i].low);
    } else {
      const hl = candles[i].high - candles[i].low;
      const hpc = Math.abs(candles[i].high - candles[i - 1].close);
      const lpc = Math.abs(candles[i].low - candles[i - 1].close);
      trs.push(Math.max(hl, hpc, lpc));
    }
  }

  const atrs: number[] = new Array(candles.length).fill(0);
  let sum = 0;
  for (let i = 0; i < Math.min(period, trs.length); i++) sum += trs[i];
  atrs[period - 1] = sum / period;
  for (let i = period; i < trs.length; i++) {
    atrs[i] = (atrs[i - 1] * (period - 1) + trs[i]) / period;
  }

  return atrs;
}

// ─── Build H4 Candles from H1 ─────────────────────────────────────────────────

function buildH4Candles(h1: Candle[]): Candle[] {
  const h4: Candle[] = [];
  for (let i = 0; i < h1.length; i += 4) {
    const slice = h1.slice(i, i + 4);
    if (slice.length === 0) continue;
    h4.push({
      time: slice[0].time,
      open: slice[0].open,
      high: Math.max(...slice.map((c) => c.high)),
      low: Math.min(...slice.map((c) => c.low)),
      close: slice[slice.length - 1].close,
    });
  }
  return h4;
}

// ─── Regime Detection on H4 ───────────────────────────────────────────────────

function detectRegimes(h4: Candle[], atrPeriod: number, regimeThreshold: number): Map<string, "trend" | "range"> {
  const atrs = calcATR(h4, atrPeriod);
  const regimeMap = new Map<string, "trend" | "range">();

  // Rolling average of ATR over 20 bars
  const avgPeriod = 20;
  for (let i = 0; i < h4.length; i++) {
    if (atrs[i] === 0) continue;
    const start = Math.max(0, i - avgPeriod + 1);
    const subset = atrs.slice(start, i + 1).filter((v) => v > 0);
    const avgAtr = subset.reduce((a, b) => a + b, 0) / subset.length;
    const regime: "trend" | "range" = atrs[i] > avgAtr * regimeThreshold ? "trend" : "range";
    regimeMap.set(h4[i].time, regime);
  }

  return regimeMap;
}

// ─── Get H4 time from H1 time ────────────────────────────────────────────────

function h4TimeForH1(h1Time: string): string {
  const d = new Date(h1Time);
  const h = d.getUTCHours();
  const h4h = Math.floor(h / 4) * 4;
  d.setUTCHours(h4h, 0, 0, 0);
  return d.toISOString();
}

// ─── Main Backtest Engine ────────────────────────────────────────────────────

export function runBacktest(config: BacktestConfig): BacktestResult {
  const fromDate = new Date(config.fromDate);
  const toDate = new Date(config.toDate);

  const h1Candles = generateH1Candles(fromDate, toDate);
  const h4Candles = buildH4Candles(h1Candles);
  const h4Atrs = calcATR(h4Candles, config.atrPeriod);
  const h1Atrs = calcATR(h1Candles, config.atrPeriod);

  // Regime map keyed by h4 start time
  const regimeMap = detectRegimes(h4Candles, config.atrPeriod, config.regimeThreshold);

  const trades: Trade[] = [];
  let balance = config.startingBalance;
  let openTrade: {
    id: string;
    entryTime: string;
    entryPrice: number;
    direction: "long" | "short";
    regime: "trend" | "range";
    stopLoss: number;
    takeProfit: number;
    riskAmount: number;
  } | null = null;

  // Cooldown to avoid over-trading
  let cooldown = 0;

  for (let i = config.atrPeriod + 20; i < h1Candles.length; i++) {
    const c = h1Candles[i];
    const atr = h1Atrs[i];
    if (atr === 0) continue;

    const h4Time = h4TimeForH1(c.time);
    const regime = regimeMap.get(h4Time) ?? "range";

    if (cooldown > 0) cooldown--;

    // Check open trade
    if (openTrade) {
      const { direction, stopLoss, takeProfit, riskAmount, entryPrice } = openTrade;
      const hit =
        direction === "long"
          ? c.low <= stopLoss || c.high >= takeProfit
          : c.high >= stopLoss || c.low <= takeProfit;

      if (hit) {
        // Determine which was hit first (rough approximation)
        const slHit = direction === "long" ? c.low <= stopLoss : c.high >= stopLoss;
        const tpHit = direction === "long" ? c.high >= takeProfit : c.low <= takeProfit;
        const result: "win" | "loss" = tpHit ? "win" : "loss";
        const exitPrice = tpHit ? takeProfit : stopLoss;
        const pnlPips = direction === "long" ? exitPrice - entryPrice : entryPrice - exitPrice;
        const pipValue = riskAmount / Math.abs(entryPrice - stopLoss);
        const pnl = +(pnlPips * pipValue).toFixed(2);

        balance = +(balance + pnl).toFixed(2);
        const entryDate = new Date(openTrade.entryTime);
        const exitDate = new Date(c.time);
        const holdingHours = Math.round((exitDate.getTime() - entryDate.getTime()) / (3600 * 1000));

        trades.push({
          id: openTrade.id,
          entryTime: openTrade.entryTime,
          exitTime: c.time,
          direction,
          regime: openTrade.regime,
          entryPrice: +entryPrice.toFixed(2),
          exitPrice: +exitPrice.toFixed(2),
          stopLoss: +stopLoss.toFixed(2),
          takeProfit: +takeProfit.toFixed(2),
          riskAmount: +riskAmount.toFixed(2),
          pnl,
          pnlPercent: +(pnl / (balance - pnl) * 100).toFixed(2),
          result,
          balance,
          holdingHours,
        });

        openTrade = null;
        cooldown = 4; // 4 hour cooldown
      }
    }

    // Look for new entry
    if (!openTrade && cooldown === 0 && balance > 0) {
      const prev = h1Candles[i - 1];
      const sl = config.atrMultiplier * atr;
      const risk = balance * (config.riskPercent / 100);

      // Trend regime: breakout entry
      if (regime === "trend") {
        // Bullish breakout: close above prev high
        if (c.close > prev.high && c.close > c.open) {
          const stopLoss = c.close - sl;
          const takeProfit = c.close + sl * config.rewardRatio;
          openTrade = {
            id: randomUUID(),
            entryTime: c.time,
            entryPrice: c.close,
            direction: "long",
            regime: "trend",
            stopLoss,
            takeProfit,
            riskAmount: risk,
          };
        }
        // Bearish breakout
        else if (c.close < prev.low && c.close < c.open) {
          const stopLoss = c.close + sl;
          const takeProfit = c.close - sl * config.rewardRatio;
          openTrade = {
            id: randomUUID(),
            entryTime: c.time,
            entryPrice: c.close,
            direction: "short",
            regime: "trend",
            stopLoss,
            takeProfit,
            riskAmount: risk,
          };
        }
      }

      // Range regime: mean-reversion
      else if (regime === "range") {
        const rangeLookback = 20;
        const slice = h1Candles.slice(Math.max(0, i - rangeLookback), i);
        const rangeHigh = Math.max(...slice.map((c) => c.high));
        const rangeLow = Math.min(...slice.map((c) => c.low));
        const mid = (rangeHigh + rangeLow) / 2;

        // Buy near bottom of range
        if (c.close < rangeLow + (rangeHigh - rangeLow) * 0.25 && c.close > c.open) {
          const stopLoss = rangeLow - sl * 0.5;
          const takeProfit = mid + (mid - rangeLow) * (config.rewardRatio / 4);
          openTrade = {
            id: randomUUID(),
            entryTime: c.time,
            entryPrice: c.close,
            direction: "long",
            regime: "range",
            stopLoss,
            takeProfit,
            riskAmount: risk,
          };
        }
        // Sell near top of range
        else if (c.close > rangeHigh - (rangeHigh - rangeLow) * 0.25 && c.close < c.open) {
          const stopLoss = rangeHigh + sl * 0.5;
          const takeProfit = mid - (rangeHigh - mid) * (config.rewardRatio / 4);
          openTrade = {
            id: randomUUID(),
            entryTime: c.time,
            entryPrice: c.close,
            direction: "short",
            regime: "range",
            stopLoss,
            takeProfit,
            riskAmount: risk,
          };
        }
      }
    }
  }

  // ─── Build Equity Curve ──────────────────────────────────────────────────

  const equityCurve: EquityPoint[] = [];
  let runningBalance = config.startingBalance;
  let peak = config.startingBalance;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  let tradeCount = 0;

  // Seed initial point
  equityCurve.push({ time: config.fromDate, balance: runningBalance, drawdown: 0, drawdownPct: 0, tradeCount: 0 });

  for (const trade of trades) {
    tradeCount++;
    runningBalance = trade.balance;
    if (runningBalance > peak) peak = runningBalance;
    const dd = peak - runningBalance;
    const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    equityCurve.push({
      time: trade.exitTime.split("T")[0],
      balance: +runningBalance.toFixed(2),
      drawdown: +dd.toFixed(2),
      drawdownPct: +ddPct.toFixed(2),
      tradeCount,
    });
  }

  // ─── Compute Stats ───────────────────────────────────────────────────────

  const wins = trades.filter((t) => t.result === "win");
  const losses = trades.filter((t) => t.result === "loss");
  const trendTrades = trades.filter((t) => t.regime === "trend");
  const rangeTrades = trades.filter((t) => t.regime === "range");
  const trendWins = trendTrades.filter((t) => t.result === "win").length;
  const rangeWins = rangeTrades.filter((t) => t.result === "win").length;

  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const profitFactor = grossLoss === 0 ? grossWin : +(grossWin / grossLoss).toFixed(2);

  const avgWin = wins.length > 0 ? grossWin / wins.length : 0;
  const avgLoss = losses.length > 0 ? grossLoss / losses.length : 0;
  const winRate = trades.length > 0 ? (wins.length / trades.length) * 100 : 0;
  const expectancy = winRate / 100 * avgWin - (1 - winRate / 100) * avgLoss;

  // Sharpe: simplified using trade returns
  const returns = trades.map((t) => t.pnlPercent);
  const avgReturn = returns.reduce((s, r) => s + r, 0) / (returns.length || 1);
  const variance = returns.reduce((s, r) => s + Math.pow(r - avgReturn, 2), 0) / (returns.length || 1);
  const sharpe = variance > 0 ? +(avgReturn / Math.sqrt(variance)).toFixed(2) : 0;

  // Consecutive wins/losses
  let maxConsecWins = 0, maxConsecLosses = 0, cw = 0, cl = 0;
  for (const t of trades) {
    if (t.result === "win") { cw++; cl = 0; maxConsecWins = Math.max(maxConsecWins, cw); }
    else { cl++; cw = 0; maxConsecLosses = Math.max(maxConsecLosses, cl); }
  }

  // Monthly returns
  const monthMap = new Map<string, { pnl: number; trades: number }>();
  for (const t of trades) {
    const month = t.exitTime.substring(0, 7);
    const existing = monthMap.get(month) ?? { pnl: 0, trades: 0 };
    monthMap.set(month, { pnl: existing.pnl + t.pnl, trades: existing.trades + 1 });
  }
  const monthlyReturns = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, data]) => ({
      month,
      return: +((data.pnl / config.startingBalance) * 100).toFixed(2),
      trades: data.trades,
    }));

  // Regime distribution (from h1 candles that have regime assigned)
  let trendCount = 0, rangeCount = 0, neutralCount = 0;
  for (const [, r] of regimeMap) {
    if (r === "trend") trendCount++;
    else rangeCount++;
  }

  const stats: BacktestStats = {
    totalTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: +winRate.toFixed(1),
    totalPnl: +trades.reduce((s, t) => s + t.pnl, 0).toFixed(2),
    totalPnlPercent: +(((balance - config.startingBalance) / config.startingBalance) * 100).toFixed(2),
    profitFactor,
    maxDrawdown: +maxDrawdown.toFixed(2),
    maxDrawdownPercent: +maxDrawdownPct.toFixed(2),
    sharpeRatio: sharpe,
    finalBalance: +balance.toFixed(2),
    avgWin: +avgWin.toFixed(2),
    avgLoss: +avgLoss.toFixed(2),
    bestTrade: wins.length > 0 ? +Math.max(...wins.map((t) => t.pnl)).toFixed(2) : 0,
    worstTrade: losses.length > 0 ? +Math.min(...losses.map((t) => t.pnl)).toFixed(2) : 0,
    avgHoldingHours: trades.length > 0 ? +(trades.reduce((s, t) => s + t.holdingHours, 0) / trades.length).toFixed(1) : 0,
    trendTrades: trendTrades.length,
    rangeTrades: rangeTrades.length,
    trendWinRate: trendTrades.length > 0 ? +(trendWins / trendTrades.length * 100).toFixed(1) : 0,
    rangeWinRate: rangeTrades.length > 0 ? +(rangeWins / rangeTrades.length * 100).toFixed(1) : 0,
    expectancy: +expectancy.toFixed(2),
    consecutiveWins: maxConsecWins,
    consecutiveLosses: maxConsecLosses,
  };

  return {
    id: randomUUID(),
    config,
    trades,
    stats,
    equityCurve,
    regimeDistribution: {
      trend: trendCount,
      range: rangeCount,
      neutral: neutralCount,
    },
    monthlyReturns,
    createdAt: new Date().toISOString(),
  };
}
