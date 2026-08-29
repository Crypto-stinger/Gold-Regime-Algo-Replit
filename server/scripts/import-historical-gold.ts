// One-off DEV utility: bulk-imports historical XAUUSD candle CSVs into price_data.
// NOTE: CSV datetimes have no timezone and are interpreted as UTC on import
// (stored into the TIMESTAMPTZ column). If the source data is broker-local,
// day/hour boundaries will be shifted — revisit this assumption before reuse.
// Not wired into server boot or deploy; runs only via `tsx server/scripts/import-historical-gold.ts`.
import { readFileSync } from "fs";
import { resolve } from "path";
import { storage } from "../storage";
import type { Candle } from "../../shared/schema";

type FileSpec = { path: string; timeframe: string; label: string };

const FILES: FileSpec[] = [
  {
    path: "attached_assets/gold_import/XAUUSD1440.csv",
    timeframe: "1day",
    label: "Daily (1440m)",
  },
  {
    path: "attached_assets/gold_import/XAUUSD60.csv",
    timeframe: "1h",
    label: "Hourly (60m)",
  },
];

function num(raw: string | undefined): number {
  if (raw === undefined || raw.trim().length === 0) return NaN;
  return Number(raw);
}

function parseTimestamp(raw: string): string | null {
  const [datePart, timePart = "0:00"] = raw.trim().split(/\s+/);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return null;
  const paddedTime = timePart.padStart(5, "0");
  if (!/^\d{2}:\d{2}$/.test(paddedTime)) return null;
  return `${datePart}T${paddedTime}:00.000Z`;
}

function parseFile(spec: FileSpec): Candle[] {
  const abs = resolve(process.cwd(), spec.path);
  const text = readFileSync(abs, "utf-8");
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const candles: Candle[] = [];
  let skipped = 0;

  for (const line of lines) {
    const cols = line.split("\t");
    if (cols.length < 6) {
      skipped++;
      continue;
    }
    const ts = parseTimestamp(cols[0]);
    const open = num(cols[1]);
    const high = num(cols[2]);
    const low = num(cols[3]);
    const close = num(cols[4]);
    const volume = num(cols[5]);
    if (
      ts === null ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      skipped++;
      continue;
    }
    candles.push({
      timestamp: ts,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }

  if (skipped > 0) {
    console.log(`  [${spec.label}] skipped ${skipped} malformed line(s)`);
  }
  return candles;
}

async function main() {
  console.log("=== Historical Gold (XAUUSD) importer ===\n");

  for (const spec of FILES) {
    console.log(`Parsing ${spec.label} -> timeframe "${spec.timeframe}"`);
    const candles = parseFile(spec);
    if (candles.length === 0) {
      console.log(`  No valid rows found. Skipping.\n`);
      continue;
    }
    const first = candles[0];
    const last = candles[candles.length - 1];
    console.log(
      `  Parsed ${candles.length} bars | ${first.timestamp} ($${first.close}) -> ${last.timestamp} ($${last.close})`
    );

    const beforeCount = await storage.getCandleCount(spec.timeframe);
    const inserted = await storage.upsertCandles(spec.timeframe, candles);
    const afterCount = await storage.getCandleCount(spec.timeframe);
    const range = await storage.getCandleDateRange(spec.timeframe);

    console.log(
      `  Upserted ${inserted} new row(s). DB "${spec.timeframe}" now has ${afterCount} bars` +
        ` (${range?.from ?? "?"} -> ${range?.to ?? "?"}), was ${beforeCount}.\n`
    );
  }

  console.log("Done.");
  process.exit(0);
}

main().catch((err) => {
  console.error("Import failed:", err);
  process.exit(1);
});
