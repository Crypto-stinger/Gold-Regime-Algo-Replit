# V16 auction confirmation validation

**Status (2026-08-28): SET UP, NOT LIVE-ENABLED.** The auction confirmation
scorer is wired into V16 as an opt-in, soft scoring layer. It is deliberately
not a standalone entry engine and it does not replace S/R Bounce-or-Breakout.

## Intent

This is the Marco/Fabio-inspired middle ground:

- V16 S/R remains the reason to trade.
- The scorer checks whether the signal candle shows absorption on bounces or
  initiative/acceptance on breakouts.
- Strong scores use normal risk.
- Acceptable scores use reduced risk.
- Only clear contradictions are blocked.

The default settings are intentionally forgiving:

| Parameter | Default |
| --- | ---: |
| `auctionConfirmEnabled` | `false` |
| `auctionConfirmBlockScore` | `32` |
| `auctionConfirmFullRiskScore` | `55` |
| `auctionConfirmReducedRiskFactor` | `0.5` |
| `auctionConfirmVolumeLookback` | `20` |

## Validation Command

Run after local Postgres is reachable and historical XAUUSD candles are loaded:

```powershell
$env:SKIP_DB_INIT='true'
pnpm exec tsx server/scripts/validate-auction-confirmation.ts
```

The script compares frozen V16 against V16 with auction confirmation enabled.
It fails if the candidate starves the bot:

| Requirement | Threshold |
| --- | ---: |
| Candidate OOS trades | at least 20 |
| Trade-count drop | at most 40% |
| Candidate PF lift | at least +0.10 |
| Candidate P&L lift | at least +5% |
| Candidate max drawdown | no higher than baseline |

Passing the gate does not authorize live trading by itself. It only creates
evidence for an operator-approved parameter change.
