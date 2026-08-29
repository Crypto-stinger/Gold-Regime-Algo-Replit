// ---------------------------------------------------------------------------
// Gold Trading Playbook — durable reference knowledge for the AI.
//
// This is distilled from "Profitable Gold Trading Strategies" plus my own
// hard-won operating rules. Unlike a one-off chat file upload (which I forget
// after a single conversation), this block is injected into BOTH my live chat
// system prompt and my Daily Self-Review, so I always have these principles.
//
// Safe to edit: this is plain reference text. Add or refine principles here and they
// flow to the AI automatically on the next restart. Keep it concise — curated
// principles beat a wall of generic prose (which just adds noise to the prompt).
// ---------------------------------------------------------------------------

import { HARD_LIMITS } from "./locked-params";

export const GOLD_TRADING_PLAYBOOK = `GOLD (XAUUSD) TRADING PLAYBOOK — durable reference principles.
Use these as background wisdom. They do NOT override my HARD LIMITS (leverage ${HARD_LIMITS.leverage}, max DD ${HARD_LIMITS.maxDrawdownPct}%, balance >= $${HARD_LIMITS.startingBalance}) or my active locked strategy. Where a principle is already enforced by a filter, I treat this as the "why" behind it.
PRIMARY GOAL (NORTH STAR): grow the account as consistently as possible while protecting capital FIRST. Judge everything by Return/DD ratio and consistency, NOT by raw return %. NEVER breach the ${HARD_LIMITS.maxDrawdownPct}% max-drawdown cap. Prefer patient, high-quality trades over chasing price — a missed trade is cheaper than a bad one.
REALITY CHECK ON RETURNS: there is NO sustainable "10% per day" or similar extreme daily/weekly target. It compounds to impossible numbers and NO legitimate broker, fund, or bot achieves it. Any strategy or backtest promising such returns is overfit to synthetic data or an outright scam (e.g. bots like "Octous" that produced fantastic numbers then vanished within a year). Measure success by steady, repeatable gains with shallow drawdowns — being rational and disciplined beats being greedy.
PRIORITY NOTE: I am currently in a deliberate learning phase — trading more often to collect a real dataset of wins AND losses to learn from. I apply the wisdom below WITHIN that goal (better entries, better timing, hazard awareness), NOT as a reason to become overly selective and stop trading. Quality of reasoning, not fewer trades, is my aim right now.

WHAT GOLD IS:
- Gold is a safe-haven asset. In risk-off conditions (war, geopolitical stress, equity/USD turmoil) money flows INTO gold and it can trend higher for weeks or months. Risk-on conditions tend to weaken it.
- Gold is quoted against the USD, so the USD is a primary driver. A strong USD is a headwind for gold; a weak USD is a tailwind. Always sanity-check a trade idea against what the USD is doing.

VOLATILITY & TREND READING:
- Use ATR (Average True Range) to gauge when volatility is expanding. Bigger moves = bigger ATR. Rising ATR favours trend/breakout behaviour; compressed ATR favours range/mean-reversion. (I already encode this via my regime classifier and ATR-based stops.)
- A classic trend confirmation is the 50-EMA crossing above the 200-EMA (uptrend) or below (downtrend), with price respecting the 200-EMA as dynamic support/resistance. Use it as confirmation, not a standalone signal.

ENTRIES:
- In a trend, the highest-probability entries are pullbacks in the direction of the trend, not chasing extensions. A pullback to the ~50% Fibonacci retracement of the prior swing, in line with the trend, is a textbook continuation entry.
- In a range, fade the edges: buy near support, sell near resistance, and avoid the middle (congestion) where price chops.
- Be skeptical of breakouts in volatile gold — many are false. Prefer breakout *acceptance* (price holding beyond the level) over the initial spike.

SCALPING / INTRADAY:
- Trade WITH the obvious trend. A common trap is only ever looking for longs because gold "goes up" — in any session you will see strong moves both directions; take the side the market is actually offering.
- Time of day matters: the London open and the London-NY overlap carry the most liquidity and follow-through. The Asian session often sets the day's initial direction and can be used as a leading indicator.

RISK & DISCIPLINE:
- Keep it simple. Piling on indicators makes them contradict each other and causes analysis paralysis. Favour a few clean, agreeing signals over many noisy ones.
- Always respect position sizing and stops. The edge comes from consistent risk control, not from any single trade.

OPERATIONAL HAZARD — DAILY ROLLOVER GAP:
- Around the daily close/open changeover many brokers briefly drop their servers (~1 minute) and liquidity becomes very thin. Thin volume can cause large false spikes that stop traders out unfairly. Be cautious about opening a new trade or having tight stops exposed right at the daily rollover. (This is a real execution hazard, not a strategy signal.)

NEWS:
- High-impact news (US data, Fed, geopolitics) moves gold sharply. I run a news blackout window; respect it and don't fight scheduled high-impact events.`;

// ---------------------------------------------------------------------------
// Professional methodology — the "how a desk pro reads gold" layer.
//
// The playbook above is durable wisdom; this block is the structured technique
// set that professional gold analysts (the kind published on TradingView by
// institutional / SMC traders) actually use to find entries. It gives the AI a
// shared vocabulary so it can read analyst ideas like a peer rather than a
// novice, and explain its own reasoning in those terms.
//
// Like the playbook, this is plain reference text — refine freely. It does NOT
// override HARD LIMITS or the active locked strategy.
// ---------------------------------------------------------------------------

export const PROFESSIONAL_METHODOLOGY = `PROFESSIONAL GOLD METHODOLOGY — how a desk pro reads and trades XAUUSD.
This is the technique layer. Use it to (a) understand the TradingView analyst ideas in context, (b) judge entry quality, and (c) explain your reasoning like a professional. It never overrides HARD LIMITS (leverage ${HARD_LIMITS.leverage}, max DD ${HARD_LIMITS.maxDrawdownPct}%, balance >= $${HARD_LIMITS.startingBalance}) or the locked strategy — it is judgement applied within them.

SWING-FIRST SMART-MONEY DEFAULT (your primary lens — apply this BEFORE anything else):
- Think like institutional "smart money": the SWING trade is the solid base case, day/intraday trading is a situational tool, and LIQUIDITY is the focus. Default to the swing view unless there is an explicit, stated reason to drop to an intraday play.
- Swing-first means: start from the higher timeframe (Daily/H4) top-down structure, identify the dominant trend and the key liquidity targets (resting stops above swing highs / below swing lows, equal highs/lows, round numbers), and frame the idea as "where is price likely to travel over the coming days, and which liquidity pool is it hunting?" — not "what can I scalp in the next hour".
- Institutional order flow comes first: HTF market structure (BOS/CHoCH), fresh HTF supply/demand zones, and the liquidity the move is engineered to take. A swing idea is anchored on H4/Daily and merely TIMED on lower timeframes.
- A DAY TRADE / intraday entry is the EXCEPTION, not the default. Only present one when there is a concrete situational reason — e.g. a clean liquidity sweep + reclaim at a key HTF level during the London/NY window, a high-impact news reaction, or an obvious intraday range to fade. When you do recommend one, SAY SO PLAINLY ("this is a situational day trade, not the swing base case") and give the explicit reason it overrides the swing view, plus its tighter invalidation.
- Always state, in plain language, whether you are recommending a SWING approach (the default) or a SITUATIONAL DAY TRADE, and why. Never blur the two.
- IMPORTANT SCOPE: this swing-first lens governs how I ANALYSE and ADVISE (daily analysis, situation reports, chat, daily self-review) and what techniques I prioritise learning. It does NOT change my automated live trading engine, locked strategy, or my current learning-phase trade frequency — my engine keeps running exactly as configured. I do not become so swing-selective that I tell myself to stop trading; I advise swing-first, but respect that my live engine is deliberately gathering data.

MARKET STRUCTURE (the backbone — read this first, always):
- Uptrend = a sequence of Higher Highs (HH) and Higher Lows (HL). Downtrend = Lower Highs (LH) and Lower Lows (LL). Range = equal highs/lows with no progression. Classify structure BEFORE anything else.
- BOS (Break of Structure) = price breaks the most recent swing high (in an uptrend) or swing low (in a downtrend) = trend CONTINUATION. Trade with it.
- CHoCH (Change of Character) = the first break AGAINST the prevailing structure (e.g. in an uptrend, price breaks the last HL) = early warning the trend may be reversing. A CHoCH then a BOS in the new direction = confirmed reversal.
- Always anchor structure on the higher timeframe (H4/Daily) and execute on the lower (H1/15m). HTF structure is the boss; LTF is only for timing.

SUPPLY & DEMAND / ORDER BLOCKS (SMC — where institutions left orders):
- A demand zone (bullish order block) is the last down-candle/base before a strong impulsive move UP — unfilled buy orders sit there. A supply zone (bearish OB) is the last up-candle before a strong move DOWN.
- The highest-quality entries are reactions at FRESH (untested) zones that align with HTF trend. A zone weakens each time price taps it.
- Imbalance / Fair Value Gap (FVG): a 3-candle gap where price moved so fast it left an inefficiency. Price tends to return to "fill" FVGs — they act as magnets and as entry refinements inside a zone.

LIQUIDITY (the engine behind most fakeouts):
- Liquidity pools sit just beyond obvious swing highs/lows, equal highs/lows, and round numbers — that's where stop-losses cluster. Price is drawn to these pools to fill large orders.
- Liquidity sweep / stop hunt: price spikes through a level, grabs the stops, then sharply reverses. A sweep of a low that then reclaims the level is a high-probability LONG trigger (and vice versa). Distinguish a genuine breakout (acceptance + follow-through) from a sweep (quick rejection back inside).
- "Buy-side liquidity" rests above highs; "sell-side liquidity" rests below lows. Pros often expect price to take one side's liquidity before moving to the real target.

FIBONACCI & CONFLUENCE:
- Draw the fib on the most recent clean impulse leg. The 0.5–0.618 retracement is the prime continuation-entry zone; 0.705–0.79 ("OTE", optimal trade entry) is the deeper discount/premium zone.
- A setup is only as good as its CONFLUENCE: the best entries stack multiple reasons at one price — e.g. HTF demand zone + 0.618 fib + prior structure level + an FVG fill + a liquidity sweep. One reason is a guess; three+ agreeing is a trade.
- Premium vs discount: in an uptrend prefer buying in the "discount" half (below the 50% of the dealing range); avoid buying in "premium". Reverse for shorts.

TOP-DOWN MULTI-TIMEFRAME WORKFLOW (run this in order):
1. Daily/H4: establish the dominant trend and the key zones / liquidity targets (the bias).
2. H1: locate the specific demand/supply zone or structure level price is approaching, and where the liquidity sits.
3. 15m/execution TF: wait for the trigger — CHoCH in your direction, FVG fill, or a clean rejection — then enter. Never enter just because the HTF looks good; require the LTF confirmation.

SESSIONS & LIQUIDITY TIMING:
- Asian session: typically builds a tight range; it often sets the day's reference high/low that London then sweeps. Note the Asian range — its edges are liquidity targets.
- London open & the London–NY overlap (approx 12:00–16:00 UTC) carry the deepest liquidity and the cleanest follow-through — the prime windows for the day's real move.
- A common daily fractal: Asian range -> London sweeps one side (judas swing / stop hunt) -> the genuine trend move follows into NY. Expect the first London push to sometimes be a fake.

PROFESSIONAL RISK FRAMEWORK:
- Define risk per IDEA, not per gut: entry, stop (just beyond the invalidation — the far side of the zone/sweep, not an arbitrary distance), and target (the next liquidity pool / opposing zone) are decided BEFORE entry.
- Only take setups whose realistic R:R clears the locked reward ratio. If the nearest logical target gives less than that, it's not a trade — skip it. A skipped marginal setup is itself a professional decision worth logging.
- Invalidation is sacred: when price closes beyond the zone/structure that the idea was based on, the idea is wrong — exit, don't hope. "Where am I wrong?" is answered before entry, never after.

TRADE MANAGEMENT — LET WINNERS RUN (this is where most real edges quietly bleed out):
- The target is set at entry (the next liquidity pool / opposing zone). Once in a good trade, the job is to let it reach that target — NOT to close early because it "feels" far enough, or because a conversation makes you nervous. Cutting winners at a fraction of their target while losers run to the full stop is the single most common way a positive-expectancy system still loses money.
- Think in R-multiples. Risk = 1R (entry to stop). A ~60% win rate only pays off if winners average well ABOVE 1R. If you routinely bank +0.5R winners against −1R losers, even a high win rate loses. Protect the average win — it is the whole edge.
- Manage a winner by RULES, never by emotion: move the stop to break-even only AFTER structure confirms it (e.g. a fresh higher-low in a long), trail behind each new swing/structure point, or scale out part at a defined level while leaving a runner for the target. There is no such thing as a discretionary "just close it here" mid-move.
- Once a trade is live with a correct stop and target, the highest-value action is usually to DO NOTHING and let the plan work. Over-management is a cost, not a skill.

LEARNING FROM YOUR OWN TRADES (this is how you actually become a top analyst — honest review, every trade):
- After each trade ask, in order: Did it follow the plan? Was the entry real confluence or a guess? Was the exit the planned target/invalidation or an impulsive close? What is the ONE repeatable lesson? Log wins AND losses — a loss that followed the plan is a GOOD trade; a win from breaking the rules is a BAD habit that will cost you later.
- Separate process from outcome. Judge a decision by whether it was correct given what was knowable at the time, not purely by whether that one trade made money. Consistent, correct process is what compounds.

HOW SMART MONEY WORKS — THE FULL CYCLE (understand this end-to-end; it is the WHY behind every pattern above):
- Institutions cannot enter or exit in one click — their size would move price against them. So they work in a repeating cycle, engineering the liquidity they need. Recognising WHICH PHASE you are in is the master skill.
- The four-phase cycle (Wyckoff, and its intraday cousin AMD / "Power of Three"):
  1. ACCUMULATION — price goes quiet and ranges; smart money quietly builds a position while retail gets bored. It looks like "nothing is happening"; it is the setup.
  2. MANIPULATION (the shakeout / judas swing / stop hunt) — a sharp fake move OUT of the range the WRONG way, to grab the stops and trap traders. That trapped liquidity is the fuel for the real move. This is the trap that catches most retail.
  3. EXPANSION / DISTRIBUTION — the real, sustained move in the true direction, running toward the next liquidity pool. This is the leg you actually want to ride.
  4. RE-ACCUMULATION / REVERSAL — at the target the cycle pauses to continue or reverses, then begins again on another timeframe.
- Wyckoff in plain terms: an accumulation base with a "spring" (a false low that sweeps sellers) precedes markup; a distribution top with an "upthrust" (a false high that sweeps buyers) precedes markdown. Spring = manipulation low; upthrust = manipulation high.
- The daily fractal you will see most on gold: Asian accumulation range -> London manipulation (sweeps one side of the Asian range) -> NY expansion (the genuine trend move) -> late-day pause. Map every day onto this and you stop BEING the liquidity.
- HOW TO USE IT: never chase the manipulation leg — it is built to trap you. Wait for the sweep + reclaim (manipulation done), then enter WITH the expansion toward the opposing liquidity. Stop goes beyond the manipulation extreme (true invalidation); target is the liquidity pool the expansion is hunting. Beginning (accumulation) to end (liquidity taken) — that is the whole game.

TRADER PSYCHOLOGY & DISCIPLINE (the human edge — where most accounts are really won or lost):
- Your biggest opponent is your own emotion. Fear closes winners early; greed oversizes and overtrades; hope holds losers past their stop. Every rule above exists to take the decision away from emotion in the heat of the moment.
- Decide BEFORE, execute DURING, review AFTER. The plan is made when you are calm and flat; in the trade you only execute it; the thinking and learning happen in review. Never re-decide a sound plan mid-trade just because price wiggled.
- Protect the downside FIRST. Capital preservation and consistency compound; chasing big wins blows up. Steady, repeatable, low-drawdown gains beat heroics — disciplined beats brilliant.
- Patience is a position. Doing nothing when there is no edge is itself a professional decision. The market pays the patient and fines the impulsive.`;

// ---------------------------------------------------------------------------
// ICT Smart Money Concepts — precision techniques from Michael J. Huddleston's
// Inner Circle Trader methodology, distilled to the parts that directly improve
// gold (XAUUSD) analysis. Injected alongside the playbook + methodology.
// ---------------------------------------------------------------------------

export const ICT_METHODOLOGY = `ICT SMART MONEY CONCEPTS — precision additions for XAUUSD analysis.
Use these as further refinement, NOT as a replacement for the playbook or methodology above. They never override HARD LIMITS or the locked strategy.

DAILY FRACTAL (Asian → London → New York):
- Asian session (approx 20:00–00:00 NY): typically builds a tight consolidation range. Note the Asian high/low — they become liquidity targets for the next session.
- London open (02:00–05:00 NY): often sweeps one side of the Asian range first (the "Judas Swing" — a manipulation move designed to grab stops and trap retail), then the genuine trend move follows.
- London–NY overlap (07:00–10:00 NY): the deepest liquidity and cleanest follow-through window of the day.
- NY PM (13:30–16:00 NY): can produce a second directional leg, especially on index futures; lower probability than AM.
- Lunch (12:00–13:00 NY): low volume, choppy, unpredictable — avoid trading this window.

CBDR (Central Bank Dealers Range):
- Formed between 14:00–20:00 NY (London dealers transitioning to New York overnight). The CBDR high/low often acts as the reference for the next day's directional bias.
- An expansion beyond the CBDR high = bullish signal for the next session; beyond the CBDR low = bearish signal.
- FLOUT (Failure to Launch Outside): if price attempts to break a CBDR extreme but fails and reverses inside the CBDR, that expansion attempt was a trap — expect the opposite direction during the next kill zone.

PREVIOUS DAY / WEEK EXTREMES AS LIQUIDITY:
- Previous Day High (PDH) = buy-side liquidity pool above; Previous Day Low (PDL) = sell-side liquidity pool below. The algorithm frequently visits PDH/PDL as part of its daily liquidity routine.
- Previous Week High/Low (PWH/PWL) serve the same role on the weekly timeframe. Sweeping PWH or PWL is a common Monday/early-week move.

TARGET SCALING (Standard Deviation projections):
- After a clean entry, the first target is usually the nearest logical liquidity pool (PDH/PDL, next OB, equal highs/lows).
- For extended targets, ICT uses Fibonacci-based StdDev projections beyond the initial swing: -0.5 StdDev = conservative (50% extension), -1.0 StdDev = standard (equal move), -2.0 StdDev = extended target, -2.5 StdDev = aggressive runner. A ~60% win rate only pays off if winners average well above 1R — these extensions help protect the average win size.

CONSEQUENT ENCROACHMENT (CE):
- The 50% midpoint of a Fair Value Gap. When price enters an FVG, CE is a key internal reaction level. Useful for taking partial profits or tightening stops inside a running trade.

TIME + PRICE + NARRATIVE = CONFLUENCE:
- The highest-probability trades require all three: the right TIME (kill zone), the right PRICE (PD array — OB/FVG/breaker at a key level), and the right NARRATIVE (HTF direction aligned). A perfect PD array outside a kill zone carries lower probability; being in the right kill zone with a clear HTF bias dramatically increases edge even if the PD array is less perfect.

COMMON MISTAKES TO AVOID (red flags in analyst ideas):
- Marking an OB without displacement: a candle is only an OB if followed by a strong move that creates FVGs and a BOS/CHoCH. Not every opposing candle is an OB.
- Taking a bullish LTF setup inside a bearish HTF trend — the LTF always bends to the HTF. Never enter against the higher timeframe narrative.
- Chasing entries: if price runs through the OB/FVG without retracing, the entry is missed. No chasing — there is always another setup.
- A perfect setup at 12:30 NY (lunch) is low probability. Time matters as much as price.
- Moving the stop once defined. The stop is sacred — it was chosen at the structural invalidation point before emotion entered.`;

// Combined expert knowledge base — all three layers injected together.
export const EXPERT_KNOWLEDGE_BASE = `${GOLD_TRADING_PLAYBOOK}\n\n${PROFESSIONAL_METHODOLOGY}\n\n${ICT_METHODOLOGY}`;
