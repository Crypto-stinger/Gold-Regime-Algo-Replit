from __future__ import annotations

from dataclasses import dataclass

from .models import Bar, Direction, TradeIntent
from .signals import average_true_range, classify_daily_trend, support_resistance_levels


@dataclass(frozen=True)
class StrategySettings:
    symbol: str = "XAUUSD"
    intraday_lookback: int = 96
    no_trade_start_hour_utc: int = 12
    no_trade_end_hour_utc: int = 16
    min_bars: int = 100
    min_daily_bars: int = 50
    atr_period: int = 14
    level_touch_threshold: int = 3
    level_tolerance_atr_fraction: float = 0.25
    stop_atr_multiple: float = 1.0
    aligned_target_r_multiple: float = 4.0
    countertrend_target_r_multiple: float = 1.5


class GoldTrendTieredStrategy:
    """Trend-filtered support/resistance strategy for XAUUSD research."""

    def __init__(self, settings: StrategySettings | None = None) -> None:
        self.settings = settings or StrategySettings()

    def generate_intent(self, intraday_bars: list[Bar], completed_daily_bars: list[Bar]) -> TradeIntent | None:
        if len(intraday_bars) < self.settings.min_bars:
            return None
        if len(completed_daily_bars) < self.settings.min_daily_bars:
            return None

        latest = intraday_bars[-1]
        if latest.symbol != self.settings.symbol:
            return None
        if self._in_no_trade_window(latest):
            return None

        trend = classify_daily_trend(completed_daily_bars)
        if trend == "unknown" or trend == "flat":
            return None

        atr = average_true_range(intraday_bars, self.settings.atr_period)
        if atr <= 0:
            return None

        tolerance = max(0.10, atr * self.settings.level_tolerance_atr_fraction)
        support, resistance = support_resistance_levels(
            intraday_bars[:-1],
            lookback=self.settings.intraday_lookback,
            tolerance=tolerance,
        )

        if trend == "up":
            return self._buy_setup(latest, support, resistance, atr)
        if trend == "down":
            return self._sell_setup(latest, support, resistance, atr)
        return None

    def _buy_setup(self, latest: Bar, support, resistance, atr: float) -> TradeIntent | None:
        bounced_support = latest.low <= support.price + (atr * 0.35) and latest.close > latest.open
        broke_resistance = latest.close > resistance.price + (atr * 0.10)

        if bounced_support:
            strong_level = support.touches >= self.settings.level_touch_threshold
            risk_fraction = 0.0075 if strong_level else 0.005
            stop = min(support.price - atr, latest.close - (atr * self.settings.stop_atr_multiple))
            target = latest.close + ((latest.close - stop) * self.settings.aligned_target_r_multiple)
            return TradeIntent(
                symbol=latest.symbol,
                direction=Direction.BUY,
                timestamp=latest.timestamp,
                entry=latest.close,
                stop_loss=stop,
                take_profit=target,
                risk_fraction=risk_fraction,
                module="xau_trend_tiered_support_bounce",
                reason=f"Daily uptrend support bounce; touches={support.touches}.",
                confidence=0.70 if strong_level else 0.55,
            )

        if broke_resistance:
            stop = latest.close - (atr * self.settings.stop_atr_multiple)
            target = latest.close + ((latest.close - stop) * self.settings.aligned_target_r_multiple)
            return TradeIntent(
                symbol=latest.symbol,
                direction=Direction.BUY,
                timestamp=latest.timestamp,
                entry=latest.close,
                stop_loss=stop,
                take_profit=target,
                risk_fraction=0.005,
                module="xau_trend_tiered_breakout",
                reason=f"Daily uptrend resistance breakout; touches={resistance.touches}.",
                confidence=0.60,
            )

        return None

    def _sell_setup(self, latest: Bar, support, resistance, atr: float) -> TradeIntent | None:
        rejected_resistance = latest.high >= resistance.price - (atr * 0.35) and latest.close < latest.open
        broke_support = latest.close < support.price - (atr * 0.10)

        if rejected_resistance:
            strong_level = resistance.touches >= self.settings.level_touch_threshold
            risk_fraction = 0.0075 if strong_level else 0.005
            stop = max(resistance.price + atr, latest.close + (atr * self.settings.stop_atr_multiple))
            target = latest.close - ((stop - latest.close) * self.settings.aligned_target_r_multiple)
            return TradeIntent(
                symbol=latest.symbol,
                direction=Direction.SELL,
                timestamp=latest.timestamp,
                entry=latest.close,
                stop_loss=stop,
                take_profit=target,
                risk_fraction=risk_fraction,
                module="xau_trend_tiered_resistance_rejection",
                reason=f"Daily downtrend resistance rejection; touches={resistance.touches}.",
                confidence=0.70 if strong_level else 0.55,
            )

        if broke_support:
            stop = latest.close + (atr * self.settings.stop_atr_multiple)
            target = latest.close - ((stop - latest.close) * self.settings.aligned_target_r_multiple)
            return TradeIntent(
                symbol=latest.symbol,
                direction=Direction.SELL,
                timestamp=latest.timestamp,
                entry=latest.close,
                stop_loss=stop,
                take_profit=target,
                risk_fraction=0.005,
                module="xau_trend_tiered_breakdown",
                reason=f"Daily downtrend support breakdown; touches={support.touches}.",
                confidence=0.60,
            )

        return None

    def _in_no_trade_window(self, latest: Bar) -> bool:
        hour = latest.timestamp.hour
        return self.settings.no_trade_start_hour_utc <= hour < self.settings.no_trade_end_hour_utc

