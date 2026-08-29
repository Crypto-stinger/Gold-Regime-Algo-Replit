// Task: compare V16 S/R baseline vs V16 + overnight entry blackout on the
// same Feb–Jul 2026 data used to validate V16. Reads candles straight from
// price_data (no storage.ts import side effects).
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

  const variants: Array<{ name: string; overrides: Record<string, any> }> = [
    { name: "V16 baseline (no blackout)", overrides: {} },
    { name: "Blackout 21:00–02:00 UTC", overrides: { srOvernightBlackoutEnabled: true, srOvernightBlackoutStartHourUTC: 21, srOvernightBlackoutEndHourUTC: 2 } },
    { name: "Blackout 19:00–05:00 UTC", overrides: { srOvernightBlackoutEnabled: true, srOvernightBlackoutStartHourUTC: 19, srOvernightBlackoutEndHourUTC: 5 } },
  ];

  for (const v of variants) {
    const cfg = { ...baseConfig, ...v.overrides };
    const result = await runSRBacktest(cfg, data);
    const s = result.stats;
    // Count trades whose ENTRY hour fell in 21–02 / 19–05 for visibility
    const hourOf = (t: string) => new Date(t).getUTCHours();
    const in2102 = result.trades.filter(t => { const h = hourOf(t.entryTime); return h >= 21 || h < 2; });
    const in1905 = result.trades.filter(t => { const h = hourOf(t.entryTime); return h >= 19 || h < 5; });
    console.log(`\n=== ${v.name} ===`);
    console.log(`trades=${s.totalTrades} wins=${s.wins} losses=${s.losses} WR=${s.winRate}%`);
    console.log(`netPnl=$${s.netPnl} return=${s.returnPct}% PF=${s.profitFactor} maxDD=${s.maxDrawdownPct}% avgR=${(s as any).avgR ?? "?"}`);
    console.log(`entries in 21-02 UTC: ${in2102.length} (pnl $${in2102.reduce((a, t) => a + t.pnl, 0).toFixed(0)}), in 19-05 UTC: ${in1905.length} (pnl $${in1905.reduce((a, t) => a + t.pnl, 0).toFixed(0)})`);
    console.log(`blockedBySession (blackout skips)=${result.diagnostics?.blockedBySession}`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
