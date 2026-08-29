---
name: Locked-param safety gate
description: AI direct-apply of locked params is conservative-only; loosening changes must divert to operator proposals.
---

Rule: any automated (AI-driven) path that writes locked trading params must classify each change by safety direction; changes that RELAX a safety rail (widen sessions/hours/entry window, raise risk or loss caps, lower entry-quality thresholds, weaken profit protection) require operator approval via the proposals flow. Only tightening or safety-neutral changes may apply directly. Unknown/malformed values on safety keys classify as loosening.

**Why:** the AI chat once directly disabled avoid-hours and lowered entry-quality/profit params on the live account; the directive-authority principle says the AI's control channel is conservative-only.

**How to apply:** when adding a new locked param, decide its safety direction explicitly — the inventory test fails until it is mapped or declared neutral. Extend the gate, never bypass it, for any new automated apply path (e.g. daily-review auto-apply).
