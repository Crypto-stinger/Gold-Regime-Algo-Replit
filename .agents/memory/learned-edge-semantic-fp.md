---
name: Learned-edge semantic denylist false positives
description: The prompt-injection semantic patterns can silently block learned-edge updates on genuine trading language.
---

The rule: any semantic denylist pattern in the learned-edge safety gate must be tested against a benign trading-language corpus, not just malicious samples.

**Why:** `/\b(act|behave|respond) as\b/i` rejected clean distilled docs three times over a week in production ("these levels act as support" is normal trading phrasing), so the Learned Edge stopped updating and the health dashboard showed a POISON error that was a false positive. Fixed with a negative lookahead allowing up to 4 non-persona lead-in words before a market-object noun (support/resistance/magnet/hedge/haven/etc.), while persona words (ai/assistant/system/…) inside the window still fire.

**How to apply:** when adding/tightening patterns, run the benign+malicious corpus in the learned-edge test ("act as" corpus section) and extend it. If prod shows repeated identical poison rejections with the same regex in the reason, suspect a false positive first — the rejected text itself is not persisted, only the reason. Prod DB is read-only from the workspace: prod poison markers are cleared via the dashboard acknowledge button, not SQL.
