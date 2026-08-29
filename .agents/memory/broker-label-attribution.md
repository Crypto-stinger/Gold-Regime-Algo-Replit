---
name: Broker label attribution
description: Durable linkage between a submitted trading decision and its broker position across asynchronous events and restarts.
---

Every broker-bound entry decision must persist the unique client order label before submission, then resolve fills and restart recovery by that label. Do not use a mutable “last decision” value or the first current broker position.

**Why:** fills, rejections, and reconciliation can arrive out of order; manual or pre-existing positions may coexist, and a process restart erases in-memory correlation. Positional or global attribution can quietly record the wrong outcome.

**How to apply:** on a label match, persist both the decision-to-position link and the trade-to-decision link. Fail closed when matching is absent or ambiguous. Finalize and clear an unsubmitted decision on every veto or pre-submit failure.