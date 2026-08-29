// Multi-market edge scan (DEV analysis, per the Chairman's directive):
// pull historical data from the broker for indices, FX majors and crypto,
// run the live V16 S/R strategy on each market, and rank the results.
// Runs via: npx tsx server/scripts/scan-markets.ts
// Not wired into server boot or deploy.
import { CTraderAPI, ProtoOATrendbarPeriod, type CTraderConfig } from "../ctrader-api";
import { ensureFreshAccessToken, getActiveAccessToken } from "../ctrader-token-manager";
import { runSRBacktest } from "../sr-backtest";
import { pool } from "../storage";
import type { Candle } from "../../shared/schema";

// Broker symbol candidates (FTMO-style cTrader naming varies — we fuzzy-match).
const WANTED: { key: string; patterns: RegExp[]; class: string }[] = [
  { key: "USTEC",   patterns: [/^USTEC/i, /^US100/i, /^NAS100/i, /NASDAQ/i], class: "index" },
  { key: "US30",    patterns: [/^US30\b/i, /^US30\./i, /^DJ30/i, /^DOW/i],   class: "index" },
  { key: "SPX500",  patterns: [/^US500/i, /^SPX500/i, /^SP500/i],            class: "index" },
  { key: "RUS2000", patterns: [/^US2000/i, /^RUT/i, /RUSSELL/i],             class: "index" },
  { key: "EURUSD",  patterns: [/^EURUSD$/i], class: "fx" },
  { key: "GBPUSD",  patterns: [/^GBPUSD$/i], class: "fx" },
  { key: "USDJPY",  patterns: [/^USDJPY$/i], class: "fx" },
  { key: "AUDUSD",  patterns: [/^AUDUSD$/i], class: "fx" },
  { key: "USDCAD",  patterns: [/^USDCAD$/i], class: "fx" },
  { key: "USDCHF",  patterns: [/^USDCHF$/i], class: "fx" },
  { key: "BTCUSD",  patterns: [/^BTCUSD$/i, /^BTC\/?USD/i], class: "crypto" },
  { key: "ETHUSD",  patterns: [/^ETHUSD$/i, /^ETH\/?USD/i], class: "crypto" },
  { key: "XAUUSD",  patterns: [/^XAUUSD$/i], class: "metal" }, // baseline, same data source as the others
];

// Typical spreads in PRICE UNITS per instrument class (conservative estimates).
const SPREAD_EST: Record<string, number> = {
  USTEC: 1.5, US30: 2.5, SPX500: 0.5, RUS2000: 0.4,
  EURUSD: 0.00012, GBPUSD: 0.00018, USDJPY: 0.014, AUDUSD: 0.00016, USDCAD: 0.0002, USDCHF: 0.0002,
  BTCUSD: 25, ETHUSD: 1.8, XAUUSD: 0.3,
};

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

function aggregate(candles: Candle[], minutes: number): Candle[] {
  const out: Candle[] = [];
  let key = ""; let cur: Candle | null = null;
  for (const c of candles) {
    const t = new Date(c.timestamp);
    const slotMin = Math.floor(t.getUTCMinutes() / minutes) * minutes;
    const k = minutes >= 60
      ? `${c.timestamp.slice(0, 13)}:${Math.floor(t.getUTCHours() / (minutes / 60)) * (minutes / 60)}`
      : `${c.timestamp.slice(0, 13)}:${slotMin}`;
    if (k !== key) {
      if (cur) out.push(cur);
      key = k;
      cur = { ...c };
    } else if (cur) {
      cur.high = Math.max(cur.high, c.high); cur.low = Math.min(cur.low, c.low);
      cur.close = c.close; cur.volume = (cur.volume ?? 0) + (c.volume ?? 0);
    }
  }
  if (cur) out.push(cur);
  return out;
}

const medianDailyRange = (daily: Candle[]) => {
  const r = daily.slice(-90).map(c => c.high - c.low).sort((a, b) => a - b);
  return r.length ? r[Math.floor(r.length / 2)] : 0;
};

async function main() {
  const clientId = process.env.CTRADER_CLIENT_ID!.trim();
  const clientSecret = process.env.CTRADER_CLIENT_SECRET!.trim();
  const accountId = parseInt(process.env.CTRADER_API_ACCOUNT_ID || process.env.CTRADER_ACCOUNT_ID || "0");
  let accessToken = await ensureFreshAccessToken(clientId, clientSecret);
  if (!accessToken) accessToken = await getActiveAccessToken();
  if (!accessToken || !accountId) throw new Error("cTrader credentials/token missing");

  const config: CTraderConfig = { clientId, clientSecret, accessToken, accountId, isLive: process.env.CTRADER_IS_LIVE === "true" };
  const api = new CTraderAPI(config);
  await api.connect();
  console.log("Connected to broker. Listing symbols...");
  const symbols = await api.listAllSymbols();
  console.log(`${symbols.length} symbols available on this account`);

  // dedicated storage for the scan (kept separate from the XAU price_data pipeline)
  await pool.query(`CREATE TABLE IF NOT EXISTS market_candles (
    symbol TEXT NOT NULL, timeframe TEXT NOT NULL, timestamp TIMESTAMPTZ NOT NULL,
    open DOUBLE PRECISION, high DOUBLE PRECISION, low DOUBLE PRECISION, close DOUBLE PRECISION,
    volume DOUBLE PRECISION, UNIQUE(symbol, timeframe, timestamp))`);

  const now = Date.now();
  const m15From = now - 185 * 24 * 3600 * 1000;   // ~6 months execution data
  const dailyFrom = now - 400 * 24 * 3600 * 1000; // levels need lookback before the window

  const results: any[] = [];
  for (const want of WANTED) {
    const match = symbols.find(s => want.patterns.some(p => p.test(s.symbolName)));
    if (!match) { console.log(`✗ ${want.key}: no matching broker symbol`); results.push({ key: want.key, error: "not offered" }); continue; }
    try {
      console.log(`\n── ${want.key} → broker symbol "${match.symbolName}" (id ${match.symbolId}) — downloading...`);
      const daily = await api.getHistoricalTrendbars(match.symbolId, ProtoOATrendbarPeriod.D1, dailyFrom, now);
      const m15 = await api.getHistoricalTrendbars(match.symbolId, ProtoOATrendbarPeriod.M15, m15From, now);
      console.log(`   ${daily.length} daily bars, ${m15.length} M15 bars`);
      if (daily.length < 120 || m15.length < 2000) { results.push({ key: want.key, error: `insufficient history (${daily.length}d/${m15.length}m15)` }); continue; }

      // persist for later analysis
      for (const [tf, rows] of [["1day", daily], ["15min", m15]] as const) {
        const values: any[] = []; const chunks: string[] = [];
        rows.forEach((c, i) => {
          chunks.push(`($${i*8+1},$${i*8+2},$${i*8+3},$${i*8+4},$${i*8+5},$${i*8+6},$${i*8+7},$${i*8+8})`);
          values.push(want.key, tf, c.timestamp, c.open, c.high, c.low, c.close, c.volume);
        });
        for (let i = 0; i < rows.length; i += 1000) {
          const slice = rows.slice(i, i + 1000);
          const ch: string[] = []; const va: any[] = [];
          slice.forEach((c, j) => {
            ch.push(`($${j*8+1},$${j*8+2},$${j*8+3},$${j*8+4},$${j*8+5},$${j*8+6},$${j*8+7},$${j*8+8})`);
            va.push(want.key, tf, c.timestamp, c.open, c.high, c.low, c.close, c.volume);
          });
          await pool.query(`INSERT INTO market_candles (symbol,timeframe,timestamp,open,high,low,close,volume) VALUES ${ch.join(",")} ON CONFLICT (symbol,timeframe,timestamp) DO NOTHING`, va);
        }
      }

      // Normalize prices to gold-like scale instead of scaling params: the S/R
      // level engine rounds level prices to 2 decimals (fine at $4000, fatal at
      // 1.08 for EURUSD). Rescaling OHLC so median daily range ≈ gold's keeps
      // every engine constant meaningful; risk-%% sizing keeps P&L comparable.
      const goldRange = 45;
      const scale = goldRange / medianDailyRange(daily);
      const rescale = (rows: Candle[]) => rows.map(c => ({ ...c, open: c.open * scale, high: c.high * scale, low: c.low * scale, close: c.close * scale }));
      const dailyS = rescale(daily);
      const m15S = rescale(m15);
      const f = 1;
      const h1 = aggregate(m15S, 60);

      const cfg: any = {
        strategyMode: "sr_bounce",
        startDate: new Date(m15From).toISOString().slice(0, 10),
        endDate: new Date(now).toISOString().slice(0, 10),
        startingBalance: 100000, riskPerTradePct: 0.5, leverage: 100,
        maxDrawdownPct: 10, maxDailyLossPct: 5, maxDailyLossUSD: 2000,
        maxTradesPerDay: 10, maxConsecutiveLosses: 99, atrPeriod: 14,
        spreadPoints: (SPREAD_EST[want.key] ?? 0) * scale, slippagePoints: ((SPREAD_EST[want.key] ?? 0) * scale) / 3,
        executionTimeframe: "15min",
        srTargetPoints: 5 * f, srLevelTolerancePoints: 4 * f, srZonePoints: 3 * f,
        srStopBufferPoints: 3 * f, srBreakoutBufferPoints: 2 * f,
        srAdaptiveTarget: true, srOvernightBlackoutEnabled: want.class !== "crypto",
      };
      const r = await runSRBacktest(cfg, { m1: [], m15: m15S, h1, daily: dailyS, events: [] } as any);
      const st: any = r.stats;
      const row = {
        key: want.key, symbol: match.symbolName, class: want.class,
        trades: st.totalTrades, winRate: st.winRate, pnl: st.totalPnl ?? st.netPnl,
        pf: st.profitFactor, dd: st.maxDrawdown ?? st.maxDrawdownPct, volFactor: 1 / scale,
      };
      results.push(row);
      console.log(`   trades=${row.trades} WR=${fmt(row.winRate,1)}% P&L=$${fmt(row.pnl)} PF=${fmt(row.pf,2)}`);
    } catch (err: any) {
      console.log(`   FAILED: ${err.message}`);
      results.push({ key: want.key, error: err.message });
    }
  }

  console.log(`\n\n=== MULTI-MARKET EDGE SCAN — V16 S/R strategy, last ~6 months, $100K, 0.5% risk ===`);
  console.log("market".padEnd(10) + "broker".padEnd(14) + "class".padEnd(8) + "trades  winRate     netP&L      PF    maxDD   volF");
  for (const r of results.sort((a, b) => (b.pnl ?? -1e9) - (a.pnl ?? -1e9))) {
    if (r.error) { console.log(r.key.padEnd(10) + `— ${r.error}`); continue; }
    console.log(
      r.key.padEnd(10) + String(r.symbol).padEnd(14) + r.class.padEnd(8) +
      String(r.trades).padStart(6) + `${fmt(r.winRate,1)}%`.padStart(9) +
      `$${fmt(r.pnl)}`.padStart(11) + fmt(r.pf,2).padStart(8) + `${fmt(r.dd,1)}%`.padStart(8) +
      fmt(r.volFactor,2).padStart(7)
    );
  }
  api.disconnect?.();
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
