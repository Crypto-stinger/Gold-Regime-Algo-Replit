/**
 * Pure helpers for the Gold gamma proxy study.
 *
 * CME Gold options are not the same instrument as a cTrader XAUUSD CFD.
 * These helpers make that gap explicit: every level must identify a dated GC
 * contract, expiry, strike, source, and availability timestamp before it can
 * be mapped to the contemporaneous XAUUSD price scale. Nothing here is used
 * by the live trader or demo-experiment runners.
 */
import type { Candle, Trade } from "../shared/schema";

export const GAMMA_LEVEL_TYPES = [
  "call_wall", "put_wall", "gamma_flip", "zero_gamma", "support", "resistance",
] as const;
export type GammaLevelType = typeof GAMMA_LEVEL_TYPES[number];

export type GammaLevelObservation = {
  snapshotId: string;
  observedAt: string;
  availableAt: string;
  source: string;
  sourceUrl: string;
  contract: string;
  expiry: string;
  strike: number;
  levelType: GammaLevelType;
  levelPriceGc: number;
  gcReferencePrice: number;
  xauReferencePrice: number;
  gammaSign: "positive" | "negative" | "unknown";
  notes?: string;
};

export type AlignedGammaLevel = GammaLevelObservation & {
  levelPriceXau: number;
};

export type GammaParseResult = {
  observations: GammaLevelObservation[];
  errors: string[];
};

export type GammaRegime = "range" | "trend" | "unclassified";

export type StudyTradeSummary = {
  sampleSize: number;
  pnl: number;
  profitFactor: number;
  maxDrawdown: number;
  winRate: number;
};

function csvRow(line: string): string[] {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === "\"") {
      if (quoted && line[i + 1] === "\"") {
        value += "\"";
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      values.push(value.trim());
      value = "";
    } else {
      value += char;
    }
  }
  values.push(value.trim());
  return values;
}

function validUtcTimestamp(value: string): boolean {
  // A calendar date or local-time value is not enough to establish when a
  // level was knowable. Require a clock time and an explicit UTC "Z" suffix;
  // accepting Date.parse's friendly date-only/local formats would leak data.
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/.test(value)
    && Number.isFinite(new Date(value).getTime());
}

function required(row: Record<string, string>, key: string): string {
  const value = row[key]?.trim();
  if (!value) throw new Error(`missing ${key}`);
  return value;
}

function numberField(row: Record<string, string>, key: string): number {
  const value = Number(required(row, key));
  if (!Number.isFinite(value) || value <= 0) throw new Error(`invalid ${key}`);
  return value;
}

/**
 * Parse the deliberately strict study CSV. A vendor screenshot, a date-only
 * post, a continuous GC chart, or an undated "wall" is rejected instead of
 * quietly being treated as historical evidence.
 */
export function parseGammaObservationsCsv(text: string): GammaParseResult {
  const rows = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  if (rows.length === 0) return { observations: [], errors: [] };
  const headers = csvRow(rows[0]).map(header => header.trim().toLowerCase());
  const expected = [
    "snapshot_id", "observed_at", "available_at", "source", "source_url",
    "contract", "expiry", "strike", "level_type", "level_price_gc",
    "gc_reference_price", "xau_reference_price", "gamma_sign",
  ];
  const missing = expected.filter(header => !headers.includes(header));
  if (missing.length > 0) {
    return { observations: [], errors: [`CSV header missing: ${missing.join(", ")}`] };
  }

  const observations: GammaLevelObservation[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const invalidSnapshotIds = new Set<string>();
  for (let index = 1; index < rows.length; index++) {
    let snapshotId = "";
    try {
      const cells = csvRow(rows[index]);
      const row = Object.fromEntries(headers.map((header, cell) => [header, cells[cell] ?? ""]));
      snapshotId = row.snapshot_id?.trim() ?? "";
      const observedAt = required(row, "observed_at");
      const availableAt = required(row, "available_at");
      if (!validUtcTimestamp(observedAt) || !validUtcTimestamp(availableAt)) {
        throw new Error("observed_at and available_at must be ISO-8601 UTC timestamps with a clock time and Z suffix");
      }
      if (new Date(availableAt).getTime() < new Date(observedAt).getTime()) {
        throw new Error("available_at precedes observed_at");
      }
      const contract = required(row, "contract").toUpperCase();
      // Individual, dated GC contract only. Continuous/back-adjusted symbols
      // erase the roll basis and cannot support a clean XAUUSD alignment.
      if (!/^GC[FGHJKMNQUVXZ]\d{1,2}$/.test(contract)) {
        throw new Error("contract must be a dated GC future (for example GCZ6)");
      }
      const expiry = required(row, "expiry");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) throw new Error("expiry must be YYYY-MM-DD");
      const levelType = required(row, "level_type").toLowerCase() as GammaLevelType;
      if (!(GAMMA_LEVEL_TYPES as readonly string[]).includes(levelType)) throw new Error(`unsupported level_type ${levelType}`);
      const gammaSign = required(row, "gamma_sign").toLowerCase();
      if (!["positive", "negative", "unknown"].includes(gammaSign)) throw new Error("gamma_sign must be positive, negative, or unknown");

      const observation: GammaLevelObservation = {
        snapshotId: required(row, "snapshot_id"),
        observedAt: new Date(observedAt).toISOString(),
        availableAt: new Date(availableAt).toISOString(),
        source: required(row, "source"),
        sourceUrl: required(row, "source_url"),
        contract,
        expiry,
        strike: numberField(row, "strike"),
        levelType,
        levelPriceGc: numberField(row, "level_price_gc"),
        gcReferencePrice: numberField(row, "gc_reference_price"),
        xauReferencePrice: numberField(row, "xau_reference_price"),
        gammaSign: gammaSign as GammaLevelObservation["gammaSign"],
        notes: row.notes || undefined,
      };
      const key = `${observation.snapshotId}|${observation.contract}|${observation.expiry}|${observation.strike}|${observation.levelType}`;
      if (seen.has(key)) throw new Error("duplicate snapshot/contract/expiry/strike/level_type");
      seen.add(key);
      observations.push(observation);
    } catch (error: any) {
      errors.push(`row ${index + 1}: ${error.message}`);
      if (snapshotId) invalidSnapshotIds.add(snapshotId);
    }
  }

  // A snapshot is an indivisible option surface. It cannot mix availability
  // times, contracts, or provenance across its rows; if any row in it fails,
  // discard the entire snapshot instead of letting a partial surface through.
  const grouped = new Map<string, GammaLevelObservation[]>();
  for (const observation of observations) {
    const rowsForSnapshot = grouped.get(observation.snapshotId) ?? [];
    rowsForSnapshot.push(observation);
    grouped.set(observation.snapshotId, rowsForSnapshot);
  }
  for (const [snapshot, snapshotRows] of grouped) {
    const first = snapshotRows[0];
    const mismatched = snapshotRows.some(row =>
      row.observedAt !== first.observedAt ||
      row.availableAt !== first.availableAt ||
      row.source !== first.source ||
      row.sourceUrl !== first.sourceUrl ||
      row.contract !== first.contract,
    );
    if (mismatched) {
      errors.push(`snapshot ${snapshot}: rows must share observed_at, available_at, source, source_url, and contract`);
      invalidSnapshotIds.add(snapshot);
    }
  }
  return {
    observations: observations.filter(observation => !invalidSnapshotIds.has(observation.snapshotId)),
    errors,
  };
}

/**
 * Convert a GC strike/level to an XAUUSD level using the two instruments'
 * recorded contemporaneous reference prices. Both are USD per troy ounce, so
 * an additive basis preserves a dollar move one-for-one without pretending
 * that the futures and CFD are identical.
 */
export function alignGammaLevels(observations: GammaLevelObservation[]): AlignedGammaLevel[] {
  return observations.map(level => ({
    ...level,
    levelPriceXau: +(level.xauReferencePrice + (level.levelPriceGc - level.gcReferencePrice)).toFixed(2),
  }));
}

/**
 * Return only one complete snapshot: the latest one that was actually
 * available at `at`. Never carry a dated daily gamma snapshot indefinitely.
 */
export function activeGammaLevels(
  levels: AlignedGammaLevel[],
  at: string | Date,
  maxAgeHours = 36,
): AlignedGammaLevel[] {
  const atMs = new Date(at).getTime();
  if (!Number.isFinite(atMs)) return [];
  const available = levels.filter(level => new Date(level.availableAt).getTime() <= atMs);
  if (available.length === 0) return [];
  const latestMs = Math.max(...available.map(level => new Date(level.availableAt).getTime()));
  if (atMs - latestMs > maxAgeHours * 60 * 60 * 1000) return [];
  const latest = available.filter(level => new Date(level.availableAt).getTime() === latestMs);
  const snapshotIds = new Set(latest.map(level => level.snapshotId));
  // A same-minute export from two vendors (or an accidental duplicate export)
  // has no defensible precedence. Fail closed rather than blend incompatible
  // option surfaces and call the result one "complete" snapshot.
  if (snapshotIds.size !== 1) return [];
  return latest;
}

export function expectedReaction(levelType: GammaLevelType): "support" | "resistance" | null {
  if (levelType === "put_wall" || levelType === "support") return "support";
  if (levelType === "call_wall" || levelType === "resistance") return "resistance";
  return null; // gamma flips/zero-gamma are measured, never used as a filter
}

export function gammaFilterDecision(
  side: "buy" | "sell",
  entryPrice: number,
  levels: AlignedGammaLevel[],
  proximityPoints = 3,
): { blocked: boolean; level?: AlignedGammaLevel; reason?: string } {
  const nearby = levels
    .filter(level => Math.abs(entryPrice - level.levelPriceXau) <= proximityPoints)
    .sort((a, b) => Math.abs(entryPrice - a.levelPriceXau) - Math.abs(entryPrice - b.levelPriceXau));
  for (const level of nearby) {
    const behavior = expectedReaction(level.levelType);
    if ((side === "buy" && behavior === "resistance") || (side === "sell" && behavior === "support")) {
      return {
        blocked: true,
        level,
        reason: `gamma_${behavior}_${level.levelType}_${level.levelPriceXau.toFixed(2)}`,
      };
    }
  }
  return { blocked: false };
}

/** Classify only from bars completed before the entry time (no future leakage). */
export function classifyPreEntryRegime(
  candles: Candle[],
  entryTime: string,
  lookbackBars = 8,
  trendEfficiencyThreshold = 0.65,
): GammaRegime {
  const entryMs = new Date(entryTime).getTime();
  const lastBefore = candles.findIndex(candle => new Date(candle.timestamp).getTime() >= entryMs) - 1;
  if (lastBefore < lookbackBars) return "unclassified";
  const window = candles.slice(lastBefore - lookbackBars, lastBefore + 1);
  const net = Math.abs(window[window.length - 1].close - window[0].close);
  let path = 0;
  for (let i = 1; i < window.length; i++) path += Math.abs(window[i].close - window[i - 1].close);
  if (path <= 0) return "unclassified";
  return net / path >= trendEfficiencyThreshold ? "trend" : "range";
}

export function summarizeStudyTrades(trades: Pick<Trade, "pnl">[]): StudyTradeSummary {
  const pnl = trades.reduce((sum, trade) => sum + Number(trade.pnl || 0), 0);
  const wins = trades.filter(trade => trade.pnl > 0);
  const losses = trades.filter(trade => trade.pnl <= 0);
  const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const trade of trades) {
    equity += trade.pnl;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }
  return {
    sampleSize: trades.length,
    pnl: +pnl.toFixed(2),
    profitFactor: grossLoss > 0 ? +(grossWin / grossLoss).toFixed(2) : grossWin > 0 ? 999 : 0,
    maxDrawdown: +maxDrawdown.toFixed(2),
    winRate: trades.length > 0 ? +(wins.length / trades.length * 100).toFixed(1) : 0,
  };
}

export function levelsNearPrice(levels: AlignedGammaLevel[], price: number, proximityPoints = 3): AlignedGammaLevel[] {
  return levels.filter(level => Math.abs(price - level.levelPriceXau) <= proximityPoints);
}

export function distinctGammaSnapshotCount(levels: Pick<AlignedGammaLevel, "snapshotId">[]): number {
  return new Set(levels.map(level => level.snapshotId)).size;
}