import type { Candle, EnrichedCandle, RegimeState } from "../shared/schema";

export function calcATR(candles: Candle[], period: number): number[] {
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

  const atrs: number[] = new Array(candles.length).fill(NaN);
  if (trs.length < period) return atrs;

  let sum = 0;
  for (let i = 0; i < period; i++) sum += trs[i];
  atrs[period - 1] = sum / period;
  for (let i = period; i < trs.length; i++) {
    atrs[i] = (atrs[i - 1] * (period - 1) + trs[i]) / period;
  }
  return atrs;
}

export function calcEMA(values: number[], period: number): number[] {
  const ema: number[] = new Array(values.length).fill(NaN);
  const k = 2 / (period + 1);

  let firstValid = -1;
  for (let i = 0; i < values.length; i++) {
    if (!isNaN(values[i])) { firstValid = i; break; }
  }
  if (firstValid === -1) return ema;

  let sum = 0;
  let count = 0;
  for (let i = firstValid; i < Math.min(firstValid + period, values.length); i++) {
    if (!isNaN(values[i])) { sum += values[i]; count++; }
  }
  if (count === 0) return ema;

  const seedIdx = firstValid + period - 1;
  if (seedIdx >= values.length) return ema;
  ema[seedIdx] = sum / count;

  for (let i = seedIdx + 1; i < values.length; i++) {
    const val = isNaN(values[i]) ? ema[i - 1] : values[i];
    ema[i] = val * k + ema[i - 1] * (1 - k);
  }
  return ema;
}

export function calcBBWidth(closes: number[], period: number): number[] {
  const widths: number[] = new Array(closes.length).fill(NaN);
  for (let i = period - 1; i < closes.length; i++) {
    const slice = closes.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    if (mean === 0) continue;
    const variance = slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / slice.length;
    const std = Math.sqrt(variance);
    widths[i] = (2 * std) / mean;
  }
  return widths;
}

export function addFeatures(
  h1: Candle[],
  h4: Candle[],
  daily: Candle[],
  atrPeriod: number,
  dailyEmaPeriod: number
): EnrichedCandle[] {
  const h1Atrs = calcATR(h1, atrPeriod);
  const h4Atrs = calcATR(h4, atrPeriod);
  const h4Closes = h4.map((c) => c.close);
  const h4BBWidths = calcBBWidth(h4Closes, 20);
  const dailyCloses = daily.map((c) => c.close);
  const dailyEmas = calcEMA(dailyCloses, dailyEmaPeriod);

  const enriched: EnrichedCandle[] = [];

  for (let i = 0; i < h1.length; i++) {
    const h1Time = new Date(h1[i].timestamp).getTime();

    let atrH4 = NaN;
    let bbWidthH4 = NaN;
    for (let j = h4.length - 1; j >= 0; j--) {
      if (new Date(h4[j].timestamp).getTime() <= h1Time) {
        atrH4 = h4Atrs[j];
        bbWidthH4 = h4BBWidths[j];
        break;
      }
    }

    let dailyClose = NaN;
    let emaDailyVal = NaN;
    for (let j = daily.length - 1; j >= 0; j--) {
      if (new Date(daily[j].timestamp).getTime() <= h1Time) {
        dailyClose = daily[j].close;
        emaDailyVal = dailyEmas[j];
        break;
      }
    }

    enriched.push({
      ...h1[i],
      atr_h1: h1Atrs[i],
      atr_h4: atrH4,
      ema_daily: emaDailyVal,
      daily_close: dailyClose,
      bb_width_h4: bbWidthH4,
    });
  }

  return enriched;
}

export function calcRSI(closes: number[], period: number): number[] {
  const rsi: number[] = new Array(closes.length).fill(NaN);
  if (closes.length < period + 1) return rsi;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) avgGain += change;
    else avgLoss += Math.abs(change);
  }
  avgGain /= period;
  avgLoss /= period;

  rsi[period] = (avgGain === 0 && avgLoss === 0) ? 50 : avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? Math.abs(change) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    rsi[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return rsi;
}

export function classifyRegime(
  row: EnrichedCandle,
  avgAtrH4: number,
  rangeHigh: number,
  rangeLow: number,
  compressionThreshold: number,
  expansionThreshold: number,
  midpointBandPct: number
): RegimeState {
  const price = row.close;
  const atrH4 = row.atr_h4;
  const bbWidth = row.bb_width_h4;
  const rangeWidth = rangeHigh - rangeLow;

  if (isNaN(atrH4) || isNaN(avgAtrH4) || avgAtrH4 <= 0 || rangeWidth <= 0) {
    return "no_trade";
  }

  const mid = (rangeHigh + rangeLow) / 2;
  const band = rangeWidth * midpointBandPct;
  const inMidpoint = price >= mid - band && price <= mid + band;

  const atrExpanding = atrH4 > avgAtrH4 * expansionThreshold;
  const priceAboveRange = price > rangeHigh;
  const priceBelowRange = price < rangeLow;

  if (atrExpanding && (priceAboveRange || priceBelowRange)) {
    return "trend";
  }

  if (inMidpoint) {
    return "no_trade";
  }

  const compressed = !isNaN(bbWidth) && bbWidth < compressionThreshold;
  const atrFlat = !atrExpanding;
  const priceInsideRange = price >= rangeLow && price <= rangeHigh;

  if (atrFlat && priceInsideRange && (compressed || atrH4 <= avgAtrH4)) {
    return "range";
  }

  return "no_trade";
}
