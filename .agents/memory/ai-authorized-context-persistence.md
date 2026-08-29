---
name: AI authorized-context persistence
description: Why the AI appears to "forget"/"ignore" agreed strategy, and the rule that user-authorized context must be DB-persisted.
---

# AI "memory reset" / ignoring the authorized plan

**Symptom the user reports:** the AI "forgot the strategy we discussed", "ignored the
authorized plan", "none of the chats are getting saved", or silently reverted to a
different/more-conservative strategy.

**Root cause:** any AI context that lived only in process memory is wiped on every
production restart. Production restarts periodically (Reserved VM redeploys/maintenance),
so an authorized plan or conversation discussed in one session is gone after the next
reboot — the AI then acts without that context and looks like it "ignored" the user.

**Rule / how to apply:** anything the user authorizes or agrees to in conversation
(chat history, an approved trade plan, an agreed parameter set) must be persisted to the
DB, not held in an in-memory array. When adding any new AI/session state, ask "does this
survive a restart?" If not, persist it.

**Related but distinct:** the live strategy the bot actually runs comes from the
`locked_params` DB row (`key='current'`). The chat AI can overwrite it via
apply-locked-params, e.g. swapping the permissive learning-mode plan for a *selective*
backtest champion (wide `midpointBandPct` ~0.1, `maxConsecutiveLosses` 2, high
`expansionThreshold`) — which then trades rarely/never even though `peakHoursEnabled`
is false. When the user says "it put the restriction back / took zero trades", check the
live `locked_params` first, not just the peak/avoid-hours flags.

**Prod state note:** `executeSql(environment:"production")` is READ-ONLY, so live
`locked_params` cannot be changed from dev — change it via a deployed code upgrade flag
(the `_vNApplied` pattern in `locked-params.ts`) or have the user adjust it in the app.
