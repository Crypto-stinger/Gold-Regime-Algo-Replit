from __future__ import annotations

from dataclasses import dataclass

from .models import Bar


@dataclass(frozen=True)
class Level:
    price: float
    touches: int


def ema(values: list[float], period: int) -> float:
    if not values:
        raise ValueError("EMA requires at least one value.")
    if period <= 1:
        return values[-1]

    multiplier = 2.0 / (period + 1.0)
    result = values[0]
    for value in values[1:]:
        result = (value * multiplier) + (result * (1.0 - multiplier))
    return result


def average_true_range(bars: list[Bar], period: int = 14) -> float:
    if len(bars) < 2:
        return 0.0

    true_ranges: list[float] = []
    recent = bars[-period - 1 :]
    for previous, current in zip(recent, recent[1:]):
        true_ranges.append(
            max(
                current.high - current.low,
                abs(current.high - previous.close),
                abs(current.low - previous.close),
            )
        )
    return sum(true_ranges) / len(true_ranges)


def classify_daily_trend(completed_daily_bars: list[Bar], ema_period: int = 50) -> str:
    if len(completed_daily_bars) < ema_period:
        return "unknown"

    closes = [bar.close for bar in completed_daily_bars]
    trend_ema = ema(closes[-ema_period:], ema_period)
    if closes[-1] > trend_ema:
        return "up"
    if closes[-1] < trend_ema:
        return "down"
    return "flat"


def support_resistance_levels(bars: list[Bar], lookback: int = 96, tolerance: float = 0.5) -> tuple[Level, Level]:
    if not bars:
        raise ValueError("Support/resistance detection requires bars.")

    window = bars[-lookback:]
    support_price = min(bar.low for bar in window)
    resistance_price = max(bar.high for bar in window)
    support_touches = sum(1 for bar in window if abs(bar.low - support_price) <= tolerance)
    resistance_touches = sum(1 for bar in window if abs(bar.high - resistance_price) <= tolerance)
    return Level(support_price, support_touches), Level(resistance_price, resistance_touches)

