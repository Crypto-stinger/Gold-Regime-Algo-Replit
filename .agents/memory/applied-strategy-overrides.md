---
name: Applied strategy overrides V12 in prod
description: Why the live bot can silently stop running V12 Learning Mode
---

The `_v12Applied` (and earlier `_vNApplied`) flags only gate a ONE-TIME merge of that version's deltas into locked_params. They do NOT pin the values. Applying an AI-optimized/backtest-champion strategy at runtime (via updateLockedParams / "apply strategy") overwrites params and persists them in the **production** DB.

**Observed (June 2026):** prod locked_params had `_appliedStrategyName: "AI Optimized R/DD 729.0 (14032% ret)"` which set `peakHoursEnabled=true` (hours [7,8,9,13,14,15] UTC) and `maxDailyLossPct=2`, even though `_v12Applied=true`. Result: the live bot was skipping with `outside_peak_hours` ~44x/week and was far more restrictive than the V12 Learning Mode the user believed was running.

**How to apply:** Never assume the README's "active strategy" reflects production. Query prod with the database skill (`SELECT value FROM locked_params WHERE key='current'`, environment:"production") and check `_appliedStrategyName`/`peakHoursEnabled`/`maxDailyLossPct` before reasoning about why the live bot is/isn't trading. Production locked_params can only be changed through the running app (read-only from agent tools).
