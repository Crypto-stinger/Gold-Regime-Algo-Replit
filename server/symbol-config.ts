// ─── Multi-symbol trading configuration ─────────────────────────────────────
//
// The live stack was built single-symbol (XAUUSD). This module is the ONE
// place that knows about tradable symbols beyond gold: broker lookup names,
// spot-scale calibration bands, and the point-based strategy params expressed
// in each symbol's NATIVE price units.
//
// ACTIVATION IS OPERATOR-ONLY: the active symbol comes from the TRADE_SYMBOL
// environment variable (default XAUUSD). Changing markets = set TRADE_SYMBOL
// + Republish. Nothing in the AI/scout/directive pipeline can switch symbols.
//
// Safety rails (loss-streak brake, daily loss caps, drawdown, safety gate)
// are PER ACCOUNT and unchanged — they live in the live trader / locked
// params and apply to whatever single symbol is active.
//
// NOTE on GBPUSD / US30 point params: validation is complete (Aug-2026
// out-of-sample backtest with real broker costs). The verdict is gold-only —
// neither GBPUSD nor US30 passed the rigorous OOS test. The values below are
// REFERENCE PLACEHOLDERS retained for infrastructure testing only. Do NOT
// activate either market with these numbers; a full re-validation with fresh
// real-cost data is required before any money follows them.

export interface SymbolProfile {
  /** Canonical broker symbol name (exact match tried first). */
  name: string;
  /** Alternate broker spellings tried in order. */
  aliases: string[];
  /**
   * Plausible spot-price band in native units. Used ONLY to auto-calibrate
   * the raw spot wire scale (see ctrader-api handleSpotEvent) — the same
   * mechanism that calibrated gold, generalized. NOT a trading limit.
   */
  priceBand: { min: number; max: number };
  /**
   * Point-based strategy params in NATIVE price units. Overrides the flat
   * locked params at runtime when this symbol is active. XAUUSD is empty:
   * the locked params ARE gold-native and remain the single source of truth
   * for gold (so existing tuning/backtests are untouched).
   */
  pointParamOverrides: Record<string, number>;
  /** "Let it run" far-TP distance for the runner leg, native units. */
  runnerFarTpPoints: number;
  /** Minimum SL distance sanity bound, native units (gold used 0.5). */
  minStopDistance: number;
  /** Max spread as a fraction of price before entries are blocked. */
  maxSpreadFrac: number;
  /**
   * Whether this symbol has passed rigorous out-of-sample validation with
   * real broker costs. false = infrastructure/reference profile only; the
   * live trader refuses to start (assertSymbolValidated throws) until this
   * is true. Only set true when a full re-validation with fresh real-cost
   * data supports it — never flip based on in-sample or exploratory results.
   */
  validated: boolean;
}

const PROFILES: Record<string, SymbolProfile> = {
  XAUUSD: {
    name: "XAUUSD",
    aliases: ["XAU/USD"],
    priceBand: { min: 1000, max: 15000 },
    pointParamOverrides: {}, // locked params are already gold-native
    runnerFarTpPoints: 100,
    minStopDistance: 0.5,
    maxSpreadFrac: 0.001, // 0.10% — the historical gold gate
    validated: true,       // Aug-2026 OOS backtest: gold is the only passing market
  },
  GBPUSD: {
    name: "GBPUSD",
    aliases: ["GBP/USD"],
    priceBand: { min: 0.5, max: 3 },
    // REFERENCE ONLY — Aug-2026 OOS validation: gold-only verdict; GBPUSD did
    // not pass. These are rough pip-scale translations of gold's defaults
    // (1 gold pt ≈ 3 GBPUSD pips). Do not use in live trading without a full
    // re-validation with real London-hours broker costs.
    pointParamOverrides: {
      retestBuffer: 0.0036,
      srTargetPoints: 0.003,
      srLevelTolerancePoints: 0.0012,
      srZonePoints: 0.0009,
      srStopBufferPoints: 0.0009,
      srBreakoutBufferPoints: 0.0006,
      srTp1Points: 0.003,
      srBeAfterTp1Points: 0,
      spreadPoints: 0.0002,
      slippagePoints: 0.0001,
    },
    runnerFarTpPoints: 0.03,
    minStopDistance: 0.0005,
    maxSpreadFrac: 0.0003, // 0.03% ≈ 3.8 pips at 1.27 — generous cap
    validated: false,       // Aug-2026 OOS validation: gold-only verdict; re-validate before activating
  },
  US30: {
    name: "US30",
    aliases: ["US30.cash", "DJ30", "DOW30", "USA30", "US30Cash"],
    priceBand: { min: 5000, max: 100000 },
    // REFERENCE ONLY — Aug-2026 OOS validation: gold-only verdict; US30 did
    // not pass. These are rough index-point translations of gold's defaults
    // (~10× scale). Do not use in live trading without a full re-validation
    // with real broker costs (commission-rate conversion is only exact for
    // USD-notional symbols; refuse rather than guess for index CFDs).
    pointParamOverrides: {
      retestBuffer: 120,
      srTargetPoints: 100,
      srLevelTolerancePoints: 40,
      srZonePoints: 30,
      srStopBufferPoints: 30,
      srBreakoutBufferPoints: 20,
      srTp1Points: 100,
      srBeAfterTp1Points: 0,
      spreadPoints: 3,
      slippagePoints: 1,
    },
    runnerFarTpPoints: 1000,
    minStopDistance: 5,
    maxSpreadFrac: 0.0003,
    validated: false,  // Aug-2026 OOS validation: gold-only verdict; re-validate before activating
  },
};

export const DEFAULT_TRADE_SYMBOL = "XAUUSD";

/**
 * Throws a descriptive error if the given profile is not validated for live
 * trading. Call this in every live execution path that must not fire with
 * reference-only (unvalidated) params.
 *
 * To clear the guard for a market: (1) complete a full out-of-sample
 * re-validation with real broker costs, (2) replace the reference values in
 * the profile's pointParamOverrides with the validated numbers, and (3) flip
 * validated to true. All three steps must happen together.
 */
export function assertSymbolValidated(profile: SymbolProfile): void {
  if (!profile.validated) {
    throw new Error(
      `[symbol-config] "${profile.name}" is not validated for live trading. ` +
      `Aug-2026 out-of-sample backtest verdict: gold-only. ` +
      `Complete a full re-validation with real broker costs, update the ` +
      `pointParamOverrides with the verified numbers, then set validated=true. ` +
      `To trade gold, set TRADE_SYMBOL=XAUUSD (or unset it).`
    );
  }
}

export function listKnownSymbols(): string[] {
  return Object.keys(PROFILES);
}

export function getSymbolProfile(name: string): SymbolProfile | null {
  return PROFILES[name?.toUpperCase()?.trim()] ?? null;
}

let warnedUnknown = "";

/**
 * The operator-configured active trade symbol. Reads TRADE_SYMBOL; anything
 * unknown falls back to XAUUSD LOUDLY (a typo must never silently trade an
 * unintended market — gold is the safe default).
 */
export function getActiveTradeSymbol(): string {
  const raw = (process.env.TRADE_SYMBOL || DEFAULT_TRADE_SYMBOL).toUpperCase().trim();
  if (PROFILES[raw]) return raw;
  if (warnedUnknown !== raw) {
    warnedUnknown = raw;
    console.error(
      `[symbol-config] TRADE_SYMBOL="${raw}" is not a configured symbol (known: ${listKnownSymbols().join(", ")}). ` +
      `Falling back to ${DEFAULT_TRADE_SYMBOL}. Add a profile before activating a new market.`
    );
  }
  return DEFAULT_TRADE_SYMBOL;
}

export function getActiveSymbolProfile(): SymbolProfile {
  return PROFILES[getActiveTradeSymbol()];
}

/**
 * Layer the active symbol's native-unit point params over the flat locked
 * params. For XAUUSD this is an identity copy — gold behavior is unchanged.
 * Overrides are point-based keys ONLY; risk/safety keys (riskPerTradePct,
 * maxDailyLossPct, maxConsecutiveLosses, ...) are never touched, so the
 * account-level rails stay shared across symbols.
 */
export function applySymbolParamOverrides(
  params: Record<string, any>,
  profile: SymbolProfile
): Record<string, any> {
  const merged = { ...params };
  for (const [k, v] of Object.entries(profile.pointParamOverrides)) {
    merged[k] = v;
  }
  return merged;
}

/**
 * Quantize a raw volume (cTrader centi-units) to the broker's real min/step
 * volume for the symbol. Falls back to gold's historical 100/100
 * (0.01-lot) grid when broker metadata is unavailable.
 */
export function quantizeVolume(rawCentiUnits: number, minVolume?: number, stepVolume?: number): number {
  const min = minVolume && minVolume > 0 ? minVolume : 100;
  const step = stepVolume && stepVolume > 0 ? stepVolume : 100;
  if (!isFinite(rawCentiUnits) || rawCentiUnits <= 0) return min;
  const stepped = Math.floor(rawCentiUnits / step) * step;
  return Math.max(min, stepped);
}

/** Human-readable lots for a centi-unit volume given the broker lotSize (centi-units per lot). */
export function volumeToLots(volumeCentiUnits: number, lotSizeCentiUnits?: number): number {
  const lot = lotSizeCentiUnits && lotSizeCentiUnits > 0 ? lotSizeCentiUnits : 10000;
  return volumeCentiUnits / lot;
}
