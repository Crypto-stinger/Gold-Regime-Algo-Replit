import type { Candle } from "../shared/schema";
import { storage } from "./storage";

const TWELVE_DATA_BASE = "https://api.twelvedata.com";

export type AsianMarketSnapshot = {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
  timestamp: string;
};

export type EconomicEvent = {
  timestamp: string;
  event: string;
  country: string;
  impact: string;
};

export type MarketDataStatus = {
  xauusd: { h1: number; h4: number; daily: number; lastFetched: string | null };
  events: { count: number; lastFetched: string | null };
  asian: { indices: string[]; lastFetched: string | null };
};

let cachedH1: Candle[] = [];
let cachedH4: Candle[] = [];
let cachedDaily: Candle[] = [];
let cachedEvents: EconomicEvent[] = [];
let cachedAsian: AsianMarketSnapshot[] = [];
let lastXauFetch: string | null = null;
let lastEventsFetch: string | null = null;
let lastAsianFetch: string | null = null;

function parseTwelveDataCandles(data: any): Candle[] {
  if (!data?.values || !Array.isArray(data.values)) return [];
  return data.values
    .map((v: any) => ({
      timestamp: new Date(v.datetime).toISOString(),
      open: parseFloat(v.open),
      high: parseFloat(v.high),
      low: parseFloat(v.low),
      close: parseFloat(v.close),
    }))
    .filter((c: Candle) => !isNaN(c.open) && !isNaN(c.high) && !isNaN(c.low) && !isNaN(c.close))
    .reverse();
}

export async function fetchXAUUSD(apiKey: string): Promise<{ h1: Candle[]; h4: Candle[]; daily: Candle[] }> {
  const fetchInterval = async (interval: string, outputsize: number): Promise<Candle[]> => {
    const url = `${TWELVE_DATA_BASE}/time_series?symbol=XAU/USD&interval=${interval}&outputsize=${outputsize}&apikey=${apiKey}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Twelve Data ${interval} fetch failed: ${res.status} ${res.statusText}`);
    const data = await res.json();
    if (data.status === "error") throw new Error(`Twelve Data error: ${data.message}`);
    return parseTwelveDataCandles(data);
  };

  const [h1, h4, daily] = await Promise.all([
    fetchInterval("1h", 5000),
    fetchInterval("4h", 1250),
    fetchInterval("1day", 500),
  ]);

  try {
    await Promise.all([
      storage.upsertCandles("1h", h1),
      storage.upsertCandles("4h", h4),
      storage.upsertCandles("1day", daily),
    ]);
    console.log(`Saved to DB: ${h1.length} H1, ${h4.length} H4, ${daily.length} Daily candles`);

    const [dbH1, dbH4, dbDaily] = await Promise.all([
      storage.getCandles("1h"),
      storage.getCandles("4h"),
      storage.getCandles("1day"),
    ]);

    cachedH1 = dbH1.length > h1.length ? dbH1 : h1;
    cachedH4 = dbH4.length > h4.length ? dbH4 : h4;
    cachedDaily = dbDaily.length > daily.length ? dbDaily : daily;
  } catch (err) {
    console.error("Failed to persist/reload candles from DB:", err);
    cachedH1 = h1;
    cachedH4 = h4;
    cachedDaily = daily;
  }

  lastXauFetch = new Date().toISOString();
  return { h1: cachedH1, h4: cachedH4, daily: cachedDaily };
}

function generateRecurringEvents(fromDate: Date, toDate: Date): EconomicEvent[] {
  const events: EconomicEvent[] = [];

  const current = new Date(fromDate);
  while (current <= toDate) {
    const year = current.getFullYear();
    const month = current.getMonth();

    const firstOfMonth = new Date(year, month, 1);

    const nfpDate = getNthWeekday(firstOfMonth, 5, 1);
    if (nfpDate >= fromDate && nfpDate <= toDate) {
      events.push({
        timestamp: setTimeUTC(nfpDate, 13, 30).toISOString(),
        event: "US Non-Farm Payrolls (NFP)",
        country: "US",
        impact: "high",
      });
    }

    const cpiDates = [10, 11, 12, 13, 14, 15];
    for (const d of cpiDates) {
      const cpiCandidate = new Date(year, month, d);
      if (cpiCandidate.getUTCDay() >= 1 && cpiCandidate.getUTCDay() <= 5) {
        if (cpiCandidate >= fromDate && cpiCandidate <= toDate) {
          events.push({
            timestamp: setTimeUTC(cpiCandidate, 13, 30).toISOString(),
            event: "US CPI (Consumer Price Index)",
            country: "US",
            impact: "high",
          });
        }
        break;
      }
    }

    const fomcMonths = [0, 2, 4, 5, 6, 8, 10, 11];
    if (fomcMonths.includes(month)) {
      const fomcDay = getThirdWednesday(year, month);
      if (fomcDay >= fromDate && fomcDay <= toDate) {
        events.push({
          timestamp: setTimeUTC(fomcDay, 19, 0).toISOString(),
          event: "FOMC Interest Rate Decision",
          country: "US",
          impact: "high",
        });
      }
    }

    const ppiDates = [11, 12, 13, 14, 15, 16, 17];
    for (const d of ppiDates) {
      const ppiCandidate = new Date(year, month, d);
      if (ppiCandidate.getUTCDay() >= 1 && ppiCandidate.getUTCDay() <= 5) {
        if (ppiCandidate >= fromDate && ppiCandidate <= toDate) {
          events.push({
            timestamp: setTimeUTC(ppiCandidate, 13, 30).toISOString(),
            event: "US PPI (Producer Price Index)",
            country: "US",
            impact: "medium",
          });
        }
        break;
      }
    }

    const retailDates = [13, 14, 15, 16, 17];
    for (const d of retailDates) {
      const candidate = new Date(year, month, d);
      if (candidate.getUTCDay() >= 1 && candidate.getUTCDay() <= 5) {
        if (candidate >= fromDate && candidate <= toDate) {
          events.push({
            timestamp: setTimeUTC(candidate, 13, 30).toISOString(),
            event: "US Retail Sales",
            country: "US",
            impact: "medium",
          });
        }
        break;
      }
    }

    current.setMonth(current.getMonth() + 1);
  }

  return events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

function getNthWeekday(firstOfMonth: Date, targetDay: number, n: number): Date {
  const d = new Date(firstOfMonth);
  let count = 0;
  while (count < n) {
    if (d.getUTCDay() === targetDay) count++;
    if (count < n) d.setDate(d.getDate() + 1);
  }
  return d;
}

function getThirdWednesday(year: number, month: number): Date {
  return getNthWeekday(new Date(year, month, 1), 3, 3);
}

function setTimeUTC(date: Date, hours: number, minutes: number): Date {
  const d = new Date(date);
  d.setUTCHours(hours, minutes, 0, 0);
  return d;
}

export async function fetchEconomicEvents(finnhubKey?: string): Promise<EconomicEvent[]> {
  const events: EconomicEvent[] = [];

  const now = new Date();
  const from = new Date(now.getTime() - 2 * 365 * 24 * 60 * 60 * 1000);
  const to = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
  const recurring = generateRecurringEvents(from, to);
  events.push(...recurring);

  if (finnhubKey) {
    try {
      const fromStr = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().substring(0, 10);
      const toStr = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().substring(0, 10);
      const url = `https://finnhub.io/api/v1/calendar/earnings?from=${fromStr}&to=${toStr}&token=${finnhubKey}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data?.earningsCalendar && Array.isArray(data.earningsCalendar)) {
          for (const e of data.earningsCalendar.slice(0, 20)) {
            if (e.date) {
              events.push({
                timestamp: new Date(e.date).toISOString(),
                event: `Earnings: ${e.symbol || "Unknown"}`,
                country: "US",
                impact: "low",
              });
            }
          }
        }
      }
    } catch {
    }
  }

  cachedEvents = events;
  lastEventsFetch = new Date().toISOString();
  return events;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchAsianMarkets(apiKey: string): Promise<AsianMarketSnapshot[]> {
  const indices = [
    { symbol: "1330:JPX", displayName: "Nikkei 225", fallback: "EWJ" },
    { symbol: "2800:HKEX", displayName: "Hang Seng", fallback: "EWH" },
    { symbol: "FXI", displayName: "China Large-Cap", fallback: "FXI" },
  ];

  const results: AsianMarketSnapshot[] = [];

  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (i > 0) await delay(500);

    const symbols = [idx.symbol, idx.fallback];
    let found = false;

    for (const sym of symbols) {
      if (found) break;
      try {
        const url = `${TWELVE_DATA_BASE}/quote?symbol=${encodeURIComponent(sym)}&apikey=${apiKey}`;
        const res = await fetch(url);
        if (!res.ok) continue;
        const data = await res.json();
        if (data.status === "error" || data.code === 429) continue;
        if (!data.close) continue;

        results.push({
          symbol: sym,
          name: idx.displayName,
          price: parseFloat(data.close) || 0,
          change: parseFloat(data.change) || 0,
          changePct: parseFloat(data.percent_change) || 0,
          timestamp: data.datetime || new Date().toISOString(),
        });
        found = true;
      } catch {
      }
    }
  }

  cachedAsian = results;
  lastAsianFetch = new Date().toISOString();
  return results;
}

export async function loadCachedDataFromDB(): Promise<{ h1: number; h4: number; daily: number }> {
  try {
    const [dbH1, dbH4, dbDaily] = await Promise.all([
      storage.getCandles("1h"),
      storage.getCandles("4h"),
      storage.getCandles("1day"),
    ]);
    if (dbH1.length > cachedH1.length) cachedH1 = dbH1;
    if (dbH4.length > cachedH4.length) cachedH4 = dbH4;
    if (dbDaily.length > cachedDaily.length) cachedDaily = dbDaily;
    if (dbH1.length > 0 || dbH4.length > 0 || dbDaily.length > 0) {
      lastXauFetch = lastXauFetch || "loaded from database";
    }
    console.log(`Loaded from DB: ${cachedH1.length} H1, ${cachedH4.length} H4, ${cachedDaily.length} Daily candles`);
    return { h1: cachedH1.length, h4: cachedH4.length, daily: cachedDaily.length };
  } catch (err) {
    console.error("Failed to load candles from DB:", err);
    return { h1: 0, h4: 0, daily: 0 };
  }
}

export async function getDbPriceStatus(): Promise<{
  h1: { count: number; range: { from: string; to: string } | null };
  h4: { count: number; range: { from: string; to: string } | null };
  daily: { count: number; range: { from: string; to: string } | null };
}> {
  const [h1Count, h4Count, dailyCount, h1Range, h4Range, dailyRange] = await Promise.all([
    storage.getCandleCount("1h"),
    storage.getCandleCount("4h"),
    storage.getCandleCount("1day"),
    storage.getCandleDateRange("1h"),
    storage.getCandleDateRange("4h"),
    storage.getCandleDateRange("1day"),
  ]);
  return {
    h1: { count: h1Count, range: h1Range },
    h4: { count: h4Count, range: h4Range },
    daily: { count: dailyCount, range: dailyRange },
  };
}

export function getCachedData() {
  return {
    h1: cachedH1,
    h4: cachedH4,
    daily: cachedDaily,
    events: cachedEvents,
    asian: cachedAsian,
  };
}

export function getDataStatus(): MarketDataStatus {
  return {
    xauusd: {
      h1: cachedH1.length,
      h4: cachedH4.length,
      daily: cachedDaily.length,
      lastFetched: lastXauFetch,
    },
    events: {
      count: cachedEvents.length,
      lastFetched: lastEventsFetch,
    },
    asian: {
      indices: cachedAsian.map((a) => a.symbol),
      lastFetched: lastAsianFetch,
    },
  };
}

export function hasApiKeys(): { twelveData: boolean; finnhub: boolean } {
  return {
    twelveData: !!process.env.TWELVE_DATA_API_KEY,
    finnhub: !!process.env.FINNHUB_API_KEY,
  };
}
