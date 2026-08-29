/**
 * Behavioral tests for the impact-aware news guard (Task: news-aware bot with
 * extra Monday/Friday caution).
 *
 * Run: npx tsx server/__tests__/news-guard.test.ts
 */
import { evaluateNewsEntryPolicy, evaluateNewsGuard, buildNewsRiskSummary } from "../news-guard";
import type { EconomicEvent } from "../data-fetcher";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

// Fixed reference times (UTC). 2026-08-04 is a Tuesday; 2026-08-03 Monday; 2026-08-07 Friday.
const TUE = new Date("2026-08-04T13:00:00.000Z");
const MON = new Date("2026-08-03T13:00:00.000Z");
const FRI = new Date("2026-08-07T13:00:00.000Z");

const params = { newsGuardEnabled: true, newsBeforeMin: 30, newsAfterMin: 30, newsGuardMonFriExtraMin: 30 };

function ev(tsISO: string, impact: string, name = "Test Event"): EconomicEvent {
  return { timestamp: tsISO, event: name, country: "US", impact };
}

console.log("1) High-impact event inside window blocks (any weekday)");
{
  const r = evaluateNewsGuard([ev("2026-08-04T13:20:00.000Z", "high", "US CPI")], params, TUE);
  check("blocks 20 min before high-impact", r.blocked === true, r.reason);
  check("names the event", r.event?.event === "US CPI");
  check("Tuesday is not a caution day", r.cautionDay === false);
  check("window is base ±30", r.windowBeforeMin === 30 && r.windowAfterMin === 30);
}

console.log("2) High-impact event outside window does not block");
{
  const r = evaluateNewsGuard([ev("2026-08-04T15:00:00.000Z", "high")], params, TUE);
  check("no block 2h before", r.blocked === false, r.reason);
}

console.log("3) Medium impact: ignored on Tuesday, blocks on Monday/Friday");
{
  const tue = evaluateNewsGuard([ev("2026-08-04T13:10:00.000Z", "medium")], params, TUE);
  check("Tuesday medium ignored", tue.blocked === false, tue.reason);
  const mon = evaluateNewsGuard([ev("2026-08-03T13:10:00.000Z", "medium")], params, MON);
  check("Monday medium blocks", mon.blocked === true, mon.reason);
  const fri = evaluateNewsGuard([ev("2026-08-07T13:10:00.000Z", "medium")], params, FRI);
  check("Friday medium blocks", fri.blocked === true, fri.reason);
}

console.log("4) Mon/Fri widened window: 50 min before high-impact blocks on Monday, not Tuesday");
{
  // Event 50 min away: outside base 30-min window, inside Monday's 30+30=60-min window.
  const mon = evaluateNewsGuard([ev("2026-08-03T13:50:00.000Z", "high")], params, MON);
  check("Monday widened window blocks at 50 min", mon.blocked === true, mon.reason);
  check("Monday window is ±60", mon.windowBeforeMin === 60 && mon.windowAfterMin === 60);
  const tue = evaluateNewsGuard([ev("2026-08-04T13:50:00.000Z", "high")], params, TUE);
  check("Tuesday base window does not block at 50 min", tue.blocked === false, tue.reason);
}

console.log("5) Low-impact events never block");
{
  const r = evaluateNewsGuard([ev("2026-08-03T13:05:00.000Z", "low", "Earnings: XYZ")], params, MON);
  check("Monday low-impact ignored", r.blocked === false, r.reason);
}

console.log("6) FAIL-SAFE: empty/missing calendar never blocks");
{
  const a = evaluateNewsGuard([], params, MON);
  check("empty list: no block", a.blocked === false);
  check("empty list: feedDown flagged", a.feedDown === true);
  const b = evaluateNewsGuard(null as any, params, FRI);
  check("null list: no block, feedDown", b.blocked === false && b.feedDown === true);
}

console.log("7) Operator kill-switch: newsGuardEnabled=false never blocks");
{
  const r = evaluateNewsGuard([ev("2026-08-03T13:00:00.000Z", "high")], { ...params, newsGuardEnabled: false }, MON);
  check("disabled guard never blocks", r.blocked === false, r.reason);
}

console.log("8) Zero-width window never blocks");
{
  const r = evaluateNewsGuard([ev("2026-08-04T13:00:00.000Z", "high")], { ...params, newsBeforeMin: 0, newsAfterMin: 0, newsGuardMonFriExtraMin: 0 }, TUE);
  check("zero window: no block", r.blocked === false);
}

console.log("9) News risk summary: Monday-gap and Friday flags + today's events");
{
  const events = [
    ev("2026-08-03T13:30:00.000Z", "high", "US NFP"),
    ev("2026-08-03T15:00:00.000Z", "medium", "US Retail Sales"),
    ev("2026-08-04T13:30:00.000Z", "high", "Tomorrow's CPI"), // not today
    ev("2026-08-03T10:00:00.000Z", "low", "Earnings: ABC"),   // low → excluded
  ];
  const mon = buildNewsRiskSummary(events, MON);
  check("Monday gap flag set", mon.mondayGapRisk === true && mon.fridayEventRisk === false);
  check("includes today's high + medium (Mon)", mon.todaysEvents.length === 2, JSON.stringify(mon.todaysEvents));
  check("text flags MONDAY", mon.text.includes("MONDAY"));
  check("excludes tomorrow's event", !mon.todaysEvents.some(e => e.event === "Tomorrow's CPI"));

  const tue = buildNewsRiskSummary(events, TUE);
  check("Tuesday: only today's high-impact", tue.todaysEvents.length === 1 && tue.todaysEvents[0].event === "Tomorrow's CPI");
  check("Tuesday: no Mon/Fri flags", !tue.mondayGapRisk && !tue.fridayEventRisk);

  const friEmpty = buildNewsRiskSummary([], FRI);
  check("empty calendar: feedDown + still warns about Friday", friEmpty.feedDown === true && friEmpty.text.includes("FRIDAY"));
}

console.log("10) ForexFactory calendar parser (real-feed shape)");
{
  // Set before dynamic import so data-fetcher's transitive storage import skips DB init.
  process.env.SKIP_DB_INIT = "true";
  const { parseForexFactoryEvents } = await import("../data-fetcher");
  const raw = [
    { title: "Non-Farm Employment Change", country: "USD", date: "2026-08-07T08:30:00-04:00", impact: "High", forecast: "", previous: "" },
    { title: "CPI m/m", country: "CHF", date: "2026-08-03T02:30:00-04:00", impact: "Medium", forecast: "-0.1%", previous: "0.0%" },
    { title: "Bank Holiday", country: "AUD", date: "2026-08-02T17:00:00-04:00", impact: "Holiday" },
    { title: "Building Consents m/m", country: "NZD", date: "2026-08-02T18:45:00-04:00", impact: "Low" },
    { title: "Bad date", country: "USD", date: "not-a-date", impact: "High" },
    { country: "USD", date: "2026-08-07T08:30:00-04:00", impact: "High" }, // missing title
  ];
  const parsed = parseForexFactoryEvents(raw);
  check("keeps high/medium/low, drops Holiday/bad rows", parsed.length === 3, JSON.stringify(parsed));
  const nfp = parsed.find(e => e.event.includes("Non-Farm"));
  check("impact lowercased", nfp?.impact === "high");
  check("offset timestamp converted to UTC ISO", nfp?.timestamp === "2026-08-07T12:30:00.000Z", nfp?.timestamp);
  check("country tagged in event name", nfp?.event === "Non-Farm Employment Change (USD)");
  check("non-array input → empty", parseForexFactoryEvents({} as any).length === 0);

  // Parsed real events flow through the guard unchanged.
  const guard = evaluateNewsGuard(parsed, params, new Date("2026-08-07T12:10:00.000Z"));
  check("real NFP event blocks inside Friday widened window", guard.blocked === true, guard.reason);
}

console.log("11) Staged news entry policy");
{
  const event = ev("2026-08-04T13:00:00.000Z", "high", "FOMC Statement");
  const staged = {
    ...params,
    newsHardBlockAfterMin: 10,
    newsConditionalAfterMin: 60,
    newsOverrideEnabled: true,
    newsOverrideMinAuctionScore: 55,
    newsOverrideRiskFactor: 0.5,
  };

  const pre = evaluateNewsEntryPolicy([event], staged, {
    signalKind: "displacement",
    auctionEnabled: true,
    auctionAction: "full",
    auctionScore: 80,
  }, new Date("2026-08-04T12:50:00.000Z"));
  check("pre-news still hard-blocks confirmed signals", pre.blocked && pre.phase === "pre_event", pre.reason);

  const firstReaction = evaluateNewsEntryPolicy([event], staged, {
    signalKind: "displacement",
    auctionEnabled: true,
    auctionAction: "full",
    auctionScore: 80,
  }, new Date("2026-08-04T13:05:00.000Z"));
  check("first reaction still hard-blocks confirmed signals", firstReaction.blocked && firstReaction.phase === "hard_reaction", firstReaction.reason);

  const noAuction = evaluateNewsEntryPolicy([event], staged, {
    signalKind: "displacement",
    auctionEnabled: false,
    auctionAction: "full",
    auctionScore: 80,
  }, new Date("2026-08-04T13:20:00.000Z"));
  check("post-news override requires auction confirmation", noAuction.blocked && noAuction.phase === "post_event_conditional", noAuction.reason);

  const bounce = evaluateNewsEntryPolicy([event], staged, {
    signalKind: "bounce",
    auctionEnabled: true,
    auctionAction: "full",
    auctionScore: 80,
  }, new Date("2026-08-04T13:20:00.000Z"));
  check("post-news override rejects bounce signals", bounce.blocked && bounce.phase === "post_event_conditional", bounce.reason);

  const confirmed = evaluateNewsEntryPolicy([event], staged, {
    signalKind: "displacement",
    auctionEnabled: true,
    auctionAction: "full",
    auctionScore: 80,
    auctionRiskMultiplier: 1,
  }, new Date("2026-08-04T13:20:00.000Z"));
  check(
    "post-news displacement with strong auction confirmation is allowed at reduced risk",
    !confirmed.blocked && confirmed.phase === "post_event_conditional" && confirmed.riskMultiplier === 0.5,
    JSON.stringify(confirmed),
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
