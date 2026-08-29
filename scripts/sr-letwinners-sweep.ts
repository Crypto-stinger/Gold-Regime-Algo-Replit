// Task: "Let winners run" sweep. Compares TP1 distance (3/5/10 pts), TP1
// close %, break-even trigger (immediate vs after +X points) and an ATR
// trailing stop for the runner — on the SAME Feb–Jul 2026 window used to
// validate V16. Reads candles straight from price_data (no storage.ts import
// side effects).
import pg from "pg";
import { backtestConfigSchema, type Candle } from "../shared/schema";
import { runSRBacktest } from "../server/sr-backtest";

async function loadCandles(client: pg.Client, timeframe: string): Promise<Candle[]> {
  const r = await client.query(
    `SELECT timestamp, open, high, low, close FROM price_data WHERE timeframe=$1 ORDER BY timestamp ASC`,
    [timeframe],
  );
  return r.rows.map((row: any) => ({
    timestamp: new Date(row.timestamp).toISOString(),
    open: Number(row.open), high: Number(row.high), low: Number(row.low), close: Number(row.close),
  }));
}

async function main() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const [daily, m15, h1] = await Promise.all([
    loadCandles(client, "1day"),
    loadCandles(client, "15min"),
    loadCandles(client, "1h"),
  ]);
  await client.end();
  console.log(`Loaded: ${daily.length} daily, ${m15.length} m15, ${h1.length} h1`);

  // V16 live params (mirrors V16_SR_BOUNCE in locked-params.ts)
  const baseConfig = backtestConfigSchema.parse({
    strategyMode: "sr_bounce",
    startingBalance: 100000,
    riskPerTradePct: 0.5,
    reducedRiskPerTradePct: 0.5,
    leverage: 100,
    maxDrawdownPct: 10,
    maxDailyLossUSD: 2000,
    maxTradesPerDay: 10,
    maxConsecutiveLosses: 10,
    postLossCooldownBars: 4,
    executionTimeframe: "15min",
    startDate: process.env.SR_START || "2026-02-01",
    endDate: process.env.SR_END || "2026-07-29",
    spreadPoints: 0.3,
    slippagePoints: 0.1,
    srTargetPoints: 10,
    srLevelLookbackDays: 90,
    srLevelTolerancePoints: 4,
    srMinTouches: 2,
    srZonePoints: 3,
    srStopBufferPoints: 3,
    srBreakoutBufferPoints: 2,
    srDailyProfitTargetUSD: 500,
    srLevelCooldownBars: 16,
    srAdaptiveTarget: true,
    srTp1Points: 10,
    srTp1ClosePct: 33,
  });

  const data = { daily, m15, h1, m1: [], h4: [], events: [] } as any;

  type V = { name: string; o: Record<string, any> };
  const variants: V[] = [
    // ── Reference points ─────────────────────────────────────────
    { name: "LIVE-NOW tp1=3/33% BE-immediate", o: { srTp1Points: 3, srTp1ClosePct: 33 } },
    { name: "V16-vetted tp1=10/33% BE-immediate", o: {} },
    // ── TP1 distance × close % (BE immediate, no trail) ─────────
    { name: "tp1=5/33% BE-imm", o: { srTp1Points: 5 } },
    { name: "tp1=10/50% BE-imm", o: { srTp1ClosePct: 50 } },
    { name: "tp1=5/50% BE-imm", o: { srTp1Points: 5, srTp1ClosePct: 50 } },
    { name: "no TP1 at all", o: { srTp1Points: 0 } },
    // ── Break-even delayed after TP1 ─────────────────────────────
    { name: "tp1=10/33% BE@+15", o: { srBeAfterTp1Points: 15 } },
    { name: "tp1=10/33% BE@+20", o: { srBeAfterTp1Points: 20 } },
    { name: "tp1=5/33% BE@+10", o: { srTp1Points: 5, srBeAfterTp1Points: 10 } },
    { name: "tp1=5/33% BE@+15", o: { srTp1Points: 5, srBeAfterTp1Points: 15 } },
    { name: "tp1=3/33% BE@+10", o: { srTp1Points: 3, srBeAfterTp1Points: 10 } },
    // ── ATR trail on the runner (target still active) ────────────
    { name: "tp1=10/33% BE-imm trail=1.5", o: { srRunnerTrailAtrMult: 1.5 } },
    { name: "tp1=10/33% BE@+15 trail=1.5", o: { srBeAfterTp1Points: 15, srRunnerTrailAtrMult: 1.5 } },
    { name: "tp1=5/33% BE@+15 trail=1.5", o: { srTp1Points: 5, srBeAfterTp1Points: 15, srRunnerTrailAtrMult: 1.5 } },
    // ── Trail-only runner: no fixed target after TP1 ─────────────
    { name: "tp1=10/33% BE-imm trail=1.5 noTgt", o: { srRunnerTrailAtrMult: 1.5, srRunnerIgnoreTarget: true } },
    { name: "tp1=10/33% BE-imm trail=2.5 noTgt", o: { srRunnerTrailAtrMult: 2.5, srRunnerIgnoreTarget: true } },
    { name: "tp1=10/33% BE@+15 trail=2.5 noTgt", o: { srBeAfterTp1Points: 15, srRunnerTrailAtrMult: 2.5, srRunnerIgnoreTarget: true } },
    { name: "tp1=10/50% BE@+15 trail=2.5 noTgt", o: { srTp1ClosePct: 50, srBeAfterTp1Points: 15, srRunnerTrailAtrMult: 2.5, srRunnerIgnoreTarget: true } },
    { name: "tp1=5/33% BE@+15 trail=2.5 noTgt", o: { srTp1Points: 5, srBeAfterTp1Points: 15, srRunnerTrailAtrMult: 2.5, srRunnerIgnoreTarget: true } },
    { name: "tp1=10/33% BE@+20 trail=3.5 noTgt", o: { srBeAfterTp1Points: 20, srRunnerTrailAtrMult: 3.5, srRunnerIgnoreTarget: true } },
  ];

  const rows: any[] = [];
  for (const v of variants) {
    const cfg = { ...baseConfig, ...v.o };
    const result = await runSRBacktest(cfg, data);
    const s = result.stats;
    const wins = result.trades.filter(t => t.pnl > 0);
    const losses = result.trades.filter(t => t.pnl <= 0);
    const avgWin = wins.length ? wins.reduce((a, t) => a + t.pnl, 0) / wins.length : 0;
    const avgLoss = losses.length ? losses.reduce((a, t) => a + t.pnl, 0) / losses.length : 0;
    const row = {
      name: v.name, trades: s.totalTrades, wr: s.winRate, net: s.netPnl,
      pf: s.profitFactor, dd: s.maxDrawdownPct, avgR: s.avgR,
      avgWin: +avgWin.toFixed(0), avgLoss: +avgLoss.toFixed(0),
      payoff: avgLoss !== 0 ? +(avgWin / Math.abs(avgLoss)).toFixed(2) : 0,
    };
    rows.push(row);
    console.log(
      `${row.name.padEnd(38)} trades=${String(row.trades).padStart(3)} WR=${String(row.wr).padStart(5)}% ` +
      `net=$${String(row.net).padStart(9)} PF=${String(row.pf).padStart(5)} DD=${String(row.dd).padStart(5)}% ` +
      `avgWin=$${String(row.avgWin).padStart(5)} avgLoss=$${String(row.avgLoss).padStart(6)} payoff=${row.payoff}`
    );
  }
  console.log("\nJSON:\n" + JSON.stringify(rows, null, 1));
}

main().catch(e => { console.error(e); process.exit(1); });
