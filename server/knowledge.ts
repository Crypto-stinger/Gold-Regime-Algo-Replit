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
