/**
 * News-aware trading guard + calendar risk summary.
 *
 * Chairman's directive: "pay close attention to the news, particularly Mondays
 * and Fridays." Monday opens carry weekend-gap risk; Fridays carry NFP and
 * position-squaring risk. This module:
 *
 *   1. evaluateNewsGuard()      — impact-aware pre-news entry pause. High-impact
 *      events always count; on Mondays/Fridays medium-impact events count too
 *      and the blackout window is widened by `newsGuardMonFriExtraMin`.
 *   2. buildNewsRiskSummary()   — plain-text "today's headline risks" section
 *      for the morning briefing / situation reports and the AI prompts, with
 *      explicit Monday-gap / Friday-event flags.
 *
 * FAIL-SAFE: if the calendar feed is down (no events cached), the guard NEVER
 * blocks — it reports feedDown so callers can log it, and trading proceeds
 * normally. A dead feed must not freeze the bot.
 */
import type { EconomicEvent } from "./data-fetcher";

export interface NewsGuardParams {
  newsGuardEnabled?: boolean;
  newsBeforeMin?: number;
  newsAfterMin?: number;
  newsGuardMonFriExtraMin?: number;
  newsOverrideEnabled?: boolean;
  newsHardBlockAfterMin?: number;
  newsConditionalAfterMin?: number;
  newsOverrideMinAuctionScore?: number;
  newsOverrideRiskFactor?: number;
  auctionConfirmFullRiskScore?: number;
}

export interface NewsGuardResult {
  blocked: boolean;
  reason: string;
  /** The event that triggered the block (if blocked). */
  event: EconomicEvent | null;
  /** True when no calendar data was available — guard failed safe (no block). */
  feedDown: boolean;
  /** True when today is Monday or Friday (UTC) — extra-caution day. */
  cautionDay: boolean;
  /** Effective window minutes actually applied. */
  windowBeforeMin: number;
  windowAfterMin: number;
}

export type NewsEntryPhase = "open" | "pre_event" | "hard_reaction" | "post_event_conditional";

export interface NewsEntrySetupContext {
  signalKind?: string;
  auctionEnabled?: boolean;
  auctionAction?: "full" | "reduce" | "block";
  auctionScore?: number;
  auctionRiskMultiplier?: number;
}

export interface NewsEntryPolicyResult {
  blocked: boolean;
  phase: NewsEntryPhase;
  reason: string;
  event: EconomicEvent | null;
  feedDown: boolean;
  cautionDay: boolean;
  minutesFromEvent: number | null;
  riskMultiplier: number;
}

function impactOf(ev: EconomicEvent): string {
  return String(ev.impact || "").toLowerCase();
}

function effectiveNewsWindows(params: NewsGuardParams, now: Date) {
  const day = now.getUTCDay();
  const cautionDay = day === 1 || day === 5; // Monday or Friday (UTC)
  const extraMin = cautionDay ? Math.max(0, Number(params.newsGuardMonFriExtraMin ?? 30)) : 0;
  const beforeMin = Math.max(0, Number(params.newsBeforeMin ?? 30)) + extraMin;
  const afterMin = Math.max(0, Number(params.newsAfterMin ?? 30)) + extraMin;
  return { day, cautionDay, beforeMin, afterMin };
}

function qualifiesForNewsGuard(ev: EconomicEvent, cautionDay: boolean): boolean {
  const impact = impactOf(ev);
  return impact === "high" || (cautionDay && impact === "medium");
}

/**
 * Pure, testable guard evaluation. Blocks new entries when `now` falls within
 * the blackout window around a qualifying calendar event.
 */
export function evaluateNewsGuard(
  events: EconomicEvent[] | null | undefined,
  params: NewsGuardParams,
  now: Date = new Date(),
): NewsGuardResult {
  const { day, cautionDay, beforeMin, afterMin } = effectiveNewsWindows(params, now);

  const base: Omit<NewsGuardResult, "blocked" | "reason" | "event" | "feedDown"> = {
    cautionDay,
    windowBeforeMin: beforeMin,
    windowAfterMin: afterMin,
  };

  // Guard disabled by the operator → never blocks.
  if (params.newsGuardEnabled === false) {
    return { ...base, blocked: false, reason: "news guard disabled", event: null, feedDown: false };
  }
  // Zero-width window → nothing can block.
  if (beforeMin <= 0 && afterMin <= 0) {
    return { ...base, blocked: false, reason: "blackout window is zero", event: null, feedDown: false };
  }
  // FAIL-SAFE: no calendar data → log-and-trade, never block.
  if (!events || events.length === 0) {
    return {
      ...base,
      blocked: false,
      reason: "calendar feed unavailable — trading normally (fail-safe)",
      event: null,
      feedDown: true,
    };
  }

  const nowMs = now.getTime();
  for (const ev of events) {
    const impact = impactOf(ev);
    // High-impact events always guard; on Mon/Fri medium-impact do too.
    if (!qualifiesForNewsGuard(ev, cautionDay)) continue;
    const et = new Date((ev as any).timestamp || (ev as any).date).getTime();
    if (isNaN(et)) continue;
    if (nowMs >= et - beforeMin * 60_000 && nowMs <= et + afterMin * 60_000) {
      const minsAway = Math.round((et - nowMs) / 60_000);
      const when = minsAway >= 0 ? `in ${minsAway} min` : `${-minsAway} min ago`;
      return {
        ...base,
        blocked: true,
        reason: `${ev.event} (${impact} impact) ${when}${cautionDay ? ` — ${day === 1 ? "Monday" : "Friday"} widened window ±${beforeMin}/${afterMin} min` : ` — window ±${beforeMin}/${afterMin} min`}`,
        event: ev,
        feedDown: false,
      };
    }
  }

  return { ...base, blocked: false, reason: "no qualifying news nearby", event: null, feedDown: false };
}

/**
 * Staged entry policy for live S/R trading around news:
 * - before the event: hard block
 * - first reaction after the event: hard block
 * - settled post-news window: allow only strong non-bounce setups with auction
 *   confirmation, and force reduced risk
 */
export function evaluateNewsEntryPolicy(
  events: EconomicEvent[] | null | undefined,
  params: NewsGuardParams,
  setup: NewsEntrySetupContext | null = null,
  now: Date = new Date(),
): NewsEntryPolicyResult {
  const { cautionDay, beforeMin, afterMin } = effectiveNewsWindows(params, now);
  const hardAfterMin = Math.max(0, Number(params.newsHardBlockAfterMin ?? 10));
  const conditionalAfterMin = Math.max(afterMin, Math.max(0, Number(params.newsConditionalAfterMin ?? 60)));
  const overrideEnabled = params.newsOverrideEnabled !== false;
  const overrideRisk = Math.max(0.1, Math.min(1, Number(params.newsOverrideRiskFactor ?? 0.5)));
  const minAuctionScore = Math.max(0, Math.min(100, Number(params.newsOverrideMinAuctionScore ?? params.auctionConfirmFullRiskScore ?? 55)));

  const open = (reason: string, feedDown = false): NewsEntryPolicyResult => ({
    blocked: false,
    phase: "open",
    reason,
    event: null,
    feedDown,
    cautionDay,
    minutesFromEvent: null,
    riskMultiplier: 1,
  });

  if (params.newsGuardEnabled === false) return open("news guard disabled");
  if (beforeMin <= 0 && conditionalAfterMin <= 0) return open("news windows are zero");
  if (!events || events.length === 0) {
    return open("calendar feed unavailable - trading normally (fail-safe)", true);
  }

  const nowMs = now.getTime();
  let candidate: { event: EconomicEvent; minutesFromEvent: number; impact: string } | null = null;
  for (const ev of events) {
    if (!qualifiesForNewsGuard(ev, cautionDay)) continue;
    const et = new Date((ev as any).timestamp || (ev as any).date).getTime();
    if (isNaN(et)) continue;
    const minutesFromEvent = (nowMs - et) / 60_000;
    const insideBefore = minutesFromEvent < 0 && Math.abs(minutesFromEvent) <= beforeMin;
    const insideAfter = minutesFromEvent >= 0 && minutesFromEvent <= conditionalAfterMin;
    if (!insideBefore && !insideAfter) continue;
    if (!candidate || Math.abs(minutesFromEvent) < Math.abs(candidate.minutesFromEvent)) {
      candidate = { event: ev, minutesFromEvent, impact: impactOf(ev) };
    }
  }

  if (!candidate) return open("no qualifying news nearby");

  const eventName = candidate.event.event;
  const roundedMins = Math.round(Math.abs(candidate.minutesFromEvent));
  if (candidate.minutesFromEvent < 0) {
    return {
      blocked: true,
      phase: "pre_event",
      reason: `${eventName} (${candidate.impact} impact) in ${roundedMins} min - pre-news hard block`,
      event: candidate.event,
      feedDown: false,
      cautionDay,
      minutesFromEvent: candidate.minutesFromEvent,
      riskMultiplier: 0,
    };
  }

  if (candidate.minutesFromEvent <= hardAfterMin) {
    return {
      blocked: true,
      phase: "hard_reaction",
      reason: `${eventName} (${candidate.impact} impact) ${roundedMins} min ago - first reaction hard block`,
      event: candidate.event,
      feedDown: false,
      cautionDay,
      minutesFromEvent: candidate.minutesFromEvent,
      riskMultiplier: 0,
    };
  }

  const kind = String(setup?.signalKind ?? "");
  const structureSignal = kind === "breakout" || kind === "reversal" || kind === "displacement";
  const auctionOk = setup?.auctionEnabled === true
    && setup.auctionAction !== "block"
    && Number(setup.auctionScore ?? -1) >= minAuctionScore;

  if (overrideEnabled && structureSignal && auctionOk) {
    return {
      blocked: false,
      phase: "post_event_conditional",
      reason: `${eventName} (${candidate.impact} impact) ${roundedMins} min ago - confirmed post-news ${kind} allowed at reduced risk`,
      event: candidate.event,
      feedDown: false,
      cautionDay,
      minutesFromEvent: candidate.minutesFromEvent,
      riskMultiplier: Math.min(overrideRisk, Math.max(0.1, Math.min(1, Number(setup?.auctionRiskMultiplier ?? 1)))),
    };
  }

  const why = !overrideEnabled
    ? "override disabled"
    : !structureSignal
      ? "requires breakout/reversal/displacement, not bounce or no signal"
      : `requires auction score >= ${minAuctionScore}`;
  return {
    blocked: true,
    phase: "post_event_conditional",
    reason: `${eventName} (${candidate.impact} impact) ${roundedMins} min ago - post-news conditional block (${why})`,
    event: candidate.event,
    feedDown: false,
    cautionDay,
    minutesFromEvent: candidate.minutesFromEvent,
    riskMultiplier: 0,
  };
}

export interface NewsRiskSummary {
  /** One-line headline for logs/briefing header. */
  headline: string;
  /** Full plain-text section for briefing / AI prompts. */
  text: string;
  /** Today's qualifying events (high always, medium included on Mon/Fri). */
  todaysEvents: { event: string; time: string; impact: string; hoursAway: number }[];
  mondayGapRisk: boolean;
  fridayEventRisk: boolean;
  feedDown: boolean;
}

/**
 * Build the "today's headline risks" section: today's high/medium-impact
 * calendar events plus explicit Monday-gap / Friday flags.
 */
export function buildNewsRiskSummary(
  events: EconomicEvent[] | null | undefined,
  now: Date = new Date(),
): NewsRiskSummary {
  const day = now.getUTCDay();
  const mondayGapRisk = day === 1;
  const fridayEventRisk = day === 5;
  const cautionDay = mondayGapRisk || fridayEventRisk;

  if (!events || events.length === 0) {
    const headline = "News calendar UNAVAILABLE — headline risk unknown; guard is failing safe (trading normally).";
    return {
      headline,
      text: `NEWS RISK: ${headline}${cautionDay ? ` NOTE: today is ${mondayGapRisk ? "MONDAY (weekend-gap risk)" : "FRIDAY (NFP/position-squaring risk)"} — extra caution warranted even without a calendar.` : ""}`,
      todaysEvents: [],
      mondayGapRisk,
      fridayEventRisk,
      feedDown: true,
    };
  }

  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dayEnd = dayStart + 24 * 60 * 60 * 1000;
  const todays = events
    .filter(ev => {
      const impact = impactOf(ev);
      if (!(impact === "high" || (cautionDay && impact === "medium"))) return false;
      const et = new Date((ev as any).timestamp || (ev as any).date).getTime();
      return !isNaN(et) && et >= dayStart && et < dayEnd;
    })
    .map(ev => {
      const et = new Date((ev as any).timestamp || (ev as any).date);
      return {
        event: ev.event,
        time: `${String(et.getUTCHours()).padStart(2, "0")}:${String(et.getUTCMinutes()).padStart(2, "0")} UTC`,
        impact: impactOf(ev),
        hoursAway: Math.round(((et.getTime() - now.getTime()) / 3_600_000) * 10) / 10,
      };
    })
    .sort((a, b) => a.hoursAway - b.hoursAway);

  const flags: string[] = [];
  if (mondayGapRisk) flags.push("MONDAY: weekend-gap risk — headlines from the weekend can gap price through S/R levels at the open");
  if (fridayEventRisk) flags.push("FRIDAY: NFP/position-squaring risk — headline shocks and end-of-week flows can blow through levels");

  let headline: string;
  if (todays.length === 0) {
    headline = cautionDay
      ? `No high/medium-impact events scheduled today, but it is ${mondayGapRisk ? "a MONDAY (gap risk)" : "a FRIDAY (squaring risk)"} — stay cautious.`
      : "No high-impact economic events scheduled today.";
  } else {
    headline = `${todays.length} headline event${todays.length > 1 ? "s" : ""} today: ${todays.map(e => `${e.event} at ${e.time}`).join("; ")}.`;
  }

  const lines = [
    `NEWS RISK (lead with this): ${headline}`,
    ...flags.map(f => `- ${f}`),
    ...todays.map(e => `- ${e.event} [${e.impact.toUpperCase()}] at ${e.time} (${e.hoursAway >= 0 ? `${e.hoursAway}h away` : `${-e.hoursAway}h ago`}) — new entries pause inside the pre-news blackout window`),
  ];

  return {
    headline,
    text: lines.join("\n"),
    todaysEvents: todays,
    mondayGapRisk,
    fridayEventRisk,
    feedDown: false,
  };
}
