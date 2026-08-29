/**
 * Deterministic integration tests for the real economic calendar
 * (fetchEconomicEvents with a mocked ForexFactory feed).
 *
 * Run: NODE_ENV=test npx tsx server/__tests__/econ-calendar.test.ts
 */
process.env.SKIP_DB_INIT = "true";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

const { fetchEconomicEvents, getCalendarSource, __setEconCalendarTestState } = await import("../data-fetcher");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// Feed rows around "now" so coverage-window logic is exercised realistically.
const now = Date.now();
const iso = (offsetH: number) => new Date(now + offsetH * 3_600_000).toISOString();
const thisWeek = [
  { title: "Non-Farm Employment Change", country: "USD", date: iso(24), impact: "High" },
  { title: "CPI m/m", country: "USD", date: iso(-24), impact: "High" },
  { title: "Bank Holiday", country: "AUD", date: iso(2), impact: "Holiday" },
];
const nextWeek = [
  { title: "FOMC Statement", country: "USD", date: iso(24 * 8), impact: "High" },
];

function mockFetch(handler: (url: string) => Response | Error): typeof fetch {
  return (async (input: any) => {
    const r = handler(String(input));
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fetch;
}

console.log("1) Successful feed retrieval (both weeks)");
{
  __setEconCalendarTestState({ reset: true, fetchImpl: mockFetch(url =>
    url.includes("thisweek") ? jsonResponse(thisWeek) : jsonResponse(nextWeek)) });
  const events = await fetchEconomicEvents();
  check("source is forexfactory", getCalendarSource() === "forexfactory");
  check("real NFP present", events.some(e => e.event === "Non-Farm Employment Change (USD)"));
  check("real FOMC from nextweek present", events.some(e => e.event === "FOMC Statement (USD)"));
  check("Holiday row dropped", !events.some(e => e.event.includes("Bank Holiday")));
  check("recurring estimates retained outside coverage window",
    events.some(e => e.event === "US Non-Farm Payrolls (NFP)"), "expected historical estimates");
  const coverStart = new Date(iso(-24)).getTime();
  const coverEnd = new Date(iso(24 * 8)).getTime();
  const estimatesInside = events.filter(e => {
    const t = new Date(e.timestamp).getTime();
    return t >= coverStart && t <= coverEnd && (e.event.startsWith("US ") || e.event.startsWith("FOMC Interest"));
  });
  check("no recurring estimates inside real coverage window", estimatesInside.length === 0, JSON.stringify(estimatesInside));
  check("events sorted by timestamp", events.every((e, i) => i === 0 || new Date(events[i - 1].timestamp) <= new Date(e.timestamp)));
}

console.log("2) Partial failure (nextweek 404) still uses real feed");
{
  __setEconCalendarTestState({ reset: true, fetchImpl: mockFetch(url =>
    url.includes("thisweek") ? jsonResponse(thisWeek) : jsonResponse("not found", 404)) });
  const events = await fetchEconomicEvents();
  check("source is forexfactory", getCalendarSource() === "forexfactory");
  check("thisweek events present", events.some(e => e.event === "Non-Farm Employment Change (USD)"));
}

console.log("3) Transient failure reuses last good real payload (in-memory)");
{
  // Prime with a success, then make the feed 429 and clear only the throttle.
  __setEconCalendarTestState({ reset: true, fetchImpl: mockFetch(() => jsonResponse(thisWeek)) });
  await fetchEconomicEvents();
  __setEconCalendarTestState({ resetThrottle: true, fetchImpl: mockFetch(() => jsonResponse("rate limited", 429)) });
  const events = await fetchEconomicEvents();
  check("source stays forexfactory on transient 429", getCalendarSource() === "forexfactory");
  check("reused real NFP still present", events.some(e => e.event === "Non-Farm Employment Change (USD)"));
}

console.log("4) Throttle: rapid re-attempt does not re-hit the feed");
{
  let calls = 0;
  __setEconCalendarTestState({ reset: true, fetchImpl: mockFetch(() => { calls++; return jsonResponse(thisWeek); }) });
  await fetchEconomicEvents();
  const callsAfterFirst = calls;
  await fetchEconomicEvents(); // within 15-min throttle window
  check("second immediate refresh makes no feed requests", calls === callsAfterFirst, `calls=${calls}`);
  check("still serves real calendar (reused payload)", getCalendarSource() === "forexfactory");
}

console.log("5) Total failure with no cache falls back to recurring estimates");
{
  __setEconCalendarTestState({ reset: true, fetchImpl: mockFetch(() => new Error("network down")) });
  const events = await fetchEconomicEvents();
  check("source is recurring-fallback", getCalendarSource() === "recurring-fallback");
  check("estimates still cover NFP/CPI/FOMC", ["US Non-Farm Payrolls (NFP)", "US CPI (Consumer Price Index)", "FOMC Interest Rate Decision"].every(n => events.some(e => e.event === n)));
  check("guard fail-safe input is non-empty (never freezes the bot)", events.length > 0);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
