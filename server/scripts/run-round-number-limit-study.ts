/**
 * Reproducible, isolated round-number limit A/B study.
 *
 * Input files are deliberately explicit exports rather than live-trader
 * dependencies: the comparison must not query, alter, or promote V16 state.
 *
 * Usage:
 *   npm run research:round-number-limit -- --signals research/signals.json --candles research/xauusd-m5.json --out research/round-limit-report.json
 *
 * signals.json: RoundLimitBaseline[]
 * candles.json: RoundLimitCandle[] (timestamp, open, high, low, close)
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  ROUND_NUMBER_LIMIT_CONFIG,
  compareRoundNumberEntries,
  type RoundLimitBaseline,
  type RoundLimitCandle,
} from "../round-number-limit";

function readArgument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function assertArray(value: unknown, name: string): asserts value is unknown[] {
  if (!Array.isArray(value)) throw new Error(`${name} must be a JSON array.`);
}

function asBaseline(value: any): RoundLimitBaseline {
  if (!value || typeof value !== "object") throw new Error("Each signal must be an object.");
  if (!["buy", "sell"].includes(value.side)) throw new Error(`Invalid signal side at ${value.signalAt}.`);
  for (const key of ["marketPrice", "stopLoss", "takeProfit"]) {
    if (!Number.isFinite(value[key])) throw new Error(`Signal ${value.signalAt} has invalid ${key}.`);
  }
  if (!Number.isFinite(Date.parse(value.signalAt))) throw new Error("Signal must carry an ISO signalAt timestamp.");
  return value as RoundLimitBaseline;
}

function asCandle(value: any): RoundLimitCandle {
  if (!value || typeof value !== "object") throw new Error("Each candle must be an object.");
  for (const key of ["open", "high", "low", "close"]) {
    if (!Number.isFinite(value[key])) throw new Error(`Candle ${value.timestamp} has invalid ${key}.`);
  }
  if (!Number.isFinite(Date.parse(value.timestamp))) throw new Error("Candle must carry an ISO timestamp.");
  return value as RoundLimitCandle;
}

async function main() {
  const signalsPath = readArgument("--signals");
  const candlesPath = readArgument("--candles");
  const outputPath = readArgument("--out");
  if (!signalsPath || !candlesPath) {
    throw new Error("Usage: --signals <signals.json> --candles <candles.json> [--out <report.json>]");
  }

  const rawSignals = JSON.parse(await fs.readFile(signalsPath, "utf8"));
  const rawCandles = JSON.parse(await fs.readFile(candlesPath, "utf8"));
  assertArray(rawSignals, "signals");
  assertArray(rawCandles, "candles");

  const signals = rawSignals.map(asBaseline).sort((a, b) => Date.parse(a.signalAt) - Date.parse(b.signalAt));
  const candles = rawCandles.map(asCandle).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const endBySignal = new Map(signals.map((signal) => [
    signal.signalAt,
    Date.parse(signal.signalAt) + ROUND_NUMBER_LIMIT_CONFIG.observationMs,
  ]));

  const report = {
    generatedAt: new Date().toISOString(),
    study: "round-number-limit-gold",
    data: {
      signalsPath: path.resolve(signalsPath),
      candlesPath: path.resolve(candlesPath),
      signals: signals.length,
      candles: candles.length,
    },
    // Report the frozen assumption set at the top level so future reruns
    // cannot silently claim results under changed execution assumptions.
    assumptions: ROUND_NUMBER_LIMIT_CONFIG,
    comparison: compareRoundNumberEntries(
      signals,
      (signal) => {
        const start = Date.parse(signal.signalAt);
        const end = endBySignal.get(signal.signalAt)!;
        return candles.filter((candle) => {
          const at = Date.parse(candle.timestamp);
          return at >= start && at <= end;
        });
      },
      ROUND_NUMBER_LIMIT_CONFIG,
    ),
  };

  const rendered = `${JSON.stringify(report, null, 2)}\n`;
  if (outputPath) {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, rendered, "utf8");
    console.log(`Round-limit study report written to ${outputPath}`);
  } else {
    process.stdout.write(rendered);
  }
}

main().catch((error) => {
  console.error(`[round-number-limit-study] ${error.message}`);
  process.exit(1);
});