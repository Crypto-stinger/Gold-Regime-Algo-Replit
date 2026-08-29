// Unit-correct execution-cost model for the multi-market edge validation.
//
// Converts REAL broker figures (live-sampled spread, cTrader symbol details:
// per-side commission with minimums, contract size, swap financing) into a
// single ROUND-TRIP cost in QUOTE-PRICE UNITS per unit of base — the unit the
// S/R backtest engine understands.
//
// How the engine consumes it: `sr-backtest.ts` models execution costs as an
// entry-price offset (`spreadPoints`, charged once per trade on full size)
// plus `slippagePoints`. The schema's `commissionPerLot` field is NOT read by
// the SR engine, so commission/financing MUST be folded into the price offset.
// Because every symbol here is USD-quoted, "USD per unit of base" and
// "quote-price units" are the same number, making the fold exact (not an
// approximation) for the full-size entry leg.

export interface SymbolCostInputs {
  /** Median live bid/ask spread, in price units (raw/1e5 decode). */
  medianSpreadPriceUnits: number;
  /** Current mid price of the symbol (quote = USD). */
  midPrice: number;
  /** cTrader ProtoOASymbol.lotSize: contract size × 100 (units per lot × 100). */
  lotSizeRaw: number | null;
  /** cTrader preciseTradingCommissionRate: USD per 1M USD notional per side, × 1e8. */
  preciseTradingCommissionRate: number | null;
  /** cTrader preciseMinCommission: minimum USD per side per lot, × 1e8. */
  preciseMinCommission: number | null;
  /** cTrader swapLong/swapShort: pips per lot per night (negative = charge). */
  swapLong: number | null;
  swapShort: number | null;
  /** ProtoOASymbol.pipPosition — pip = 10^-pipPosition price units. */
  pipPosition: number | null;
  /**
   * TRUE only when the symbol's notional is measured in USD (USD-quoted FX
   * pair or USD-quoted metal), which is the ONLY case where cTrader's
   * USD_PER_MILLION_USD commission rate converts exactly to quote-price
   * units. For index CFDs and non-USD quotes the conversion is broker- and
   * contract-specific: the model REFUSES to guess (throws) if the broker
   * reports a nonzero commission for such a symbol.
   */
  usdNotionalCommission: boolean;
  /** Fraction of trades expected to hold one night (financing weight). */
  overnightHoldFraction?: number;
}

export interface RoundTripCost {
  spread: number;        // price units, charged once round-trip
  slippage: number;      // execution slippage allowance (spread/3), once
  commissionRT: number;  // price units per base unit, both sides
  financing: number;     // expected per-trade financing, price units
  total: number;
  notes: string[];
}

/**
 * Map the model's ROUND-TRIP total onto the S/R engine so it is debited from
 * realized P&L EXACTLY ONCE per unit traded: the whole total goes into the
 * engine's `costPerUnitRT` cash debit (charged proportionally at partials and
 * the final exit). `spreadPoints`/`slippagePoints` MUST stay 0 — they shift
 * the entry price, and since the engine derives stop/target FROM the shifted
 * entry, an offset alone never reduces a target-winner's per-unit P&L.
 * Single source of truth for the mapping; validation script and pipeline
 * test both use it.
 */
export function toEngineCostParams(totalPriceUnits: number, scale: number): { spreadPoints: number; slippagePoints: number; costPerUnitRT: number } {
  return { spreadPoints: 0, slippagePoints: 0, costPerUnitRT: totalPriceUnits * scale };
}

/** Units of base currency per lot (e.g. 100000 for FX, 1 for US30 CFD). */
export function contractSizeUnits(lotSizeRaw: number | null): number | null {
  if (lotSizeRaw == null || lotSizeRaw <= 0) return null;
  return lotSizeRaw / 100;
}

/**
 * Round-trip commission in price units per unit of base.
 * rate is USD per $1M notional per side ×1e8; minimum is USD per side ×1e8,
 * applied per lot (the broker charges at least the minimum per side per lot).
 */
export function commissionRoundTripPriceUnits(
  midPrice: number,
  preciseTradingCommissionRate: number | null,
  preciseMinCommission: number | null,
  lotSizeRaw: number | null,
  usdNotionalCommission = true,
): { value: number; note: string } {
  const rate = preciseTradingCommissionRate ?? 0;
  if (rate <= 0 && !(preciseMinCommission && preciseMinCommission > 0)) {
    return { value: 0, note: "spread-only (broker reports zero commission)" };
  }
  if (!usdNotionalCommission) {
    // Refuse to guess a cross-asset conversion — fail loud, never silently
    // understate costs on a market whose verdict money could follow.
    throw new Error(
      "commission conversion only defined for USD-notional symbols; " +
      "broker reports a nonzero commission for a non-USD-notional symbol — " +
      "add its contract-specific conversion before validating it");
  }
  const usdPerMillionPerSide = rate / 1e8;
  // USD per unit of base per side: notional per unit = midPrice USD.
  let perUnitPerSide = midPrice * (usdPerMillionPerSide / 1e6);
  let note = `$${usdPerMillionPerSide.toFixed(2)}/M/side`;
  const contract = contractSizeUnits(lotSizeRaw);
  const minUsdPerSide = (preciseMinCommission ?? 0) / 1e8;
  if (contract && minUsdPerSide > 0) {
    const perLotPerSide = perUnitPerSide * contract;
    if (perLotPerSide < minUsdPerSide) {
      perUnitPerSide = minUsdPerSide / contract;
      note += ` (min $${minUsdPerSide.toFixed(2)}/side/lot applied)`;
    }
  }
  return { value: perUnitPerSide * 2, note };
}

/** Expected per-trade financing cost in price units (worse of long/short swap). */
export function financingPriceUnits(
  swapLong: number | null,
  swapShort: number | null,
  pipPosition: number | null,
  overnightHoldFraction: number,
): { value: number; note: string } {
  const worst = Math.min(swapLong ?? 0, swapShort ?? 0); // most negative = biggest charge
  if (worst >= 0 || pipPosition == null) return { value: 0, note: "no financing charge modeled" };
  const pip = Math.pow(10, -pipPosition);
  const perNight = Math.abs(worst) * pip;
  const value = perNight * overnightHoldFraction;
  return { value, note: `${Math.abs(worst)} pips/night worst side × ${overnightHoldFraction} overnight-hold weight` };
}

export function computeRoundTripCost(inp: SymbolCostInputs): RoundTripCost {
  if (!(inp.medianSpreadPriceUnits > 0)) throw new Error("spread must be > 0");
  if (!(inp.midPrice > 0)) throw new Error("midPrice must be > 0");
  const holdFrac = inp.overnightHoldFraction ?? 0.3;
  const comm = commissionRoundTripPriceUnits(
    inp.midPrice, inp.preciseTradingCommissionRate, inp.preciseMinCommission, inp.lotSizeRaw,
    inp.usdNotionalCommission);
  const fin = financingPriceUnits(inp.swapLong, inp.swapShort, inp.pipPosition, holdFrac);
  const slippage = inp.medianSpreadPriceUnits / 3; // execution slippage allowance
  const total = inp.medianSpreadPriceUnits + slippage + comm.value + fin.value;
  return {
    spread: inp.medianSpreadPriceUnits,
    slippage,
    commissionRT: comm.value,
    financing: fin.value,
    total,
    notes: [comm.note, fin.note],
  };
}
