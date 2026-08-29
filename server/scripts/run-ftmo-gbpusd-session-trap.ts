/**
 * Read-only FTMO GBPUSD session-trap research.
 *
 * This is deliberately separate from sr-backtest.ts and live-trader.ts:
 * it formalizes Leo's disclosed hypothesis without making it available to
 * live execution. It only SELECTs from market_candles and prints JSON/report
 * data; it never inserts, updates, enables a symbol, or changes locked params.
 *
 * Run:
 *   NODE_ENV=test SKIP_DB_INIT=1 npx tsx server/scripts/run-ftmo-gbpusd-session-trap.ts
 */
import { pool } from "../storage";
import type { Candle } from "../../shared/schema";
import {
  DEFAULT_SESSION_TRAP_CONFIG,
  runSessionTrapBacktest,
  type SessionTrapResult,
} from "../ftmo-gbpusd-session-trap";

async function load(symbol: string, timeframe: string): Promise<Candle[]> {
  const result = await pool.query(
    `SELECT timestamp, open, high, low, close, volume
       FROM market_candles
      WHERE symbol = $1 AND timeframe = $2
      ORDER BY timestamp ASC`,
    [symbol, timeframe],
  );
  return result.rows.map((row: any) => ({
    timestamp: new Date(row.timestamp).toISOString(),
    open: Number(row.open), high: Number(row.high), low: Number(row.low),
    close: Number(row.close), volume: Number(row.volume ?? 0),
  }));
}

function dateOnly(candles: Candle[], index: number): string {
  return candles[index]?.timestamp.slice(0, 10) ?? "";
}

function formatResult(result: SessionTrapResult) {
  const m = result.metrics;
  return {
    trades: m.trades,
    wins: m.wins,
    losses: m.losses,
    winRatePct: m.winRatePct,
    netPnl: m.netPnl,
    expectancyPnl: m.expectancyPnl,
    expectancyR: m.expectancyR,
    profitFactor: m.profitFactor,
    maxDrawdown: m.maxDrawdown,
    maxDrawdownPct: m.maxDrawdownPct,
    finalBalance: m.finalBalance,
    exits: m.exits,
    sessions: m.sessions,
    sides: m.sides,
    regimes: m.regimes,
    diagnostics: result.diagnostics,
  };
}

async function main() {
  const m15 = await load("GBPUSD", "15min");
  const daily = await load("GBPUSD", "1day");
  if (m15.length === 0 || daily.length === 0) {
    throw new Error("GBPUSD candles are unavailable; the read-only study cannot run.");
  }
  const first = dateOnly(m15, 0);
  const last = dateOnly(m15, m15.length - 1);
  const firstMs = Date.parse(`${first}T00:00:00Z`);
  const lastMs = Date.parse(`${last}T00:00:00Z`);
  const span = lastMs - firstMs;
  const devEnd = new Date(firstMs + span * 0.60).toISOString().slice(0, 10);
  const validationEnd = new Date(firstMs + span * 0.80).toISOString().slice(0, 10);
  const windows = [
    { name: "development", startDate: first, endDate: devEnd },
    { name: "validation", startDate: new Date(Date.parse(`${devEnd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10), endDate: validationEnd },
    { name: "untouched_holdout", startDate: new Date(Date.parse(`${validationEnd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10), endDate: last },
  ];
  const scenarios = [
    { name: "base_costs", spreadPips: 1.2, slippagePerSidePips: 0.4, commissionRoundTripPips: 0.35 },
    { name: "zero_cost_floor", spreadPips: 0, slippagePerSidePips: 0, commissionRoundTripPips: 0 },
  ];
  const output: any = {
    study: "FTMO Leo GBPUSD 15-minute session trap",
    readOnly: true,
    data: { symbol: "GBPUSD", timeframe: "15min", bars: m15.length, dailyBars: daily.length, first, last },
    rules: {
      sessionClock: "London and New York local time, DST-aware; only local 09:00–11:00 (second and third session hours)",
      priorSession: "the 8 hours immediately before each session's local 08:00 open; London uses Asia, New York uses London",
      trap: "M15 low below prior-session low (long) or high above prior-session high (short) by >= 0.1 pip, then same-bar close back inside",
      entry: "limit at prior-session boundary, valid only for the next M15 bar; one position per session",
      stop: "beyond the most extreme low/high of the signal bar and preceding two M15 bars, plus 1 pip",
      exit: "the nearer of fixed 3R and the prior completed daily opposite extreme; stop wins ambiguous OHLC bars",
      management: "none; no break-even, trailing, partial close, or discretionary close—position remains at its fixed stop/target until exit or test-data boundary",
      news: "exclude high-impact events and named FOMC, NFP, non-farm, inflation, CPI, PCE events within +/-30 minutes",
      sizing: "0.5% balance risk at stop, 1,000-unit research grid; simplified UTC cash-balance 5% daily and 10% total-loss research floors; two entries/day maximum",
      costs: "1.2 pip spread + 0.4 pip slippage per side + 0.35 pip round-trip commission; zero-cost floor also reported",
    },
    windows,
    results: [],
    historicalNewsData: "No historical 2026-02 to 2026-08 calendar archive is stored in econ_calendar_cache; the exclusion rule is unit-tested, but no candidate was removed in this run. Results therefore cannot claim a historical news-filtered edge.",
    noLiveSwitch: "GBPUSD remains scan-only/read-only. This study does not set TRADE_SYMBOL, alter symbol-config, or enable live execution.",
  };
  for (const scenario of scenarios) {
    const scenarioOutput: any = { scenario: scenario.name, assumptions: scenario, windows: [] };
    for (const window of windows) {
      const result = runSessionTrapBacktest(m15, daily, [], {
        ...DEFAULT_SESSION_TRAP_CONFIG,
        ...scenario,
        ...window,
      });
      scenarioOutput.windows.push({ ...window, ...formatResult(result) });
    }
    output.results.push(scenarioOutput);
  }
  console.log(JSON.stringify(output, null, 2));
  await pool.end();
}

main().catch(async error => {
  console.error(error);
  await pool.end();
  process.exit(1);
});