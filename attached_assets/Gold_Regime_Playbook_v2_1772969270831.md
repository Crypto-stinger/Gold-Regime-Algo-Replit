# Gold Regime Playbook v2

## Objective
Trade XAUUSD with a regime-aware framework that separates:
- **Range**
- **Trend**
- **No Trade**

Primary structure timeframe: **H4**  
Primary execution timeframe: **H1**

The system is built for:
- small starting account
- fixed minimum trade size
- liquidity-aware entries
- survival-first risk control

---

## Core principles
1. Never trade the midpoint of a broad H4 range.
2. Never treat a simple break of a level as a valid trend entry.
3. A breakout must be **accepted** beyond the level.
4. If the regime is unclear, the answer is **no trade**.
5. High-impact news windows override normal signals.
6. Risk management matters more than trade count.

---

## Three-state regime engine

### 1) Range
Classify as `range` only when:
- H4 ATR is not expanding materially
- H4 Bollinger width is compressed
- price remains inside recent H4 boundaries
- price is not in a breakout acceptance state
- price is not inside the midpoint no-trade band

### 2) Trend
Classify as `trend` only when:
- price breaks an H4 boundary
- H1 closes beyond the level
- ATR is expanding relative to recent average
- retest confirms acceptance (long) or failure (short)
- move is not just a wick sweep

### 3) No Trade
Classify as `no_trade` when:
- price is in midpoint band
- signal is ambiguous
- spread is too high
- event blackout is active
- volatility is abnormally extreme
- trend / range conditions are not strong enough

---

## Liquidity logic

### Rejection
Price tests a level but closes away from it.
- Resistance rejection -> possible short
- Support rejection -> possible long

### Acceptance
Price breaks a level, closes beyond it, and retest holds.
- Resistance accepted -> long bias
- Support accepted -> short bias

### Fake breakout / liquidity sweep
Price breaks a level but closes back inside the range.
- Do not chase the first break
- Trade only after failed break is confirmed

---

## Range trade model
Only valid when:
- regime = range
- price is near H4 support/resistance
- H1 rejection candle confirms
- wick/body ratio confirms rejection
- midpoint filter does not block the trade
- session filter passes
- news blackout not active

Targets:
- conservative target = midpoint
- aggressive target = opposite boundary
- default backtest target = 4R unless changed

---

## Trend trade model
Only valid when:
- regime = trend
- H4 boundary broken
- H1 close beyond boundary
- retest confirms acceptance
- ATR expansion confirms regime
- session filter passes
- news blackout not active

Targets:
- default = 4R
- optional runner logic can be added later

---

## Monday open checklist
1. Check weekend / Monday macro headlines
2. Load event calendar
3. Check Asian session direction and whether a key level was swept
4. Check DXY / macro risk tone
5. Determine H4 range high, low, midpoint
6. Determine regime
7. Trade only if regime and location align

---

## Base settings
- Starting balance: 1500 USD
- Symbol: XAUUSD
- Lot size equivalent for backtest: 1.0 oz per 0.01 lot
- ATR stop multiplier: 2.0
- Reward ratio: 4.0
- Max trades per day: 1 to 2
- Session filter: London + New York
- Use real OHLC data for validation

---

## Validation requirements
The strategy is acceptable only if:
- both range and trend classifications occur on suitable real data
- trend trades actually occur on real breakout conditions
- midpoint trades are heavily reduced
- trade count is lower quality but higher quality than v1
- drawdown improves materially
- reporting explains why trades happened

---

## Backtesting rule
Backtesting is for testing:
- logic
- risk structure
- regime behaviour
- entry quality
- drawdown control

Backtesting is **not** for assuming past geopolitics will replay exactly.