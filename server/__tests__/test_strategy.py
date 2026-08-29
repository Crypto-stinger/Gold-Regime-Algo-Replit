from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from gold_regime_lab.models import Bar, Direction
from gold_regime_lab.strategy import GoldTrendTieredStrategy


def make_daily_uptrend() -> list[Bar]:
    start = datetime(2026, 6, 1, tzinfo=timezone.utc)
    return [
        Bar("XAUUSD", start + timedelta(days=index), 2300 + index, 2305 + index, 2295 + index, 2302 + index)
        for index in range(60)
    ]


def make_intraday_bars(hour: int = 9) -> list[Bar]:
    start = datetime(2026, 8, 25, 0, 0, tzinfo=timezone.utc)
    bars: list[Bar] = []
    for index in range(100):
        base = 2400.0 + (index * 0.02)
        low = 2398.0 if index in {10, 40, 70} else base - 0.5
        bars.append(
            Bar(
                "XAUUSD",
                start + timedelta(minutes=15 * index),
                base,
                base + 0.8,
                low,
                base + 0.2,
            )
        )
    latest_time = datetime(2026, 8, 25, hour, 0, tzinfo=timezone.utc)
    bars[-1] = Bar("XAUUSD", latest_time, 2400.0, 2402.0, 2398.1, 2401.5)
    return bars


class StrategyTests(unittest.TestCase):
    def test_generates_buy_on_uptrend_support_bounce(self) -> None:
        strategy = GoldTrendTieredStrategy()

        intent = strategy.generate_intent(make_intraday_bars(), make_daily_uptrend())

        self.assertIsNotNone(intent)
        assert intent is not None
        self.assertEqual(intent.direction, Direction.BUY)
        self.assertEqual(intent.module, "xau_trend_tiered_support_bounce")

    def test_blocks_no_trade_window(self) -> None:
        strategy = GoldTrendTieredStrategy()

        intent = strategy.generate_intent(make_intraday_bars(hour=13), make_daily_uptrend())

        self.assertIsNone(intent)


if __name__ == "__main__":
    unittest.main()
