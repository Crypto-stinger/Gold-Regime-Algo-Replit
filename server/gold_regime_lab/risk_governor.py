from __future__ import annotations

from dataclasses import dataclass

from .models import AccountSnapshot, ClosedTrade, ExecutionMode, GovernedTrade, TradeIntent
from .prop_firms import PropFirmRules


@dataclass(frozen=True)
class RiskSettings:
    max_trade_risk_fraction: float = 0.005
    internal_daily_stop_fraction: float = 0.02
    internal_daily_warning_fraction: float = 0.01
    max_total_open_risk_fraction: float = 0.015
    max_positions_per_symbol: int = 1
    pause_after_consecutive_losses: int = 3
    rolling_profit_factor_floor: float = 1.30
    rolling_window: int = 20
    allow_live_trading: bool = False


class RiskGovernor:
    def __init__(self, rules: PropFirmRules, settings: RiskSettings | None = None) -> None:
        self.rules = rules
        self.settings = settings or RiskSettings()

    def assess(
        self,
        intent: TradeIntent,
        account: AccountSnapshot,
        recent_trades: list[ClosedTrade],
        mode: ExecutionMode,
    ) -> GovernedTrade:
        if mode == ExecutionMode.LIVE and not self.settings.allow_live_trading:
            return GovernedTrade(False, "Live trading is disabled by risk settings.")

        if intent.risk_per_unit <= 0:
            return GovernedTrade(False, "Intent has no valid stop-loss distance.")

        hard_stop_reason = self._hard_stop_reason(account)
        if hard_stop_reason:
            return GovernedTrade(False, hard_stop_reason)

        recent_stop_reason = self._recent_performance_stop_reason(recent_trades)
        if recent_stop_reason:
            return GovernedTrade(False, recent_stop_reason)

        positions_for_symbol = account.open_positions_by_symbol.get(intent.symbol, 0)
        if positions_for_symbol >= self.settings.max_positions_per_symbol:
            return GovernedTrade(False, f"Existing {intent.symbol} exposure already at limit.")

        requested_risk = min(intent.risk_fraction, self.settings.max_trade_risk_fraction)
        risk_cash = account.account_size * requested_risk
        remaining_daily_risk = self._remaining_internal_daily_risk(account)
        remaining_open_risk = self._remaining_open_risk(account)
        risk_cash = min(risk_cash, remaining_daily_risk, remaining_open_risk)

        if risk_cash <= 0:
            return GovernedTrade(False, "No internal risk budget remains for a new trade.")

        units = risk_cash / intent.risk_per_unit
        if mode == ExecutionMode.OBSERVE:
            return GovernedTrade(True, "Observe-only approval; do not submit to broker.", intent, risk_cash, units)

        return GovernedTrade(True, "Approved for demo execution.", intent, risk_cash, units)

    def _daily_reference_value(self, account: AccountSnapshot) -> float:
        if self.rules.daily_loss_reference == "previous_day_close_balance":
            return account.previous_day_close_balance or account.day_start_equity
        return self.rules.account_size

    def _hard_stop_reason(self, account: AccountSnapshot) -> str | None:
        daily_reference = self._daily_reference_value(account)
        firm_daily_floor = daily_reference - (self.rules.account_size * self.rules.max_daily_loss_fraction)
        internal_daily_floor = account.day_start_equity - (
            account.account_size * self.settings.internal_daily_stop_fraction
        )
        max_loss_floor = self.rules.account_size * (1.0 - self.rules.max_loss_fraction)

        if account.equity <= firm_daily_floor:
            return f"Firm daily-loss floor reached for {self.rules.name}."
        if account.equity <= internal_daily_floor:
            return "Internal daily stop reached before firm limit."
        if account.equity <= max_loss_floor:
            return f"Firm max-loss floor reached for {self.rules.name}."
        return None

    def _remaining_internal_daily_risk(self, account: AccountSnapshot) -> float:
        daily_loss = max(0.0, account.day_start_equity - account.equity)
        internal_limit = account.account_size * self.settings.internal_daily_stop_fraction
        return max(0.0, internal_limit - daily_loss)

    def _remaining_open_risk(self, account: AccountSnapshot) -> float:
        open_risk_limit = account.account_size * self.settings.max_total_open_risk_fraction
        return max(0.0, open_risk_limit - account.open_risk_cash)

    def _recent_performance_stop_reason(self, recent_trades: list[ClosedTrade]) -> str | None:
        if not recent_trades:
            return None

        consecutive_losses = 0
        for trade in reversed(recent_trades):
            if trade.profit < 0:
                consecutive_losses += 1
            else:
                break
        if consecutive_losses >= self.settings.pause_after_consecutive_losses:
            return f"Paused after {consecutive_losses} consecutive losses."

        window = recent_trades[-self.settings.rolling_window :]
        losses = abs(sum(trade.profit for trade in window if trade.profit < 0))
        wins = sum(trade.profit for trade in window if trade.profit > 0)
        if len(window) >= self.settings.rolling_window and losses > 0:
            profit_factor = wins / losses
            if profit_factor < self.settings.rolling_profit_factor_floor:
                return f"Rolling profit factor {profit_factor:.2f} is below floor."

        return None

