---
name: Champion strategy portability
description: Futures order-flow and options gamma methods cannot be claimed as equivalent on spot/CFD Gold without matching data.
---

The champion-video method is primarily an MNQ futures framework: environment/value, location, lower-timeframe order-flow confirmation, participation, and strict loss control. Only the measurable context/location/confirmation/participation proxies should be tested on Gold; footprint order flow, centralized volume, and options GEX are not available evidence on the current spot/CFD feed.

**Why:** Treating futures-specific data as if it existed on spot Gold would make the AI overstate confidence and could turn a compelling champion result into an unvalidated live strategy.

**How to apply:** Keep any implementation read-only until realistic-cost out-of-sample testing shows improvement over the current Gold strategy. Never present a BTC or index observation as live-trading permission.