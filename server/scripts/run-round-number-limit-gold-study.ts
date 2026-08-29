/**
 * Frozen, reproducible screen of round-number Gold limits over imported XAUUSD
 * hourly history. This is a research proxy, deliberately separate from V16:
 * it never imports locked parameters, connects to cTrader, or alters a strategy.
 *
 * Signal population (frozen before execution):
 * - Source: attached_assets/gold_import/XAUUSD60.csv (tab-delimited UTC H1 bars)
 * - Out-of-sample window: 2023-01-01 through 2024-09-01 UTC
 * - A directional proxy signal occurs at an H1 close during 07:00–21:00 UTC
 *   when 3-hour close-to-close momentum is at least $12 in either direction.
 * - One non-overlapping signal is retained per four-hour observation window.
 * - Baseline geometry: $20 protective stop and $30 target (1.5R).
 *
 * The report must never be interpreted as a V16 backtest or a promotion gate.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ROUND_NUMBER_LIMIT_CONFIG,
  compareRoundNumberEntries,
  type RoundLimitBaseline,
  type RoundLimitCandle,
  type ReplayTradeOutcome,
} from "../round-number-limit";

const SOURCE = "attached_assets/gold_import/XAUUSD60.csv";
const START = Date.parse("2023-01-01T00:00:00.000Z");
const END = Date.parse("2024-09-01T00:00:00.000Z");
const MOMENTUM_LOOKBACK_BARS = 3;
const MOMENTUM_THRESHOLD = 12;
const STOP_DISTANCE = 20;
const TARGET_DISTANCE = 30;
const NON_OVERLAP_MS = ROUND_NUMBER_LIMIT_CONFIG.observationMs;

function summarize(records: ReplayTradeOutcome[]) {
  const filled = records.filter((record) => record.status === "filled" || record.status === "stopped" || record.status === "target");
  const candidates = records.filter((record) => record.status !== "no_signal");
  return {
    signals: records.length,
    candidates: candidates.length,
    filled: filled.length,
    noSignal: records.filter((record) => record.status === "no_signal").length,
    noFill: records.filter((record) => record.noFill).length,
    missedTrades: records.filter((record) => record.missedTrade).length,
    fillRateAmongCandidates: candidates.length ? Number((filled.length * 100 / candidates.length).toFixed(2)) : 0,
    totalNetResultPerUnit: Number(records.reduce((total, record) => total + record.netResultPerUnit, 0).toFixed(2)),
  };
}

function segment(records: ReplayTradeOutcome[], key: "distance" | "roundClass" | "session" | "regime" | "btcContext") {
  const groups = new Map<string, ReplayTradeOutcome[]>();
  for (const record of records) {
    let value: string;
    if (key === "distance") {
      value = record.distanceFromMarket == null ? "no_round_candidate" : record.distanceFromMarket <= 25 ? "0-25 USD" : "25-50 USD";
    } else if (key === "roundClass") {
      value = record.roundLevel == null ? "no_round_candidate" : record.roundLevel % 1000 === 0 ? `declared_major_${record.roundLevel}` : "standard_100_USD_grid";
    } else if (key === "btcContext") {
      value = record.btcContext ? "timestamped_context_present" : "no_btc_context";
    } else {
      value = record[key] || "unspecified";
    }
    groups.set(value, [...(groups.get(value) || []), record]);
  }
  return Object.fromEntries([...groups.entries()].map(([name, values]) => [name, summarize(values)]));
}

function parseSource(text: string): RoundLimitCandle[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const [stamp, open, high, low, close, volume] = line.split("\t");
    const timestamp = stamp ? `${stamp.replace(" ", "T")}:00.000Z` : "";
    const values = [open, high, low, close].map(Number);
    if (!Number.isFinite(Date.parse(timestamp)) || values.some((value) => !Number.isFinite(value))) return [];
    return [{ timestamp, open: values[0], high: values[1], low: values[2], close: values[3], volume: Number(volume) || 0 }];
  });
}

function buildBaselines(candles: RoundLimitCandle[]): RoundLimitBaseline[] {
  const signals: RoundLimitBaseline[] = [];
  let lastSignalAt = -Infinity;
  for (let index = MOMENTUM_LOOKBACK_BARS; index < candles.length; index++) {
    const candle = candles[index];
    const signalAt = Date.parse(candle.timestamp) + 60 * 60_000;
    const date = new Date(signalAt);
    const hour = date.getUTCHours();
    if (signalAt < START || signalAt >= END || date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    if (hour < ROUND_NUMBER_LIMIT_CONFIG.sessionUtc.startHour || hour >= ROUND_NUMBER_LIMIT_CONFIG.sessionUtc.endHour) continue;
    if (signalAt - lastSignalAt < NON_OVERLAP_MS) continue;
    const momentum = candle.close - candles[index - MOMENTUM_LOOKBACK_BARS].close;
    if (Math.abs(momentum) < MOMENTUM_THRESHOLD) continue;
    const side = momentum > 0 ? "buy" : "sell";
    signals.push({
      signalAt: new Date(signalAt).toISOString(),
      side,
      marketPrice: candle.close,
      stopLoss: side === "buy" ? candle.close - STOP_DISTANCE : candle.close + STOP_DISTANCE,
      takeProfit: side === "buy" ? candle.close + TARGET_DISTANCE : candle.close - TARGET_DISTANCE,
      regime: "h1_momentum_proxy",
      session: "07:00-21:00 UTC",
    });
    lastSignalAt = signalAt;
  }
  return signals;
}

async function main() {
  const sourcePath = path.resolve(SOURCE);
  const sourceText = await fs.readFile(sourcePath, "utf8");
  const allCandles = parseSource(sourceText);
  const candles = allCandles.filter((candle) => {
    const at = Date.parse(candle.timestamp);
    return at >= START - MOMENTUM_LOOKBACK_BARS * 60 * 60_000 && at < END + ROUND_NUMBER_LIMIT_CONFIG.observationMs;
  });
  const signals = buildBaselines(candles);
  const comparison = compareRoundNumberEntries(
    signals,
    (signal) => candles.filter((candle) => {
      const at = Date.parse(candle.timestamp);
      return at >= Date.parse(signal.signalAt) && at <= Date.parse(signal.signalAt) + ROUND_NUMBER_LIMIT_CONFIG.observationMs;
    }),
  );
  const marketRecords = comparison.records.filter((record) => record.variant === "market");
  const limitRecords = comparison.records.filter((record) => record.variant === "round_limit");
  const report = {
    study: "round-number-limit-gold-h1-proxy",
    generatedAt: new Date().toISOString(),
    inputManifest: {
      source: SOURCE,
      sourceSha256: crypto.createHash("sha256").update(sourceText).digest("hex"),
      sourceTimezone: "UTC (assumed by importer)",
      outOfSample: { start: new Date(START).toISOString(), endExclusive: new Date(END).toISOString() },
      candles: candles.length,
      signalPopulation: {
        rule: "3-hour directional H1 close momentum, session-gated and non-overlapping",
        momentumLookbackBars: MOMENTUM_LOOKBACK_BARS,
        momentumThresholdUsd: MOMENTUM_THRESHOLD,
        stopDistanceUsd: STOP_DISTANCE,
        targetDistanceUsd: TARGET_DISTANCE,
        retainedSignals: signals.length,
      },
      limitations: [
        "H1 OHLC is a conservative screen, not M5 tick replay; intrabar touch ordering remains intentionally ambiguous.",
        "The proxy population is not V16 and cannot authorize a live strategy change.",
      ],
    },
    assumptions: ROUND_NUMBER_LIMIT_CONFIG,
    declaredMajorRoundLevels: {
      rule: "Every 1,000 USD multiple within the frozen 100 USD grid (for example 4,000 and 5,000) is reported as a major round level.",
      treatment: "Reporting segment only; it is never assumed to be support or resistance.",
    },
    comparison,
    segments: {
      roundLimit: {
        distanceFromRound: segment(limitRecords, "distance"),
        levelClass: segment(limitRecords, "roundClass"),
        session: segment(limitRecords, "session"),
        regime: segment(limitRecords, "regime"),
        btcContext: segment(limitRecords, "btcContext"),
      },
      market: {
        session: segment(marketRecords, "session"),
        regime: segment(marketRecords, "regime"),
      },
    },
    decision: {
      verdict: "not_promotable",
      reason: `Against the frozen proxy population, market entries filled ${comparison.market.filled}/${comparison.market.signals} while round limits filled ${comparison.roundLimit.filled}/${comparison.roundLimit.candidates}; ${comparison.roundLimit.missedTrades}/${comparison.roundLimit.candidates} eligible limits expired unfilled, with ${comparison.roundLimit.noSignal}/${comparison.roundLimit.signals} signals correctly ineligible. The severe eligible missed-order rate rules out a demo or live promotion.`,
      guardrail: "This H1 proxy screen is evidence for or against further M5 validation only; it is not a V16 signal replay and has no authority to change live execution.",
    },
  };
  const outIndex = process.argv.indexOf("--out");
  const outputPath = outIndex >= 0 ? process.argv[outIndex + 1] : undefined;
  const rendered = `${JSON.stringify(report, null, 2)}\n`;
  if (outputPath) {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, rendered, "utf8");
    console.log(`Round-limit Gold proxy report written to ${outputPath}`);
  } else {
    process.stdout.write(rendered);
  }
}

main().catch((error) => {
  console.error(`[round-number-limit-gold-study] ${error.message}`);
  process.exit(1);
});