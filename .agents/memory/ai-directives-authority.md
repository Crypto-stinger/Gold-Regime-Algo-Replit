---
name: AI executive directives
description: Design constraints for the AI's real control channel (halt/block/risk_reduce) over the live trader
---
The AI (Managing Director in the user's chain of command: Chairman=user, CEO=agent, MD=AI, Engineer=bot) holds real authority via persisted directives in `ai_directives`, enforced as a hard gate in the live trader before every autonomous order.

**Rules that must not drift:**
- One-directional: directives can only make trading MORE conservative (halt, block one side, risk multiplier clamped 0.1–0.9). Never a channel to raise risk or touch HARD LIMITS.
- Auto-expire (max 48h), rationale required (≥10 chars), everything logged and revocable; daily self-review critiques the AI's own use of the authority.
- Fail-safe: if the directive check throws, the trade is SKIPPED, not allowed.
- Supersede+insert is transactional — one active directive per type.
- Rationale is AI-written text later re-injected into prompts: sanitized at write time (newlines/control chars stripped, 500-char cap) to prevent prompt-structure smuggling.

**Why:** user explicitly wants the AI to have teeth to prevent disasters, but within a strict conservative-only envelope. Any future "give the AI more power" request should extend this system, not bypass the gate.
