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

## Stale-knowledge watchdog signal
The strict output validator fails safe (keeps prior doc), so a benign formatting drift could let the learned edge silently stop evolving. The watchdog (`checkLearnedEdge`) surfaces this as a System Health check, and the classification MUST stay three-way distinct:
- **Poison** (rejection reason matches injection/reveal/exfiltrate/etc) → **error** so a real attack is noticeable, not a quiet warn.
- **Formatting drift** (rejected N× but not poison) → **warn** "not updating".
- **No new source material** (benign, tracked via `lastNoMaterialReason` in strategy-learner) → **warn** but explicitly "not a failure" — do NOT report it as "distillation may be silently failing", that misattributes a benign empty-input pause as a bug.

**Why:** consecutive-rejection count alone can't tell poison from drift, and an aged doc alone can't tell "nothing to learn" from "loop broken". Only sustained stalls alert (threshold `LEARNED_EDGE_MAX_REJECTIONS`); one-off rejections don't spam. `getDistillRejectionStats()` is the single source the watchdog reads; clear both rejection AND no-material markers on a successful save.

- **Sticky security markers must also be PERSISTED, not memory-only.** Prod restarts every 1-2h, so an in-memory-only 48h poison marker gets wiped long before an operator looks. The poison rejection also writes a timestamped `ai_learnings` row (category `poison_rejection`) via a direct INSERT — deliberately NOT `saveLearning`, whose dedupe reinforces without refreshing `created_at`, which would anchor the alert window to the FIRST attempt. The watchdog reads whichever marker (memory or DB) is most recent, falling back to memory on DB failure — never less visibility.
- **Security signals must be STICKY, never "last reason wins".** A single poison rejection followed by benign rejections (or a success) overwrites `lastRejectionReason`, which would silently downgrade the alert. The learner keeps a separate timestamped poison marker that later benign events and successful saves do NOT clear; the watchdog escalates to error while it is recent (48h window). General rule: any "latest failure reason" field that mixes security and benign failures needs a parallel sticky marker for the security class.
