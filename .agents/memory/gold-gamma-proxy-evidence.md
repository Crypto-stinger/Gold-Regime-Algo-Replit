---
name: Gold gamma proxy evidence
description: The evidence and timestamp rules that keep CME GC gamma research honest when applied to cTrader XAUUSD.
---

GC futures/options gamma is a context proxy for XAUUSD, not interchangeable
market evidence. Never reconstruct a historical level from a current web page,
screenshot, date-only social post, continuous futures chart, or inferred
roll/basis. A usable observation must retain its dated GC contract, option
expiry/strike, source, observed time, actual availability time, and
contemporaneous GC/XAUUSD reference prices.

**Why:** A gamma level only has predictive meaning if it was knowable before
the XAUUSD decision. A continuous series or undated view hides contract rolls,
expiry exposure, price basis, and publication timing, which can manufacture an
apparently successful filter through lookahead.

**How to apply:** Keep gamma read-only until an out-of-sample study based on
vendor-exported timestamped snapshots clears its predeclared sample,
performance, drawdown, and false-positive thresholds. A passing study still
needs an operator decision; do not wire gamma into live V16 or a demo runner.

As of 24 August 2026, public Gold analytics pages and API documentation remain
procurement leads rather than admissible observations: current daily pages or
generic API examples do not prove access to archived, dated GC option surfaces
with actual availability timestamps. Leave the study CSV empty until such an
export is obtained.

**Why:** Treating a current or marketing/API page as historical gamma would
create lookahead and could make an unpurchased data product appear validated.

**How to apply:** Require a vendor export or authenticated download that
contains the full contract/expiry/strike surface and provenance fields before
adding any row to the Gold gamma study input.