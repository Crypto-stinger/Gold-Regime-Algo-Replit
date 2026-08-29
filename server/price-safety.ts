/**
 * Defensive validation for broker-derived market data.
 *
 * A bad wire-scale decode can turn a real gold quote into a tiny number (for
 * example 1.17).  Positive-only checks are not enough: that quote is still
 * "valid" JavaScript, but it must never drive a live close, stop amendment,
 * P&L calculation, or persisted market report.
 */

const MAX_MARKET_VALUE = 1_000_000_000;
export const XAUUSD_PRICE_BAND = { min: 1000, max: 15000 };

export type OhlcLike = {
  open: unknown;
  high: unknown;
  low: unknown;
  close: unknown;
  volume?: unknown;
};

export function isFinitePositive(value: unknown): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && value > 0
    && value <= MAX_MARKET_VALUE;
}

export function isValidVolume(value: unknown): value is number {
  return isFinitePositive(value);
}

export function isWithinPriceBand(value: unknown, band: { min: number; max: number }): value is number {
  return isFinitePositive(value) && value >= band.min && value <= band.max;
}

/**
 * Accept a deliberately broad market move while rejecting a scale/unit error.
 * The reference comparison is only used when both prices should describe the
 * same instrument (such as a live quote vs its entry price).
 */
export function isPlausiblePrice(price: unknown, reference?: unknown): price is number {
  if (!isFinitePositive(price)) return false;
  if (reference === undefined || reference === null || !isFinitePositive(reference)) return true;

  const ratio = price / reference;
  return ratio >= 0.05 && ratio <= 20;
}

export function isValidOhlc(candle: OhlcLike | null | undefined): boolean {
  if (!candle) return false;
  const { open, high, low, close, volume } = candle;
  if (![open, high, low, close].every(isFinitePositive)) return false;
  if (Number(low) > Math.min(Number(open), Number(close))) return false;
  if (Number(high) < Math.max(Number(open), Number(close))) return false;
  if (Number(high) < Number(low)) return false;
  return volume === undefined || volume === null || (typeof volume === "number" && Number.isFinite(volume) && volume >= 0);
}

export function validOptionalPrice(value: unknown): number | undefined {
  return isFinitePositive(value) ? value : undefined;
}