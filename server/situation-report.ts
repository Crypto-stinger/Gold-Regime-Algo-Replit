import { getDailyAnalysis, type DailyAnalysisResponse } from "./ai-advisor";
import { getCachedData, fetchLivePrice } from "./data-fetcher";
import { storage } from "./storage";
import { isFinitePositive, isValidOhlc, isWithinPriceBand, XAUUSD_PRICE_BAND } from "./price-safety";

export type ReportType = "london_open" | "london_close" | "ny_open" | "ny_close" | "on_demand";

type Slot = {
  hour: number;
  minute: number;
  type: ReportType;
  session: string;
  action: "open" | "close";
  gradesType?: ReportType;
};

// Times are UTC. London (BST) open 08:00 local = 07:00 UTC, close 16:30 local = 15:30 UTC.
// New York (EDT) open 09:30 local = 13:30 UTC, close 16:00 local = 20:00 UTC.
const SLOTS: Slot[] = [
  { hour: 7, minute: 0, type: "london_open", session: "London", action: "open" },
  { hour: 13, minute: 30, type: "ny_open", session: "New York", action: "open" },
  { hour: 15, minute: 30, type: "london_close", session: "London", action: "close", gradesType: "london_open" },
  { hour: 20, minute: 0, type: "ny_close", session: "New York", action: "close", gradesType: "ny_open" },
];

const REPORT_LABELS: Record<ReportType, string> = {
  london_open: "London Open",
  london_close: "London Close",
  ny_open: "New York Open",
  ny_close: "New York Close",
  on_demand: "On-Demand",
};

export function getReportLabel(type: string): string {
  return REPORT_LABELS[type as ReportType] || type;
}

let schedulerInterval: ReturnType<typeof setInterval> | null = null;

function startOfUtcDayISO(d = new Date()): string {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0));
  return day.toISOString();
}

/**
 * Generate a full situation report from the existing daily-analysis engine and
 * persist it. The predicted range + bias are pulled from the deterministic
 * server-computed keyLevels so they can be objectively graded later.
 */
export async function generateSituationReport(type: ReportType, session: string, slotDate?: string | null): Promise<{ id: number | null; report: DailyAnalysisResponse }> {
  const report = await getDailyAnalysis();

  // Lead the briefing with today's headline risks: high-impact calendar events
  // plus explicit Monday-gap / Friday-event flags. Stored with the report so
  // the briefing history shows what news risk was known at the time.
  try {
    const { buildNewsRiskSummary } = await import("./news-guard");
    const newsRisk = buildNewsRiskSummary(getCachedData().events);
    (report as any).newsRisk = newsRisk;
    console.log(`[SituationReport] News risk — ${newsRisk.headline}${newsRisk.mondayGapRisk ? " [MONDAY GAP RISK]" : ""}${newsRisk.fridayEventRisk ? " [FRIDAY EVENT RISK]" : ""}`);
  } catch (err: any) {
    console.warn("[SituationReport] News-risk summary failed (non-fatal):", err.message);
  }

  const live = await fetchLivePrice();
  const candidatePrice = live?.price ?? report.marketOverview?.currentPrice;
  if (!isWithinPriceBand(candidatePrice, XAUUSD_PRICE_BAND)) {
    throw new Error(`Refusing to save ${type} report with invalid market price: ${candidatePrice}`);
  }
  const price = candidatePrice;
  const keyLevels = report.marketOverview?.keyLevels ?? { resistance: 0, support: 0, midpoint: 0 };
  const bias = report.marketOverview?.trend ?? "NEUTRAL";
  const regime = report.marketOverview?.regime ?? "";
  const confidence = report.confidence ?? 0;

  const rangeLow = keyLevels.support > 0 ? keyLevels.support : undefined;
  const rangeHigh = keyLevels.resistance > 0 ? keyLevels.resistance : undefined;

  const id = await storage.saveSituationReport({
    reportType: type,
    session,
    slotDate: slotDate ?? null,
    price,
    bias,
    regime,
    confidence,
    predictedRangeLow: rangeLow,
    predictedRangeHigh: rangeHigh,
    keyLevels,
    report: report as unknown as Record<string, any>,
  });

  if (id == null) {
    console.log(`[SituationReport] ${type} report for ${slotDate} already existed — skipped duplicate.`);
  } else {
    console.log(`[SituationReport] Generated ${type} report #${id} — price=$${price.toFixed(2)} bias=${bias} range=$${rangeLow ?? "?"}-$${rangeHigh ?? "?"}`);
  }
  return { id, report };
}

/** Pull actual high/low/close from cached H1 candles since the open report's timestamp. */
function getActualPriceAction(sinceISO: string): { high: number; low: number; close: number } | null {
  const cached = getCachedData();
  const bars = (cached.h1 || []).filter((c: any) =>
    new Date(c.timestamp).getTime() >= new Date(sinceISO).getTime() && isValidOhlc(c)
      && [c.open, c.high, c.low, c.close].every((value: unknown) => isWithinPriceBand(value, XAUUSD_PRICE_BAND))
  );
  if (bars.length === 0) return null;
  let high = -Infinity, low = Infinity;
  for (const b of bars) {
    if (typeof b.high === "number" && isFinite(b.high)) high = Math.max(high, b.high);
    if (typeof b.low === "number" && isFinite(b.low)) low = Math.min(low, b.low);
  }
  const close = bars[bars.length - 1].close;
  if (!isWithinPriceBand(high, XAUUSD_PRICE_BAND)
    || !isWithinPriceBand(low, XAUUSD_PRICE_BAND)
    || !isWithinPriceBand(close, XAUUSD_PRICE_BAND)) return null;
  return { high, low, close };
}

/**
 * Grade the matching morning/open report against what actually happened, write the
 * accuracy score back to the report, and feed a learning into the AI memory so
 * future reports improve.
 */
export async function gradeOpenReport(openType: ReportType, sessionLabel: string): Promise<void> {
  const open = await storage.getLatestUngraded(openType, startOfUtcDayISO());
  if (!open) {
    console.log(`[SituationReport] No ungraded ${openType} report to grade today.`);
    return;
  }

  const actual = getActualPriceAction(open.created_at);
  if (!actual) {
    console.log(`[SituationReport] No price data to grade ${openType} report #${open.id}.`);
    return;
  }

  const openPrice = Number(open.price);
  if (!isWithinPriceBand(openPrice, XAUUSD_PRICE_BAND)) {
    console.warn(`[SituationReport] Refusing to grade report #${open.id}: invalid opening price ${open.price}.`);
    return;
  }
  const predLow = open.predicted_range_low != null ? Number(open.predicted_range_low) : null;
  const predHigh = open.predicted_range_high != null ? Number(open.predicted_range_high) : null;
  const bias = (open.bias || "NEUTRAL").toUpperCase();

  // --- Bias correctness (0-50) ---
  const changePct = openPrice > 0 ? ((actual.close - openPrice) / openPrice) * 100 : 0;
  let biasScore = 0;
  let biasVerdict = "";
  if (bias === "BULLISH") {
    biasScore = actual.close > openPrice ? 50 : 0;
    biasVerdict = actual.close > openPrice ? "correct (price rose)" : "wrong (price fell)";
  } else if (bias === "BEARISH") {
    biasScore = actual.close < openPrice ? 50 : 0;
    biasVerdict = actual.close < openPrice ? "correct (price fell)" : "wrong (price rose)";
  } else {
    biasScore = Math.abs(changePct) < 0.3 ? 50 : 0;
    biasVerdict = Math.abs(changePct) < 0.3 ? "correct (stayed flat)" : "wrong (price moved sharply)";
  }

  // --- Range containment (0-50) ---
  let rangeScore = 0;
  let rangeVerdict = "no predicted range";
  if (predLow != null && predHigh != null && predHigh > predLow) {
    const overlapLow = Math.max(predLow, actual.low);
    const overlapHigh = Math.min(predHigh, actual.high);
    const overlap = Math.max(0, overlapHigh - overlapLow);
    const actualWidth = actual.high - actual.low;
    const containment = actualWidth > 0 ? overlap / actualWidth : 1;
    rangeScore = Math.round(containment * 50);
    rangeVerdict = `${Math.round(containment * 100)}% of the actual range fell inside the predicted $${predLow.toFixed(0)}-$${predHigh.toFixed(0)}`;
  }

  const accuracy = Math.round(biasScore + rangeScore);

  // --- Confidence calibration: was the morning conviction earned? ---
  const conf = (open as any).confidence != null ? Number((open as any).confidence) : null;
  let calibration = "";
  if (conf != null && isFinite(conf)) {
    const confPct = Math.round(conf * 10);
    const biasCorrect = biasScore >= 50;
    if (biasCorrect) {
      calibration = ` Confidence was ${confPct}% and the call was correct${conf >= 7 ? " — high conviction paid off." : conf <= 4 ? " — a cautious call that still worked out." : "."}`;
    } else {
      calibration = ` Confidence was ${confPct}% but the call was wrong${conf >= 7 ? " — overconfident; identify the driver that was missed." : " — low conviction, as the doubt suggested."}`;
    }
  }

  const notes = `Predicted ${bias} ${predLow != null && predHigh != null ? `range $${predLow.toFixed(2)}-$${predHigh.toFixed(2)}` : "(no range)"} from $${openPrice.toFixed(2)}. ` +
    `Actual: high $${actual.high.toFixed(2)}, low $${actual.low.toFixed(2)}, close $${actual.close.toFixed(2)} (${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%). ` +
    `Bias ${biasVerdict}; ${rangeVerdict}.` + calibration;

  await storage.updateSituationReportGrade(open.id, {
    actualHigh: actual.high,
    actualLow: actual.low,
    actualClose: actual.close,
    accuracyScore: accuracy,
    gradeNotes: notes,
  });

  // Feed the result into AI memory so future reports learn from it.
  const learning = `[WHAT HAPPENED] ${sessionLabel} session forecast scored ${accuracy}/100. ${notes} ` +
    `[WHY IT MATTERS] Tracks how reliable the ${bias} ${sessionLabel} bias and predicted range are over time. ` +
    `[WHAT TO DO] ${accuracy >= 70 ? "Keep weighting this style of setup." : accuracy >= 40 ? "Treat this bias with caution — mixed reliability." : "Distrust this style of forecast — it failed; look for the missed driver."}`;
  // Higher accuracy = stronger confidence the learning is worth keeping.
  await storage.saveLearning("situation_forecast", learning, Math.max(0.3, Math.min(0.9, accuracy / 100)), {
    reportId: open.id,
    reportType: openType,
    accuracy,
    bias,
    openPrice,
    actual,
  });

  console.log(`[SituationReport] Graded ${openType} report #${open.id} — accuracy ${accuracy}/100`);
}

/** UTC calendar date (YYYY-MM-DD) used as the per-day dedup key for scheduled reports. */
function utcDateStr(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/** Milliseconds since the start of the current UTC day for a given slot. */
function slotMsOfDay(slot: Slot): number {
  return (slot.hour * 60 + slot.minute) * 60 * 1000;
}

function nowMsOfDay(now: Date): number {
  return ((now.getUTCHours() * 60 + now.getUTCMinutes()) * 60 + now.getUTCSeconds()) * 1000;
}

// A scheduled report generated long after its slot uses stale "now" data, so it is no
// longer a meaningful open/close snapshot. Generate catch-up reports only within this
// window; grading still runs regardless because it just scores already-stored forecasts.
const CATCH_UP_WINDOW_MS = 90 * 60 * 1000;

async function alreadyRanToday(type: ReportType): Promise<boolean> {
  const reports = await storage.listSituationReports({ type, from: startOfUtcDayISO(), limit: 1 });
  return reports.length > 0;
}

// In-process guard so two reconcile ticks can't both call the (expensive) AI generator
// for the same slot before the first INSERT commits. The DB unique index is the ultimate
// authority across restarts/processes; this just avoids wasted work within one process.
const generatingSlots = new Set<string>();

/**
 * Bring today's reports up to date. Idempotent and restart-safe — safe to call on
 * startup and on every tick. For each slot whose UTC time has already passed today:
 *   1. generate the report if it's missing and still within the catch-up window
 *   2. for close slots, (re)attempt grading of the matching open report — this runs
 *      independently of report generation, so a transient grading failure is retried
 *      on the next tick instead of being skipped forever.
 */
async function reconcileToday(): Promise<void> {
  const now = new Date();
  const day = now.getUTCDay();
  if (day === 0 || day === 6) return; // Sunday/Saturday — sessions don't run on weekends.

  const today = utcDateStr(now);
  const nowMs = nowMsOfDay(now);

  // Compute the DST-aware London close time once for this tick so we use the
  // correct UTC hour (15:30 in BST, 16:30 in GMT) for the london_close slot.
  const { londonCloseUtc: getLondonCloseUtc } = await import("./london-session");
  const londonClose = getLondonCloseUtc(now);
  const londonCloseMs = (londonClose.hour * 60 + londonClose.minute) * 60 * 1000;

  for (const slot of SLOTS) {
    // For london_close, use the DST-aware time rather than the hardcoded 15:30.
    const effectiveSlotMs = slot.type === "london_close" ? londonCloseMs : slotMsOfDay(slot);
    if (nowMs < effectiveSlotMs) continue; // Slot hasn't happened yet today.

    // 1) Generate if missing and not too stale.
    const withinWindow = nowMs - effectiveSlotMs <= CATCH_UP_WINDOW_MS;
    if (withinWindow && !generatingSlots.has(slot.type) && !(await alreadyRanToday(slot.type))) {
      generatingSlots.add(slot.type);
      try {
        await generateSituationReport(slot.type, slot.session, today);
      } catch (err: any) {
        console.error(`[SituationReport] Generate ${slot.type} failed (will retry next tick):`, err.message);
      } finally {
        generatingSlots.delete(slot.type);
      }
    }

    // 2) Grade the matching open report — independent of generation, retried until it sticks.
    if (slot.action === "close" && slot.gradesType) {
      try {
        await gradeOpenReport(slot.gradesType, slot.session);
      } catch (err: any) {
        console.error(`[SituationReport] Grade ${slot.gradesType} failed (will retry next tick):`, err.message);
      }
    }

    // 3) At London close, also grade today's morning briefing against actual candles.
    if (slot.type === "london_close") {
      try {
        const { gradeMorningBriefing } = await import("./morning-briefing");
        await gradeMorningBriefing();
      } catch (err: any) {
        console.error(`[SituationReport] Morning briefing grade failed (will retry next tick):`, err.message);
      }
    }
  }
}

export function startSituationReportScheduler(): void {
  if (schedulerInterval) clearInterval(schedulerInterval);

  // Reconcile immediately on boot (startup catch-up for any slot missed during a restart),
  // then every minute thereafter. Each pass is idempotent.
  reconcileToday().catch(err => console.error("[SituationReport] startup reconcile error:", err.message));
  schedulerInterval = setInterval(() => {
    reconcileToday().catch(err => console.error("[SituationReport] reconcile error:", err.message));
  }, 60 * 1000);

  console.log("[SituationReport] Scheduler started — London open 07:00, NY open 13:30, London close 15:30, NY close 20:00 UTC (weekdays). Startup catch-up enabled.");
}

export function stopSituationReportScheduler(): void {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}
