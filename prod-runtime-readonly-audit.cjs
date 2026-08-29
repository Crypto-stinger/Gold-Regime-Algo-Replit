const fs = require("fs");
const path = require("path");

const ENV_KEYS = [
  "NODE_ENV",
  "DATABASE_URL",
  "AUTH_MODE",
  "LEARNING_ENABLED",
  "STARTUP_JOBS",
  "CTRADER_ENABLED",
  "BOT_EXECUTION_MODE",
  "CTRADER_CLIENT_ID",
  "CTRADER_CLIENT_SECRET",
  "CTRADER_ACCESS_TOKEN",
  "CTRADER_REFRESH_TOKEN",
  "CTRADER_ACCOUNT_ID",
  "OPENAI_API_KEY",
  "AI_INTEGRATIONS_OPENAI_API_KEY",
  "REPL_ID",
  "SESSION_SECRET"
];

const SOURCE_FILES = [
  "server/index.ts",
  "server/routes.ts",
  "server/live-trader.ts",
  "server/ai-monitor.ts",
  "server/learning-mode.ts",
  "server/storage.ts",
  "server/data-fetcher.ts",
  "server/situation-report.ts",
  "server/daily-review.ts",
  "server/strategy-learner.ts"
];

function safeEnvValue(key) {
  const value = process.env[key];

  if (value === undefined) return "MISSING";

  const lower = String(value).toLowerCase();

  if (
    key.includes("SECRET") ||
    key.includes("TOKEN") ||
    key.includes("KEY") ||
    key.includes("DATABASE_URL") ||
    key.includes("CLIENT_SECRET")
  ) {
    return value ? "PRESENT" : "EMPTY";
  }

  if (["true", "false", "disabled", "development", "production", "live", "demo"].includes(lower)) {
    return String(value);
  }

  return value ? "PRESENT_NON_SECRET" : "EMPTY";
}

function inspectFile(file) {
  const full = path.join(process.cwd(), file);

  if (!fs.existsSync(full)) {
    return {
      file,
      exists: false
    };
  }

  const text = fs.readFileSync(full, "utf8");

  const patterns = [
    "market_observations",
    "trade_decisions",
    "live_trades",
    "createMarketObservation",
    "createTradeDecision",
    "recordTradeDecision",
    "recordMarketObservation",
    "insert",
    "setInterval",
    "setTimeout",
    "STARTUP_JOBS",
    "CTRADER_ENABLED",
    "BOT_EXECUTION_MODE",
    "LEARNING_ENABLED",
    "SKIP_DB_INIT",
    "startLiveTrader",
    "liveTrader",
    "auto-connect",
    "autoConnect",
    "scheduler"
  ];

  const hits = {};
  for (const p of patterns) {
    const count = (text.match(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length;
    if (count > 0) hits[p] = count;
  }

  return {
    file,
    exists: true,
    lines: text.split(/\r?\n/).length,
    hits
  };
}

console.log("PRODUCTION RUNTIME READ-ONLY AUDIT");
console.log("No secrets printed. No database writes. No code changes.");
console.log("");

console.log("ENVIRONMENT FLAGS / SECRET PRESENCE:");
for (const key of ENV_KEYS) {
  console.log(`${key}: ${safeEnvValue(key)}`);
}

console.log("");
console.log("SOURCE FILE SIGNALS:");
for (const file of SOURCE_FILES) {
  const result = inspectFile(file);
  if (!result.exists) {
    console.log(`${file}: MISSING`);
    continue;
  }

  console.log(`${file}: exists, ${result.lines} lines`);
  const entries = Object.entries(result.hits);
  if (entries.length === 0) {
    console.log("  no tracked signal words found");
  } else {
    for (const [k, v] of entries) {
      console.log(`  ${k}: ${v}`);
    }
  }
}
