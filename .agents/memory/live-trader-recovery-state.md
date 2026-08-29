---
name: Live trader recovery state
description: Safe automatic recovery rules for a stopped live trader after broker reconnect or startup failure.
---

An active `LiveTrader` instance that is stopped while its broker session remains connected is an unexpected partial-start/reconnect failure and should be restarted by the watchdog. A deliberately stopped trader must be represented by no active instance and must not be auto-started.

**Why:** Treating every stopped state alike leaves the automated trader dormant after a reconnect failure, while restarting every stopped state would override the operator's explicit stop action.

**How to apply:** Preserve the distinction in routes and watchdog checks: clear the active trader for operator stops; allow automatic restart only when an existing trader object is stopped and its cTrader API remains authenticated. Make the restart fail loud if `start()` returns without setting the running state.

`start()` is asynchronous, so it must carry a lifecycle generation which `stop()` invalidates. Every awaited startup step must re-check that generation before registering listeners, subscribing, or scheduling timers; all routes that replace a trader must stop the old instance first.

**Why:** checking the active instance only before or after `await start()` leaves a window where an operator stop can be overwritten by a stale initialization continuation.

**How to apply:** Test both races: a stop while the actual trader is awaiting setup must leave no listeners/timers, and a changed active-trader identity during watchdog recovery must cancel and clean up the stale instance.