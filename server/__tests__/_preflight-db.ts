/**
 * Preflight for `npm run test:integration`.
 *
 * Integration tests exercise the real learning tables, so they REQUIRE:
 *   - DATABASE_URL pointing at a running PostgreSQL instance
 *   - the app's tables (auto-created on first server boot, or via `npm run db:push`)
 *
 * (OpenAI is stubbed inside the tests, so no OpenAI key is needed.)
 *
 * If DATABASE_URL is missing or unreachable this exits fast with a clear,
 * one-line message instead of letting each test spew a long connection stack.
 */
import pg from "pg";

const url = process.env.DATABASE_URL;

if (!url) {
  console.error(
    "\n[test:integration] DATABASE_URL is not set.\n" +
      "Integration tests require:\n" +
      "  - DATABASE_URL pointing at a running PostgreSQL\n" +
      "  - the app's tables (auto-created on first boot, or run `npm run db:push`)\n" +
      "Set DATABASE_URL and retry. (OpenAI is stubbed — no OpenAI key needed.)\n"
  );
  process.exit(1);
}

(async () => {
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await pool.query("SELECT 1");
    console.log("[test:integration] DATABASE_URL reachable — running integration suites.");
    await pool.end();
  } catch (err: any) {
    console.error(
      `\n[test:integration] Could not connect to PostgreSQL: ${err.message}\n` +
        "Integration tests require a running PostgreSQL reachable via DATABASE_URL.\n" +
        "Start your database (or fix DATABASE_URL) and retry.\n"
    );
    await pool.end().catch(() => {});
    process.exit(1);
  }
})();
