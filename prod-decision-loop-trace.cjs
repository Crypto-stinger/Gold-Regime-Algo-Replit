const fs = require("fs");
const path = require("path");

const FILES = [
  "package.json",
  "server/index.ts",
  "server/routes.ts",
  "server/live-trader.ts",
  "server/ai-monitor.ts",
  "server/storage.ts",
  "server/data-fetcher.ts",
  "server/situation-report.ts",
  "server/daily-review.ts",
  "server/strategy-learner.ts",
  "server/learning-mode.ts"
];

const PATTERNS = [
  "autoConnect",
  "auto-connect",
  "LiveTrader",
  "liveTrader",
  "startLive",
  "connectCTrader",
  "cTrader",
  "market_observations",
  "trade_decisions",
  "createMarketObservation",
  "createTradeDecision",
  "recordMarketObservation",
  "recordTradeDecision",
  "analyzeMarket",
  "startMonitoring",
  "setInterval",
  "STARTUP_JOBS",
  "LEARNING_ENABLED",
  "BOT_EXECUTION_MODE",
  "CTRADER_ENABLED"
];

function printMatches(file) {
  const full = path.join(process.cwd(), file);
  if (!fs.existsSync(full)) {
    console.log(`\n### ${file}: MISSING`);
    return;
  }

  const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
  const matches = [];

  lines.forEach((line, i) => {
    for (const pattern of PATTERNS) {
      if (line.includes(pattern)) {
        matches.push({ lineNo: i + 1, pattern, line });
        break;
      }
    }
  });

  console.log(`\n### ${file}`);
  console.log(`matches: ${matches.length}`);

  if (matches.length === 0) return;

  for (const m of matches.slice(0, 80)) {
    const clean = m.line.replace(/\s+/g, " ").trim();
    console.log(`${String(m.lineNo).padStart(5)} | ${clean}`);
  }

  if (matches.length > 80) {
    console.log(`... ${matches.length - 80} more matches omitted`);
  }
}

console.log("PRODUCTION DECISION LOOP TRACE");
console.log("Read-only source inspection. No secrets printed. No code changes.");
for (const file of FILES) {
  printMatches(file);
}
