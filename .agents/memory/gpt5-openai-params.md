---
name: gpt-5 OpenAI param constraints
description: Why gpt-5/gpt-5-mini chat.completions calls must drop temperature/max_tokens and budget reasoning tokens.
---

The gpt-5 family (gpt-5, gpt-5-mini) on the Replit OpenAI integration REJECTS
custom `temperature` and `max_tokens` with HTTP 400. Use `max_completion_tokens`
instead and omit `temperature` (default only). `response_format` (json_object)
is still fine.

**Why:** gpt-5 are reasoning models. They only accept default temperature, and
`max_tokens` was renamed to `max_completion_tokens`. Worse, the completion budget
is shared between hidden reasoning tokens and the visible answer — set it too low
and reasoning eats the whole budget, returning an EMPTY string / truncated JSON
(silent failure, not a 400). So when migrating from gpt-4o, raise the limit to
leave headroom (we roughly doubled prior values).

**How to apply:** for any `chat.completions.create` on a gpt-5* model, ensure no
`temperature`, no `max_tokens`; use `max_completion_tokens` with generous
headroom above the expected JSON size. Verify with a throwaway probe before bulk
edits — the 400s vs empty-output failure modes are different and easy to confuse.
Do NOT touch transcription models (*-transcribe) — different API surface.
