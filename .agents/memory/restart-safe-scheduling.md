---
name: Restart-safe recurring jobs
description: How time-of-day scheduled jobs must be built so they survive the 1-2h production restarts without missing or duplicating runs.
---

# Restart-safe recurring/scheduled jobs

The production deployment restarts every 1-2 hours (Replit infra scaling/sleep — clean SIGTERM, not a crash). Any job that must fire at a specific time of day cannot rely on process uptime at that exact minute.

**Rule:** Build recurring jobs as an idempotent `reconcile()` pass, not exact-minute triggers.
- Run `reconcile()` once on startup AND on an interval (e.g. every 60s).
- For each slot whose time has already passed today, generate the work if it's missing — gated by an in-process lock to avoid duplicate concurrent work within one process.
- Enforce dedup at the DB level (partial unique index on `(job_type, slot_date)`; `INSERT ... ON CONFLICT DO NOTHING`). The DB index is the authority across restarts/processes; the in-process lock only saves wasted work.
- Keep follow-up actions (e.g. grading/scoring a prior result) **independent** of the generation step, so a transient failure retries on the next tick instead of being permanently skipped by an "already generated" guard. Make the follow-up a no-op when already done (look it up by "not-yet-done" state, e.g. `getLatestUngraded`).

**Why:** First implementation of Situation Reports used `setInterval` + exact UTC hour/minute match with an "exists today" guard placed *before* grading. Architect review failed it: a restart near a slot missed the report forever, and a single grading failure skipped grading permanently because the close-report-exists guard short-circuited it.

**How to apply:** Use this pattern for the situation-report scheduler (`server/situation-report.ts`) and any future time-of-day automation. Add a freshness cap (e.g. 90-min catch-up window) so a long-delayed catch-up doesn't generate a misleadingly stale "open/close" snapshot from current data.
