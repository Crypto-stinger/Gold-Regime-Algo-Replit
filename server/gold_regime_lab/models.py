from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum


class Direction(str, Enum):
    BUY = "buy"
    SELL = "sell"


class ExecutionMode(str, Enum):
    OBSERVE = "observe"
    DEMO = "demo"
    LIVE = "live"


@dataclass(frozen=True)
class Bar:
    symbol: str
    timestamp: datetime
    open: float
    high: float
    low: float
    close: float
    volume: float = 0.0


@dataclass(frozen=True)
class AccountSnapshot:
    balance: float
    equity: float
    account_size: float
    day_start_equity: float
    previous_day_close_balance: float | None = None
    open_risk_cash: float = 0.0
    open_positions_by_symbol: dict[str, int] = field(default_factory=dict)


@dataclass(frozen=True)
class TradeIntent:
    symbol: str
    direction: Direction
    timestamp: datetime
    entry: float
    stop_loss: float
    take_profit: float | None
    risk_fraction: float
    module: str
    reason: str
    confidence: float = 0.0

    @property
    def risk_per_unit(self) -> float:
        return abs(self.entry - self.stop_loss)


@dataclass(frozen=True)
class GovernedTrade:
    approved: bool
    reason: str
    intent: TradeIntent | None = None
    risk_cash: float = 0.0
    units: float = 0.0


@dataclass(frozen=True)
class ClosedTrade:
    profit: float
    symbol: str = "XAUUSD"
    module: str = "unknown"

