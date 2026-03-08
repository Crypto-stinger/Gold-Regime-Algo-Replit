import type { Candle } from "../shared/schema";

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
  actual?: string;
  estimate?: string;
  previous?: string;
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

  cachedH1 = h1;
  cachedH4 = h4;
  cachedDaily = daily;
  lastXauFetch = new Date().toISOString();

  return { h1, h4, daily };
}

export async function fetchEconomicEvents(apiKey: string): Promise<EconomicEvent[]> {
  const now = new Date();
  const from = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
  const to = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const fromStr = from.toISOString().substring(0, 10);
  const toStr = to.toISOString().substring(0, 10);

  const url = `https://finnhub.io/api/v1/calendar/economic?from=${fromStr}&to=${toStr}&token=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Finnhub fetch failed: ${res.status} ${res.statusText}`);
  const data = await res.json();

  if (!data?.economicCalendar || !Array.isArray(data.economicCalendar)) {
    return [];
  }

  const highImpact = data.economicCalendar
    .filter((e: any) => {
      const impact = (e.impact || "").toLowerCase();
      return impact === "high" || impact === "3" || impact === "medium" || impact === "2";
    })
    .map((e: any) => ({
      timestamp: new Date(`${e.date || e.time || ""}`).toISOString(),
      event: e.event || e.name || "Unknown Event",
      country: e.country || e.unit || "",
      impact: e.impact || "high",
      actual: e.actual?.toString(),
      estimate: e.estimate?.toString(),
      previous: e.prev?.toString(),
    }))
    .filter((e: EconomicEvent) => !isNaN(new Date(e.timestamp).getTime()));

  cachedEvents = highImpact;
  lastEventsFetch = new Date().toISOString();
  return highImpact;
}

export async function fetchAsianMarkets(apiKey: string): Promise<AsianMarketSnapshot[]> {
  const indices = [
    { symbol: "N225", name: "Nikkei 225" },
    { symbol: "HSI", name: "Hang Seng" },
    { symbol: "000001", name: "Shanghai Composite" },
  ];

  const results: AsianMarketSnapshot[] = [];

  for (const idx of indices) {
    try {
      const url = `${TWELVE_DATA_BASE}/quote?symbol=${idx.symbol}&apikey=${apiKey}`;
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json();
      if (data.status === "error") continue;

      results.push({
        symbol: idx.symbol,
        name: data.name || idx.name,
        price: parseFloat(data.close) || 0,
        change: parseFloat(data.change) || 0,
        changePct: parseFloat(data.percent_change) || 0,
        timestamp: data.datetime || new Date().toISOString(),
      });
    } catch {
      results.push({
        symbol: idx.symbol,
        name: idx.name,
        price: 0,
        change: 0,
        changePct: 0,
        timestamp: new Date().toISOString(),
      });
    }
  }

  cachedAsian = results;
  lastAsianFetch = new Date().toISOString();
  return results;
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
