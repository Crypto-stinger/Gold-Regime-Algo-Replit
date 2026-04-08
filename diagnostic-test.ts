import { addFeatures, classifyRegime, calcATR } from "./server/regime-engine";
import { inSession, inEntryWindow } from "./server/filters";
import { getCachedData, ensureDataReady } from "./server/data-fetcher";
import type { EnrichedCandle } from "./shared/schema";

async function main() {
  await ensureDataReady();
  const cached = getCachedData();
  const h1 = cached.h1;
  const fullH4 = cached.h4;
  const fullDaily = cached.daily;
  const gvzData = cached.gvz.map((g: any) => ({ date: g.date, value: Number(g.value) }));
  const cotData = cached.cot.map((c: any) => ({ date: c.date, noncommLong: c.noncommLong, noncommShort: c.noncommShort, netPosition: c.netPosition, openInterest: c.openInterest }));
  const sgeData = cached.sge?.map((s: any) => ({ date: s.date, premium: Number(s.premium) }));

  const h1Enriched = addFeatures(h1, fullH4, fullDaily, 14, 50, gvzData, cotData, undefined, sgeData);
  const featureMap = new Map<string, EnrichedCandle>();
  for (const r of h1Enriched) featureMap.set(r.timestamp, r);

  const startMs = new Date("2026-01-01").getTime();
  const endMs = new Date("2026-03-16").getTime();

  let regimeCounts: Record<string, number> = { range: 0, trend: 0, no_trade: 0 };
  let entryWindowPass = 0;
  let adxBlockedTrend = 0;
  let totalSessionBars = 0;
  const config = { compressionThreshold: 0.022, expansionThreshold: 1.15, midpointBandPct: 0.1, rangeWidthBars: 7 };

  for (let i = 100; i < h1.length; i++) {
    const ts = h1[i].timestamp;
    const barMs = new Date(ts).getTime();
    if (barMs < startMs || barMs > endMs) continue;
    if (!inSession(ts, "London+NewYork")) continue;
    totalSessionBars++;
    if (!inEntryWindow(ts, "London+NewYork", 3)) continue;
    entryWindowPass++;

    const row = featureMap.get(ts);
    if (!row) continue;

    // Find H4 range
    const barTime = new Date(ts).getTime();
    let h4End = 0;
    for (let j = fullH4.length - 1; j >= 0; j--) {
      if (new Date(fullH4[j].timestamp).getTime() <= barTime) { h4End = j + 1; break; }
    }
    const rangeStart = Math.max(0, h4End - config.rangeWidthBars);
    let rangeHigh = -Infinity, rangeLow = Infinity;
    for (let j = rangeStart; j < h4End; j++) {
      if (fullH4[j].high > rangeHigh) rangeHigh = fullH4[j].high;
      if (fullH4[j].low < rangeLow) rangeLow = fullH4[j].low;
    }

    // Calc avgAtrH4
    const h4TRs = fullH4.map((c: any, idx: number) => {
      if (idx === 0) return c.high - c.low;
      const prev = fullH4[idx - 1];
      return Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close));
    });
    const atrLb = 50;
    const aStart = Math.max(0, h4End - atrLb);
    let avgAtrH4 = 0, cnt = 0;
    for (let j = aStart; j < h4End; j++) { avgAtrH4 += h4TRs[j]; cnt++; }
    avgAtrH4 = cnt > 0 ? avgAtrH4 / cnt : 0;

    const regime = classifyRegime(row, avgAtrH4, rangeHigh, rangeLow,
      config.compressionThreshold, config.expansionThreshold, config.midpointBandPct,
      { enabled: false, rangeThreshold: 25, trendThreshold: 75 },
      { enabled: false, bullishThreshold: 75, bearishThreshold: 25 },
      { enabled: false, bullishThreshold: 10, bearishThreshold: -5 },
      { enabled: false, confidenceThreshold: 0.6 },
      { enabled: false, volScaling: false, highVolThreshold: 75, lowVolThreshold: 25 });

    regimeCounts[regime]++;

    // Check if ADX blocks trend
    if (regime !== "trend") {
      const atrExpanding = row.atr_h4 > avgAtrH4 * config.expansionThreshold;
      const priceAboveRange = row.close > rangeHigh;
      const priceBelowRange = row.close < rangeLow;
      if (atrExpanding && (priceAboveRange || priceBelowRange)) {
        // Would be trend without ADX filter
        if (!isNaN(row.adx_h4) && row.adx_h4 <= 25) {
          adxBlockedTrend++;
          console.log(`  ADX blocked trend at ${ts}: ADX=${row.adx_h4.toFixed(1)}, price=${row.close}, rangeHigh=${rangeHigh.toFixed(1)}, rangeLow=${rangeLow.toFixed(1)}`);
        }
      }
    }
  }

  console.log(`\nJan 1 – Mar 16 analysis:`);
  console.log(`  Total session bars: ${totalSessionBars}`);
  console.log(`  Entry window pass: ${entryWindowPass}`);
  console.log(`  Regime counts: range=${regimeCounts.range}, trend=${regimeCounts.trend}, no_trade=${regimeCounts.no_trade}`);
  console.log(`  ADX blocked trend: ${adxBlockedTrend}`);
}

main().catch(e => { console.error(e); process.exit(1); });
