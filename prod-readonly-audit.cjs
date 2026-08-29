const { Pool } = require("pg");

const KEY_TABLES = [
  "market_observations",
  "trade_decisions",
  "live_trades",
  "ai_learnings",
  "learned_knowledge",
  "daily_reviews",
  "strategy_changelog",
  "locked_params",
  "ai_overrides",
  "price_data",
  "backtest_results",
  "trade_plans",
  "situation_reports"
];

async function connect() {
  const configs = [
    { connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } },
    { connectionString: process.env.DATABASE_URL }
  ];

  let lastError;
  for (const config of configs) {
    const pool = new Pool(config);
    try {
      const client = await pool.connect();
      return { pool, client };
    } catch (err) {
      lastError = err;
      await pool.end().catch(() => {});
    }
  }
  throw lastError;
}

function qIdent(name) {
  return '"' + String(name).replaceAll('"', '""') + '"';
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not present.");
  }

  const { pool, client } = await connect();

  try {
    await client.query("BEGIN READ ONLY");

    console.log("PRODUCTION READ-ONLY AUDIT");
    console.log("DATABASE_URL present: true");
    console.log("Mode: READ ONLY");
    console.log("");

    const tablesResult = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `);

    const tables = tablesResult.rows.map(r => r.table_name);

    console.log("PUBLIC TABLES:");
    for (const table of tables) {
      console.log(" - " + table);
    }

    console.log("");
    console.log("KEY TABLE COUNTS:");

    for (const table of KEY_TABLES) {
      if (!tables.includes(table)) {
        console.log(`${table}: MISSING`);
        continue;
      }

      const countResult = await client.query(`SELECT COUNT(*)::bigint AS count FROM ${qIdent(table)}`);
      console.log(`${table}: ${countResult.rows[0].count}`);
    }

    console.log("");
    console.log("KEY TABLE DATE RANGES:");

    for (const table of KEY_TABLES) {
      if (!tables.includes(table)) {
        continue;
      }

      const colsResult = await client.query(`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = $1
          AND data_type IN ('timestamp without time zone', 'timestamp with time zone', 'date')
        ORDER BY ordinal_position
      `, [table]);

      const dateCols = colsResult.rows.map(r => r.column_name);

      if (dateCols.length === 0) {
        console.log(`${table}: no timestamp/date columns found`);
        continue;
      }

      const col = dateCols[0];
      const rangeResult = await client.query(`
        SELECT
          MIN(${qIdent(col)}) AS min_date,
          MAX(${qIdent(col)}) AS max_date
        FROM ${qIdent(table)}
      `);

      console.log(`${table}.${col}: ${rangeResult.rows[0].min_date || "null"} -> ${rangeResult.rows[0].max_date || "null"}`);
    }

    await client.query("ROLLBACK");
    console.log("");
    console.log("Audit complete. Transaction rolled back. No data changed.");
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("AUDIT FAILED:");
  console.error(err.message);
  process.exit(1);
});
