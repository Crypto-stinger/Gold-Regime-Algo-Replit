// One-off DEV analysis: backtests the Chairman's Heikin Ashi 5-minute
// trend-following approach on real minute data and compares it against the
// live V16 S/R engine over the SAME window. Runs via:
//   npx tsx server/scripts/run-ha-backtest.ts
// Not wired into server boot or deploy.
import { storage } from "../storage";
import { runHABacktest, type HAConfig } from "../ha-backtest";
import { runSRBacktest } from "../sr-backtest";

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

async function main() {
  const m1 = await storage.getCandles("1min");
  const m15 = await storage.getCandles("15min");
  const h1 = await storage.getCandles("1h");
  const daily = await storage.getCandles("1day");
  console.log(`Loaded ${m1.length} M1 candles (${m1[0]?.timestamp?.slice(0,10)} → ${m1[m1.length-1]?.timestamp?.slice(0,10)})`);

  const startDate = m1[0].timestamp.slice(0, 10);
  const endDate = m1[m1.length - 1].timestamp.slice(0, 10);

  const base: HAConfig = {
    confirmBars: 3,
    strongCandleFilter: false,
    stopAtrMult: 2.5,
    atrPeriod: 14,
    riskPerTradePct: 0.5,
    startingBalance: 100000,
    spreadPoints: 0.3,
    slippagePoints: 0.1,
    maxTradesPerDay: 10,
    maxDailyLossUSD: 2000,
    minAtr: 0,
    overnightBlackout: true,
    exitFlipBars: 1,
    barMinutes: 5,
  };

  const variants: { label: string; cfg: HAConfig }[] = [
    { label: "HA confirm=2", cfg: { ...base, confirmBars: 2 } },
    { label: "HA confirm=3", cfg: { ...base, confirmBars: 3 } },
    { label: "HA confirm=4", cfg: { ...base, confirmBars: 4 } },
    { label: "HA confirm=3 +strong-candle", cfg: { ...base, confirmBars: 3, strongCandleFilter: true } },
    { label: "HA confirm=4 +strong-candle", cfg: { ...base, confirmBars: 4, strongCandleFilter: true } },
    { label: "HA confirm=3 tight stop (1.5 ATR)", cfg: { ...base, confirmBars: 3, stopAtrMult: 1.5 } },
    { label: "HA confirm=3 no blackout", cfg: { ...base, confirmBars: 3, overnightBlackout: false } },
    { label: "HA confirm=3 +strong, minATR 1.5", cfg: { ...base, confirmBars: 3, strongCandleFilter: true, minAtr: 1.5 } },
    { label: "HA c=3 +strong, exit=2 flips", cfg: { ...base, confirmBars: 3, strongCandleFilter: true, exitFlipBars: 2 } },
    { label: "HA c=4 +strong, exit=2 flips", cfg: { ...base, confirmBars: 4, strongCandleFilter: true, exitFlipBars: 2 } },
    { label: "HA c=3 +strong, exit=3 flips", cfg: { ...base, confirmBars: 3, strongCandleFilter: true, exitFlipBars: 3 } },
    { label: "HA 15min c=3 +strong", cfg: { ...base, barMinutes: 15, confirmBars: 3, strongCandleFilter: true } },
    { label: "HA 15min c=3 +strong, exit=2", cfg: { ...base, barMinutes: 15, confirmBars: 3, strongCandleFilter: true, exitFlipBars: 2 } },
    { label: "HA 15min c=2 exit=2", cfg: { ...base, barMinutes: 15, confirmBars: 2, exitFlipBars: 2 } },
  ];

  console.log(`\n=== Heikin Ashi 5-min sweep  (${startDate} → ${endDate}, $100K start, 0.5% risk) ===`);
  console.log("variant".padEnd(38) + "trades  winRate    netP&L      PF   maxDD   avgHold  exits");
  for (const v of variants) {
    const r = runHABacktest(m1, v.cfg);
    const s = r.stats;
    console.log(
      v.label.padEnd(38) +
      String(s.totalTrades).padStart(6) +
      `${fmt(s.winRate, 1)}%`.padStart(9) +
      `$${fmt(s.netPnl)}`.padStart(11) +
      fmt(s.profitFactor, 2).padStart(8) +
      `${fmt(s.maxDrawdownPct, 1)}%`.padStart(8) +
      `${fmt(s.avgBarsHeld, 1)}b`.padStart(9) +
      "  " + JSON.stringify(s.exitBreakdown)
    );
  }

  // ── V16 S/R baseline over the SAME window ──
  const srConfig: any = {
    strategyMode: "sr_bounce",
    startDate, endDate,
    startingBalance: 100000,
    riskPerTradePct: 0.5,
    leverage: 100,
    maxDrawdownPct: 10,
    maxDailyLossPct: 5,
    maxDailyLossUSD: 2000,
    maxTradesPerDay: 10,
    maxConsecutiveLosses: 99, // measure the raw strategy, not the brake
    atrPeriod: 14,
    spreadPoints: 0.3,
    slippagePoints: 0.1,
    executionTimeframe: "15min",
    srTargetPoints: 5,
    srAdaptiveTarget: true,
    srOvernightBlackoutEnabled: true,
  };
  try {
    const sr = await runSRBacktest(srConfig, { m1, m15, h1, daily, events: [] } as any);
    const st: any = sr.stats;
    console.log(`\n=== V16 S/R baseline (same window) ===`);
    console.log(`trades=${st.totalTrades}  winRate=${fmt(st.winRate ?? 0, 1)}%  netP&L=$${fmt(st.totalPnl ?? st.netPnl ?? 0)}  maxDD=${fmt(st.maxDrawdown ?? st.maxDrawdownPct ?? 0, 1)}%  PF=${fmt(st.profitFactor ?? 0, 2)}`);
  } catch (err: any) {
    console.log(`\nV16 baseline failed: ${err.message}`);
  }

  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
