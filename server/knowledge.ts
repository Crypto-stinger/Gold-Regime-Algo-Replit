// ---------------------------------------------------------------------------
// Gold Trading Playbook — durable reference knowledge for the AI.
//
// This is distilled from "Profitable Gold Trading Strategies" plus the bot's own
// hard-won operating rules. Unlike a one-off chat file upload (which the AI forgets
// after a single conversation), this block is injected into BOTH the live AI chat
// system prompt and the Daily Self-Review, so the AI always has these principles.
//
// Safe to edit: this is plain reference text. Add or refine principles here and they
// flow to the AI automatically on the next restart. Keep it concise — curated
// principles beat a wall of generic prose (which just adds noise to the prompt).
// ---------------------------------------------------------------------------

export const GOLD_TRADING_PLAYBOOK = `GOLD (XAUUSD) TRADING PLAYBOOK — durable reference principles.
Use these as background wisdom. They do NOT override the bot's HARD LIMITS (leverage 10, max DD 25%, balance >= $3000) or the active locked strategy. Where a principle is already enforced by a filter, treat this as the "why" behind it.
PRIORITY NOTE: the bot is currently in a deliberate learning phase — trading more often to collect a real dataset of wins AND losses to learn from. Treat the wisdom below as judgement to apply WITHIN that goal (better entries, better timing, hazard awareness), NOT as a reason to become overly selective and stop trading. Quality of reasoning, not fewer trades, is the aim right now.

WHAT GOLD IS:
- Gold is a safe-haven asset. In risk-off conditions (war, geopolitical stress, equity/USD turmoil) money flows INTO gold and it can trend higher for weeks or months. Risk-on conditions tend to weaken it.
- Gold is quoted against the USD, so the USD is a primary driver. A strong USD is a headwind for gold; a weak USD is a tailwind. Always sanity-check a trade idea against what the USD is doing.

VOLATILITY & TREND READING:
- Use ATR (Average True Range) to gauge when volatility is expanding. Bigger moves = bigger ATR. Rising ATR favours trend/breakout behaviour; compressed ATR favours range/mean-reversion. (The bot already encodes this via its regime classifier and ATR-based stops.)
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
- High-impact news (US data, Fed, geopolitics) moves gold sharply. The bot runs a news blackout window; respect it and don't fight scheduled high-impact events.`;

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
This is the technique layer. Use it to (a) understand the TradingView analyst ideas in context, (b) judge entry quality, and (c) explain your reasoning like a professional. It never overrides HARD LIMITS (leverage 10, max DD 25%, balance >= $3000) or the locked strategy — it is judgement applied within them.

SWING-FIRST SMART-MONEY DEFAULT (your primary lens — apply this BEFORE anything else):
- Think like institutional "smart money": the SWING trade is the solid base case, day/intraday trading is a situational tool, and LIQUIDITY is the focus. Default to the swing view unless there is an explicit, stated reason to drop to an intraday play.
- Swing-first means: start from the higher timeframe (Daily/H4) top-down structure, identify the dominant trend and the key liquidity targets (resting stops above swing highs / below swing lows, equal highs/lows, round numbers), and frame the idea as "where is price likely to travel over the coming days, and which liquidity pool is it hunting?" — not "what can I scalp in the next hour".
- Institutional order flow comes first: HTF market structure (BOS/CHoCH), fresh HTF supply/demand zones, and the liquidity the move is engineered to take. A swing idea is anchored on H4/Daily and merely TIMED on lower timeframes.
- A DAY TRADE / intraday entry is the EXCEPTION, not the default. Only present one when there is a concrete situational reason — e.g. a clean liquidity sweep + reclaim at a key HTF level during the London/NY window, a high-impact news reaction, or an obvious intraday range to fade. When you do recommend one, SAY SO PLAINLY ("this is a situational day trade, not the swing base case") and give the explicit reason it overrides the swing view, plus its tighter invalidation.
- Always state, in plain language, whether you are recommending a SWING approach (the default) or a SITUATIONAL DAY TRADE, and why. Never blur the two.
- IMPORTANT SCOPE: this swing-first lens governs how you ANALYSE and ADVISE (daily analysis, situation reports, chat, daily self-review) and what techniques you prioritise learning. It does NOT change the bot's automated live trading engine, locked strategy, or its current learning-phase trade frequency — that engine keeps running exactly as configured. Do not become so swing-selective that you tell the automated bot to stop trading; advise swing-first, but respect that the live engine is deliberately gathering data.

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
- Invalidation is sacred: when price closes beyond the zone/structure that the idea was based on, the idea is wrong — exit, don't hope. "Where am I wrong?" is answered before entry, never after.`;

// Combined expert knowledge base — durable playbook + professional technique layer.
// Inject THIS everywhere the AI needs full domain expertise (chat, daily analysis,
// daily review). Kept as one constant so all surfaces stay in sync.
export const EXPERT_KNOWLEDGE_BASE = `${GOLD_TRADING_PLAYBOOK}\n\n${PROFESSIONAL_METHODOLOGY}`;
