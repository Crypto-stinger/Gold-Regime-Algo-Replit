/**
 * One-off A/B: quantify the impact of the live-parity news guard on backtests.
 * Runs the same config with the news guard ON (new behavior) vs a zero-width
 * window (approximating "no news blocking") and vs guard disabled.
 */
import { ensureDataReady, getCachedData } from "../data-fetcher";
import { runBacktest } from "../backtest";
import { backtestConfigSchema } from "../../shared/schema";

async function main() {
  await ensureDataReady();
  const cached = getCachedData();
  const data = {
    m1: cached.m1, m15: cached.m15, h1: cached.h1, h4: cached.h4, daily: cached.daily,
    events: cached.events.map((e: any) => ({ timestamp: e.timestamp, event: e.event, impact: e.impact })),
    gvz: cached.gvz.map((g: any) => ({ date: g.date, value: Number(g.value) })),
    cot: cached.cot.map((c: any) => ({ date: c.date, noncommLong: c.noncommLong, noncommShort: c.noncommShort, netPosition: c.netPosition, openInterest: c.openInterest })),
    sge: cached.sge?.map((s: any) => ({ date: s.date, premium: Number(s.premium) })),
  };
  const cut = (c: any) => c.timestamp >= "2025-06-01";
  data.h1 = data.h1.filter(cut); data.h4 = data.h4.filter(cut); data.daily = data.daily.filter(cut); data.m15 = data.m15.filter(cut); data.m1 = [];
  console.log(`Data: h1=${data.h1.length} m15=${data.m15.length} events=${data.events.length}`);
  const impacts: Record<string, number> = {};
  for (const e of data.events) impacts[String(e.impact || "none")] = (impacts[String(e.impact || "none")] ?? 0) + 1;
  console.log("Event impacts:", impacts);

  const base = backtestConfigSchema.parse({ startDate: "2026-01-01", executionTimeframe: "15min" });
  const runs: [string, any][] = [
    ["guard ON (live parity)", { ...base }],
    ["guard OFF", { ...base, newsGuardEnabled: false }],
    ["legacy-style (extra=0)", { ...base, newsGuardMonFriExtraMin: 0 }],
  ];
  for (const [label, cfg] of runs) {
    const r = await runBacktest(cfg, data as any);
    console.log(`${label}: trades=${r.stats.totalTrades} netPnl=${r.stats.netPnl?.toFixed?.(2) ?? (r.stats as any).netPnl} return%=${r.stats.returnPct} winRate=${r.stats.winRate} blockedByNews=${r.diagnostics?.blockedByNews}`);
  }
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
