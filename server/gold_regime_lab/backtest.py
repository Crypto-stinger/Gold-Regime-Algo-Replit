from __future__ import annotations

from dataclasses import dataclass

from .models import AccountSnapshot, Bar, ClosedTrade, ExecutionMode, GovernedTrade
from .risk_governor import RiskGovernor
from .strategy import GoldTrendTieredStrategy


@dataclass(frozen=True)
class BacktestResult:
    decisions: list[GovernedTrade]
    approved_count: int
    rejected_count: int


def scan_for_intents(
    intraday_bars: list[Bar],
    daily_bars: list[Bar],
    strategy: GoldTrendTieredStrategy,
    governor: RiskGovernor,
    account: AccountSnapshot,
    recent_trades: list[ClosedTrade] | None = None,
    mode: ExecutionMode = ExecutionMode.OBSERVE,
) -> BacktestResult:
    recent_trades = recent_trades or []
    decisions: list[GovernedTrade] = []

    for index in range(strategy.settings.min_bars, len(intraday_bars) + 1):
        intent = strategy.generate_intent(intraday_bars[:index], daily_bars)
        if intent is None:
            continue
        decisions.append(governor.assess(intent, account, recent_trades, mode))

    approved_count = sum(1 for decision in decisions if decision.approved)
    return BacktestResult(
        decisions=decisions,
        approved_count=approved_count,
        rejected_count=len(decisions) - approved_count,
    )

