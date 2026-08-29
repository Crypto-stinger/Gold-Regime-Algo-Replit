---
name: Giving the AI durable knowledge / reference docs
description: Why chat file upload is ephemeral and how to make reference knowledge permanent for the AI
---

# AI chat file upload is EPHEMERAL — not a knowledge base

When the user wants to "give the AI ideas" from a document/PDF, do NOT rely on the
chat file-upload path. Uploaded files are appended in-memory to a single chat request
(`getChatResponse` in ai-advisor.ts) and forgotten after that turn — nothing persists.

**Durable approach:** distill the source into a curated text constant
(`server/knowledge.ts` → `GOLD_TRADING_PLAYBOOK`) and inject it into the AI prompt
builders that matter — `buildChatSystemPrompt()` (live chat) and the `getDailyAnalysis()`
daily-review prompt. The constant is plain text, easy to edit, and reversible.

**Why curate, not dump:** the same block is injected into two high-frequency prompt
paths, so a 12-page dump adds token cost/latency and noise on every call. Keep it to
high-signal principles.

**Alignment guard:** any general "trading wisdom" you inject can subtly bias the AI.
The bot is in V12 Learning Mode (trade MORE to gather data), so the playbook leads with
a note that the wisdom is judgement to apply WITHIN that goal, not a reason to become
selective and stop trading. When adding reference knowledge, always reconcile its tone
with the current strategy objective.
