# Old Replit Repo Audit - 2026-08-29

Remote inspected: `origin/main` from `https://github.com/Crypto-stinger/Gold-Regime-Algo-Replit.git`.

Current working branch: `codex/staged-news-override-backup`.

## Verdict

Do not merge the old Replit branch wholesale. The current branch has moved well past it on the live-trading risk model, S/R engine, FTMO constraints, weekend handling, auction confirmation, rapid displacement detection, and staged news override logic.

The old branch is useful as historical evidence and archive material, not as a source of live trading code to copy directly.

## Useful Ideas Already Present Or Superseded

- Stale learned-knowledge watchdog: present in the current branch and more developed.
- Swing-first daily-plan labelling: present in the current branch.
- Richer daily/situation reporting: present in the current branch, with newer source freshness and learned-edge handling.
- Analyst-source reliability and TradingView parsing: present in the current branch with stronger health checks.

## Archive-Only Items Worth Keeping

- `GoldRegime_Bot.cs`: legacy cTrader export labelled "GoldRegime 115.5% ret / 5% DD". Useful as a historical benchmark, but it uses older assumptions and is not preferable to the current live V16/V17 stack.
- `advisor-page.png` and `strategy-page.png`: old UI reference screenshots only.
- `xauusd-trading-platform.zip`: old bundled Replit artifact. Keep only if a full archaeological restore is ever needed.

## Items Not Worth Porting

- `ctrader-compiler/CTraderBot/bin/**` and `obj/**`: compiled/generated artifacts.
- `.agents/skills/**` and `skills-lock.json`: old agent/plugin cache material.
- `server/replit_integrations/chat/**` and `server/replit_integrations/audio/**`: old Replit template chat/audio routes. They are not wired into the current app and do not improve the trading engine.
- Old `package.json` dependency/script set: current branch has broader research scripts, newer dependencies, and focused test tooling.

## Trading Takeaway

The old repo does not contain a better answer to the recent question about weekend gaps, rapid bearish/bullish breaks, or news-event reversal trades. The current branch now has the relevant protections and opportunity logic:

- XAU market-closed checks for live trader, cTrader watchdog, and backtests.
- Symmetric bearish and bullish structure reversal detection.
- Rapid displacement detection for fast directional moves.
- Staged confirmed news override: hard block before news and immediately after, then allow only confirmed breakout/reversal/displacement setups at reduced risk.

## Follow-Up Data Need

The current local M15 database covers `2026-07-05T16:45:00.000Z` through `2026-08-29T17:30:00.000Z`. That is enough to validate recent shock behaviour, but not enough to fully backtest all 2026 geopolitical headline events. A full-year 2026 M15 import is still needed for a complete Trump/war-peace headline study.
