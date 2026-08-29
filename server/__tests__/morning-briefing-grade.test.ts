// Unit tests for morning briefing grading logic.
// All tests use the pure scoreBriefingRankings() function — no DB, no broker.
//
// Run: npx tsx server/__tests__/morning-briefing-grade.test.ts
process.env.SKIP_DB_INIT = "1";
process.env.NODE_ENV = "test";

import {
  scoreBriefingRankings,
  GRADE_PRIME_THRESHOLD,
  GRADE_AVOID_THRESHOLD,
} from "../morning-briefing";
import {
  lastSundayOfMonth,
  isUkBst,
  londonCloseUtc,
  isAfterLondonClose,
  londonSessionWindow,
} from "../london-session";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ✓ ${name}`);
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

const ATR = 10; // 10-point ATR reference throughout

// ── WATCH-only briefings ─────────────────────────────────────────────────────
{
  console.log("\nWATCH-only briefings:");

  // All watch → every call gets 0.5/1 weight → 50/100
  const rankings = [
    { market: "XAUUSD", stance: "watch" },
    { market: "GBPUSD", stance: "watch" },
    { market: "US30",   stance: "watch" },
  ];
  const actuals = {
    XAUUSD: { range: ATR * 1.5 },  // big move — irrelevant for watch
    GBPUSD: { range: ATR * 0.2 },  // tiny move — irrelevant for watch
    US30:   { range: ATR * 0.8 },
  };
  const atr = { XAUUSD: ATR, GBPUSD: ATR, US30: ATR };
  const { accuracy, verdicts } = scoreBriefingRankings(rankings, actuals, atr);

  check("watch-only → accuracy = 50", accuracy === 50, `got ${accuracy}`);
  check("all verdicts contain WATCH", verdicts.every(v => v.includes("WATCH")));
}

// ── Perfect PRIME calls ──────────────────────────────────────────────────────
{
  console.log("\nPerfect PRIME calls:");

  const bigRange = ATR * (GRADE_PRIME_THRESHOLD + 0.3); // clearly above threshold
  const rankings = [
    { market: "XAUUSD", stance: "prime" },
    { market: "GBPUSD", stance: "prime" },
  ];
  const actuals  = { XAUUSD: { range: bigRange }, GBPUSD: { range: bigRange } };
  const atr      = { XAUUSD: ATR, GBPUSD: ATR };
  const { accuracy } = scoreBriefingRankings(rankings, actuals, atr);

  check("two correct primes → 100/100", accuracy === 100, `got ${accuracy}`);
}

// ── All PRIME calls wrong ────────────────────────────────────────────────────
{
  console.log("\nAll PRIME calls wrong:");

  const tinyRange = ATR * (GRADE_PRIME_THRESHOLD - 0.4); // clearly below threshold
  const rankings = [{ market: "XAUUSD", stance: "prime" }];
  const actuals  = { XAUUSD: { range: tinyRange } };
  const atr      = { XAUUSD: ATR };
  const { accuracy } = scoreBriefingRankings(rankings, actuals, atr);

  check("one wrong prime → 0/100", accuracy === 0, `got ${accuracy}`);
}

// ── Perfect AVOID calls ──────────────────────────────────────────────────────
{
  console.log("\nPerfect AVOID calls:");

  const chop = ATR * (GRADE_AVOID_THRESHOLD - 0.2); // range well below avoid threshold
  const rankings = [
    { market: "GBPUSD", stance: "avoid" },
    { market: "US30",   stance: "avoid" },
  ];
  const actuals = { GBPUSD: { range: chop }, US30: { range: chop } };
  const atr     = { GBPUSD: ATR, US30: ATR };
  const { accuracy } = scoreBriefingRankings(rankings, actuals, atr);

  check("two correct avoids → 100/100", accuracy === 100, `got ${accuracy}`);
}

// ── AVOID call wrong (market moved anyway) ───────────────────────────────────
{
  console.log("\nAVOID call wrong:");

  const bigRange = ATR * (GRADE_AVOID_THRESHOLD + 0.4); // above avoid threshold → should have traded
  const rankings = [{ market: "GBPUSD", stance: "avoid" }];
  const actuals  = { GBPUSD: { range: bigRange } };
  const atr      = { GBPUSD: ATR };
  const { accuracy } = scoreBriefingRankings(rankings, actuals, atr);

  check("one wrong avoid → 0/100", accuracy === 0, `got ${accuracy}`);
}

// ── Mixed PRIME + WATCH ──────────────────────────────────────────────────────
{
  console.log("\nMixed PRIME (correct) + WATCH:");

  // prime correct (score 1, weight 1) + watch (score 0.5, weight 1) → 1.5/2 → 75
  const rankings = [
    { market: "XAUUSD", stance: "prime" },
    { market: "GBPUSD", stance: "watch" },
  ];
  const actuals = {
    XAUUSD: { range: ATR * (GRADE_PRIME_THRESHOLD + 0.2) }, // correct prime
    GBPUSD: { range: ATR * 0.9 },
  };
  const atr = { XAUUSD: ATR, GBPUSD: ATR };
  const { accuracy } = scoreBriefingRankings(rankings, actuals, atr);

  check("correct prime + watch → 75/100", accuracy === 75, `got ${accuracy}`);
}

// ── Mixed PRIME (wrong) + AVOID (correct) ───────────────────────────────────
{
  console.log("\nMixed PRIME (wrong) + AVOID (correct):");

  // prime wrong (0, weight 1) + avoid correct (1, weight 1) → 0.5 → 50
  const rankings = [
    { market: "XAUUSD", stance: "prime" },
    { market: "GBPUSD", stance: "avoid" },
  ];
  const actuals = {
    XAUUSD: { range: ATR * (GRADE_PRIME_THRESHOLD - 0.3) }, // wrong prime
    GBPUSD: { range: ATR * (GRADE_AVOID_THRESHOLD - 0.2) }, // correct avoid
  };
  const atr = { XAUUSD: ATR, GBPUSD: ATR };
  const { accuracy } = scoreBriefingRankings(rankings, actuals, atr);

  check("wrong prime + correct avoid → 50/100", accuracy === 50, `got ${accuracy}`);
}

// ── Fresh session candles change the grade ───────────────────────────────────
{
  console.log("\nFresh session candles change the grade:");

  const rankings = [{ market: "XAUUSD", stance: "prime" }];
  const atr      = { XAUUSD: ATR };

  // Pre-session snapshot: range was tiny (grader would say PRIME wrong)
  const { accuracy: before } = scoreBriefingRankings(
    rankings,
    { XAUUSD: { range: ATR * 0.3 } }, // tiny morning range
    atr,
  );

  // After London session bars arrive: range expands (grader should now say PRIME correct)
  const { accuracy: after } = scoreBriefingRankings(
    rankings,
    { XAUUSD: { range: ATR * 1.2 } }, // full session range
    atr,
  );

  check("pre-session candles: prime wrong (0)", before === 0, `got ${before}`);
  check("post-session candles: prime correct (100)", after === 100, `got ${after}`);
  check("fresh candles flip the grade", before !== after);
}

// ── No actuals → empty object → no score contributions ──────────────────────
{
  console.log("\nNo actuals available:");

  const rankings = [
    { market: "XAUUSD", stance: "prime" },
    { market: "GBPUSD", stance: "avoid" },
  ];
  const { accuracy, verdicts } = scoreBriefingRankings(rankings, {}, { XAUUSD: ATR, GBPUSD: ATR });

  check("no actuals → default accuracy 50", accuracy === 50, `got ${accuracy}`);
  check("verdicts say no data", verdicts.every(v => v.includes("no data")));
}

// ── No ATR reference → falls back to 0.5 credit ─────────────────────────────
{
  console.log("\nNo ATR reference:");

  const rankings = [{ market: "XAUUSD", stance: "prime" }];
  const { accuracy, verdicts } = scoreBriefingRankings(
    rankings,
    { XAUUSD: { range: 5 } },
    {}, // no ATR for any market
  );

  check("no ATR → prime gets 0.5 fallback → 50/100", accuracy === 50, `got ${accuracy}`);
  check("verdict mentions no ATR reference", verdicts.some(v => v.includes("no ATR reference")));
}

// ── DST-aware London close timing ─────────────────────────────────────────
{
  console.log("\nDST-aware London close timing:");

  // 2026 — BST starts last Sunday of March = Mar 29, ends last Sunday of Oct = Oct 25
  check("lastSundayOfMonth 2026 March = 29", lastSundayOfMonth(2026, 2) === 29, `got ${lastSundayOfMonth(2026, 2)}`);
  check("lastSundayOfMonth 2026 October = 25", lastSundayOfMonth(2026, 9) === 25, `got ${lastSundayOfMonth(2026, 9)}`);

  // Summer (BST) — mid-July 2026
  const bstDate = new Date(Date.UTC(2026, 6, 15, 12, 0, 0)); // 15 Jul 2026 12:00 UTC
  check("July is BST", isUkBst(bstDate) === true);
  const bstClose = londonCloseUtc(bstDate);
  check("BST close = 15:30 UTC", bstClose.hour === 15 && bstClose.minute === 30,
    `got ${bstClose.hour}:${bstClose.minute}`);

  // Winter (GMT) — mid-January 2026
  const gmtDate = new Date(Date.UTC(2026, 0, 15, 12, 0, 0)); // 15 Jan 2026 12:00 UTC
  check("January is GMT (not BST)", isUkBst(gmtDate) === false);
  const gmtClose = londonCloseUtc(gmtDate);
  check("GMT close = 16:30 UTC", gmtClose.hour === 16 && gmtClose.minute === 30,
    `got ${gmtClose.hour}:${gmtClose.minute}`);

  // Boundary: clocks go back on Oct 25 2026 at 01:00 UTC — just before
  const justBeforeEnd = new Date(Date.UTC(2026, 9, 25, 0, 59, 59));
  check("just before BST ends → still BST", isUkBst(justBeforeEnd) === true);
  // ...and just after
  const justAfterEnd = new Date(Date.UTC(2026, 9, 25, 1, 0, 1));
  check("just after BST ends → GMT", isUkBst(justAfterEnd) === false);

  // isAfterLondonClose checks
  // BST: close at 15:30 UTC
  check("BST 15:29 UTC → not after close",
    isAfterLondonClose(new Date(Date.UTC(2026, 6, 15, 15, 29))) === false);
  check("BST 15:30 UTC → after close",
    isAfterLondonClose(new Date(Date.UTC(2026, 6, 15, 15, 30))) === true);
  check("BST 16:00 UTC → after close",
    isAfterLondonClose(new Date(Date.UTC(2026, 6, 15, 16, 0))) === true);

  // GMT: close at 16:30 UTC
  check("GMT 15:30 UTC → NOT after close (one hour early)",
    isAfterLondonClose(new Date(Date.UTC(2026, 0, 15, 15, 30))) === false);
  check("GMT 16:29 UTC → not after close",
    isAfterLondonClose(new Date(Date.UTC(2026, 0, 15, 16, 29))) === false);
  check("GMT 16:30 UTC → after close",
    isAfterLondonClose(new Date(Date.UTC(2026, 0, 15, 16, 30))) === true);
}

// ── London session window bounds (overnight candles excluded) ─────────────
{
  console.log("\nLondon session window bounds:");

  // BST date: mid-July 2026
  const bstDay = new Date(Date.UTC(2026, 6, 15, 12, 0, 0));
  const { openMs: bstOpen, closeMs: bstClose } = londonSessionWindow(bstDay);
  const bstOpenDate  = new Date(bstOpen);
  const bstCloseDate = new Date(bstClose);
  check("BST open = 07:00 UTC",  bstOpenDate.getUTCHours() === 7  && bstOpenDate.getUTCMinutes() === 0);
  check("BST close = 15:30 UTC", bstCloseDate.getUTCHours() === 15 && bstCloseDate.getUTCMinutes() === 30);

  // GMT date: mid-January 2026
  const gmtDay = new Date(Date.UTC(2026, 0, 15, 12, 0, 0));
  const { openMs: gmtOpen, closeMs: gmtClose } = londonSessionWindow(gmtDay);
  const gmtOpenDate  = new Date(gmtOpen);
  const gmtCloseDate = new Date(gmtClose);
  check("GMT open = 08:00 UTC",  gmtOpenDate.getUTCHours() === 8  && gmtOpenDate.getUTCMinutes() === 0);
  check("GMT close = 16:30 UTC", gmtCloseDate.getUTCHours() === 16 && gmtCloseDate.getUTCMinutes() === 30);

  // Overnight bars (00:00–06:59 UTC on a BST day) fall before the session window.
  const overnightTs = Date.UTC(2026, 6, 15, 3, 0, 0); // 03:00 UTC — clearly overnight
  check("overnight bar timestamp is before BST open", overnightTs < bstOpen);

  // A post-close bar (17:00 UTC on a BST day) falls after the session window.
  const postCloseTs = Date.UTC(2026, 6, 15, 17, 0, 0);
  check("post-close bar timestamp is after BST close", postCloseTs > bstClose);
}

// ── Overnight movement does NOT affect grade when session actuals are used ──
{
  console.log("\nOvernight movement excluded from grade:");

  const ATR_local = 10;
  const rankings = [{ market: "XAUUSD", stance: "prime" }];
  const atr = { XAUUSD: ATR_local };

  // Scenario A: actuals built from ALL-DAY candles (00:00–23:59 UTC) →
  // overnight gap of 20× ATR swamps the measurement → PRIME looks correct.
  const allDayActuals  = { XAUUSD: { range: ATR_local * 20 } }; // huge — overnight spike
  const { accuracy: allDay } = scoreBriefingRankings(rankings, allDayActuals, atr);
  check("all-day range (overnight included) → PRIME ✓ (100)", allDay === 100, `got ${allDay}`);

  // Scenario B: actuals built from LONDON SESSION candles only →
  // London session barely moved (0.3× ATR) → PRIME correctly graded wrong.
  const sessionActuals = { XAUUSD: { range: ATR_local * 0.3 } }; // tiny London move
  const { accuracy: sessionOnly } = scoreBriefingRankings(rankings, sessionActuals, atr);
  check("session-only range (overnight excluded) → PRIME ✗ (0)", sessionOnly === 0, `got ${sessionOnly}`);

  check("grades differ when overnight candles are excluded", allDay !== sessionOnly);
}

// ── Partial-actuals: scoring only scores markets that have data ────────────
{
  console.log("\nPartial actuals — scoring:");

  // Only XAUUSD has data; GBPUSD (prime) is missing.
  // scoreBriefingRankings doesn't defer — that's the caller's job.
  // It simply skips markets with no data and counts only those with data.
  const rankings = [
    { market: "XAUUSD", stance: "prime" },
    { market: "GBPUSD", stance: "prime" }, // missing actuals
  ];
  const actuals  = { XAUUSD: { range: ATR * 1.2 } }; // only XAUUSD present
  const atr      = { XAUUSD: ATR, GBPUSD: ATR };
  const { accuracy, verdicts } = scoreBriefingRankings(rankings, actuals, atr);

  // XAUUSD correct prime (1/1 = 100), GBPUSD skipped (no data → contributes 0 weight)
  check("one prime hit, one missing → 100/100 for the present call", accuracy === 100, `got ${accuracy}`);
  check("missing market produces 'no data' verdict", verdicts.some(v => v.includes("GBPUSD") && v.includes("no data")));

  // Only watch markets have data — no committed call data at all
  const watchOnly = [{ market: "XAUUSD", stance: "watch" }];
  const { accuracy: wa } = scoreBriefingRankings(watchOnly, { XAUUSD: { range: 5 } }, { XAUUSD: ATR });
  check("watch-only with data → 50/100", wa === 50, `got ${wa}`);
}

if (failed > 0) { console.error(`\n${failed} test(s) FAILED`); process.exit(1); }
console.log("\nAll morning-briefing-grade tests passed.");
