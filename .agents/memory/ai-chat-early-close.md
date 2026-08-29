---
name: AI chat-driven early close leak
description: Why live winners realized far below target R — the AI closed open positions when chatting, not a strategy flaw.
---

# AI chat-driven early close leak

Historical live winners realized ~+0.65R on average against a +4R designed target,
while losers ran cleanly to their full -1R broker stop. That asymmetry (cut winners,
let losers run) looked like a strategy flaw but was NOT.

**Root cause (user-confirmed):** While the user chatted with the AI advisor to
understand its reasoning, the AI would call its `execute_trade` tool. With a position
already open, that order net-closed the open winner early at whatever small profit it
sat at during the conversation. `manualTrade()` / `execute_trade` have **no
code-level guard against acting on an already-open position** — only soft prompt
guardrails ("advisor not order-taker", "never fake a close with an opposite trade").
The only real close paths in code are partial-TP (live-trader ~1097) and the
test-trade auto-close (~1930); there is NO regime/opposite-signal early-exit.

**Why it matters:** The directional edge is real (~63% win rate on 19 deduped real-
P&L trades, net-positive in R-terms). The account bled purely because winners were
cut short mid-chat. Reaching even +2R at 63% WR is strongly positive. Fix is
behavioral + a hard code guard, not a strategy redesign.

**Secondary leak:** dollar risk per trade is unequal — ATR stop distances vary widely
(~11-60 price units) but a $3000 account is pinned to the broker minimum lot, so a
wide-stop loser costs more $ than a tight-stop winner earns at the SAME R. Equalise $
risk per trade (or skip setups whose stop is too wide for min-lot sizing).

**How to apply:** Do not diagnose the strategy from historical realized R:R — it is
contaminated by chat-driven closes. Trust the win rate / directional edge. A hard
guard blocking AI-initiated orders while a position is open (or blocking opposite
entries) enforces the "make a plan, work the plan" discipline in code.
