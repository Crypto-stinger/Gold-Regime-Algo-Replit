const { Pool } = require("pg");

const TABLES = [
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

const DATE_PRIORITY = [
  "timestamp",
  "created_at",
  "updated_at",
  "opened_at",
  "closed_at",
  "date",
  "time"
];

function qIdent(name) {
  return '"' + String(name).replaceAll('"', '""') + '"';
}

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

async function getTables(client) {
  const result = await client.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
  `);
  return new Set(result.rows.map(r => r.table_name));
}

async function getColumns(client, table) {
  const result = await client.query(`
    SELECT column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = $1
    ORDER BY ordinal_position
  `, [table]);
  return result.rows;
}

function chooseDateColumn(columns) {
  const dateCols = columns.filter(c =>
    ["timestamp without time zone", "timestamp with time zone", "date"].includes(c.data_type)
  );

  for (const preferred of DATE_PRIORITY) {
    const match = dateCols.find(c => c.column_name === preferred);
    if (match) return match.column_name;
  }

  return dateCols[0]?.column_name || null;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL missing");
  }

  const { pool, client } = await connect();

  try {
    await client.query("BEGIN READ ONLY");

    console.log("PRODUCTION RECENT-DATA AUDIT");
    console.log("Mode: READ ONLY");
    console.log("");

    const existingTables = await getTables(client);

    for (const table of TABLES) {
      if (!existingTables.has(table)) {
        console.log(`${table}: MISSING`);
        continue;
      }

      const columns = await getColumns(client, table);
      const dateCol = chooseDateColumn(columns);

      const totalResult = await client.query(`SELECT COUNT(*)::bigint AS count FROM ${qIdent(table)}`);
      const total = totalResult.rows[0].count;

      console.log(`TABLE: ${table}`);
      console.log(`  total rows: ${total}`);

      if (!dateCol) {
        console.log("  date column: none found");
        console.log("");
        continue;
      }

      console.log(`  date column used: ${dateCol}`);

      const rangeResult = await client.query(`
        SELECT MIN(${qIdent(dateCol)}) AS min_date, MAX(${qIdent(dateCol)}) AS max_date
        FROM ${qIdent(table)}
      `);

      console.log(`  date range: ${rangeResult.rows[0].min_date || "null"} -> ${rangeResult.rows[0].max_date || "null"}`);

      const recentResult = await client.query(`
        SELECT
          COUNT(*) FILTER (WHERE ${qIdent(dateCol)} >= NOW() - INTERVAL '24 hours')::bigint AS last_24h,
          COUNT(*) FILTER (WHERE ${qIdent(dateCol)} >= NOW() - INTERVAL '7 days')::bigint AS last_7d,
          COUNT(*) FILTER (WHERE ${qIdent(dateCol)} >= NOW() - INTERVAL '14 days')::bigint AS last_14d,
          COUNT(*) FILTER (WHERE ${qIdent(dateCol)} >= NOW() - INTERVAL '30 days')::bigint AS last_30d
        FROM ${qIdent(table)}
      `);

      const r = recentResult.rows[0];
      console.log(`  last 24h: ${r.last_24h}`);
      console.log(`  last 7d:  ${r.last_7d}`);
      console.log(`  last 14d: ${r.last_14d}`);
      console.log(`  last 30d: ${r.last_30d}`);
      console.log("");
    }

    await client.query("ROLLBACK");
    console.log("Audit complete. Transaction rolled back. No data changed.");
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(err => {
  console.error("AUDIT FAILED:");
  console.error(err.message);
  process.exit(1);
});
