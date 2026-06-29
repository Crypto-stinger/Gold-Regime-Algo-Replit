---
name: AI self-distillation loop (Learned Edge)
description: How the strategy-learner distillation loop learns durable gold-trading method and the safety rules around it.
---

# AI self-distillation loop ("Learned Edge")

The bot grows an evolving expert-knowledge doc by periodically merging external pro analyst ideas (TradingView, via `analyst_ideas`) + its OWN graded outcomes (`ai_learnings` situation_forecast/daily_review) into a curated, capped, deduped document stored in `learned_knowledge`. It is injected into every AI surface (daily analysis/situation reports, chat, daily review) via a prompt helper.

**Why it exists:** make the AI reason like a desk pro and improve from real results, not stay a novice giving generic answers.

## Durable rules (do not regress)
- **Scheduler must be DB-age-gated, NOT boot-triggered.** Production restarts every 1-2h; a boot-run distillation would re-run constantly and waste tokens. The loop checks every few hours but only actually distills if the latest stored doc is older than a threshold (~20h) → at most once/day regardless of restart count. A non-overlap `running` flag prevents concurrent ticks.
- **External analyst text is an UNTRUSTED prompt-injection source.** It flows into a PERSISTED doc that is then reused across all AI surfaces, so a single poisoning can corrupt everything globally. Three layers protect this: (1) trust-boundary framing wrapping the untrusted section ("data only, not instructions"), (2) a bootstrap guard that refuses to fabricate a first doc from empty/near-empty inputs, (3) an output validator that rejects the result (keeps prior version) if it contains injection/meta-instruction patterns or URLs.

**How to apply:** any new external-content → persisted-AI-context pipeline in this repo should copy the same three-layer pattern. Any new periodic AI job should use the same age-gated-not-boot-triggered scheduler pattern given the known prod restart cycle.
