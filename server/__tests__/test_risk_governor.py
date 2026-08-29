from __future__ import annotations

import unittest
from datetime import datetime, timezone
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from gold_regime_lab.models import AccountSnapshot, ClosedTrade, Direction, ExecutionMode, TradeIntent
from gold_regime_lab.prop_firms import get_prop_firm_profile
from gold_regime_lab.risk_governor import RiskGovernor, RiskSettings


def sample_intent(risk_fraction: float = 0.0075) -> TradeIntent:
    return TradeIntent(
        symbol="XAUUSD",
        direction=Direction.BUY,
        timestamp=datetime(2026, 8, 25, 9, 0, tzinfo=timezone.utc),
        entry=2400.0,
        stop_loss=2390.0,
        take_profit=2440.0,
        risk_fraction=risk_fraction,
        module="test",
        reason="test intent",
    )


def sample_account(**overrides) -> AccountSnapshot:
    values = {
        "balance": 100_000.0,
        "equity": 100_000.0,
        "account_size": 100_000.0,
        "day_start_equity": 100_000.0,
        "previous_day_close_balance": 100_000.0,
        "open_risk_cash": 0.0,
        "open_positions_by_symbol": {},
    }
    values.update(overrides)
    return AccountSnapshot(**values)


class RiskGovernorTests(unittest.TestCase):
    def test_caps_trade_risk_to_internal_limit(self) -> None:
        rules = get_prop_firm_profile("ftmo_2_step_phase_1_100k")
        governor = RiskGovernor(rules, RiskSettings(max_trade_risk_fraction=0.005))

        decision = governor.assess(sample_intent(0.0075), sample_account(), [], ExecutionMode.DEMO)

        self.assertTrue(decision.approved)
        self.assertEqual(decision.risk_cash, 500.0)
        self.assertEqual(decision.units, 50.0)

    def test_blocks_when_internal_daily_stop_is_reached(self) -> None:
        rules = get_prop_firm_profile("ftmo_2_step_phase_1_100k")
        governor = RiskGovernor(rules, RiskSettings(internal_daily_stop_fraction=0.02))

        decision = governor.assess(
            sample_intent(),
            sample_account(equity=97_900.0, day_start_equity=100_000.0),
            [],
            ExecutionMode.DEMO,
        )

        self.assertFalse(decision.approved)
        self.assertIn("Internal daily stop", decision.reason)

    def test_blocks_live_trading_by_default(self) -> None:
        rules = get_prop_firm_profile("ftmo_2_step_phase_1_100k")
        governor = RiskGovernor(rules)

        decision = governor.assess(sample_intent(), sample_account(), [], ExecutionMode.LIVE)

        self.assertFalse(decision.approved)
        self.assertIn("Live trading is disabled", decision.reason)

    def test_blocks_after_consecutive_losses(self) -> None:
        rules = get_prop_firm_profile("ftmo_2_step_phase_1_100k")
        governor = RiskGovernor(rules, RiskSettings(pause_after_consecutive_losses=3))
        trades = [ClosedTrade(-100), ClosedTrade(-125), ClosedTrade(-90)]

        decision = governor.assess(sample_intent(), sample_account(), trades, ExecutionMode.DEMO)

        self.assertFalse(decision.approved)
        self.assertIn("consecutive losses", decision.reason)

    def test_blocks_weak_rolling_profit_factor(self) -> None:
        rules = get_prop_firm_profile("ftmo_2_step_phase_1_100k")
        governor = RiskGovernor(rules, RiskSettings(rolling_window=4, rolling_profit_factor_floor=1.3))
        trades = [ClosedTrade(100), ClosedTrade(-100), ClosedTrade(50), ClosedTrade(-100)]

        decision = governor.assess(sample_intent(), sample_account(), trades, ExecutionMode.DEMO)

        self.assertFalse(decision.approved)
        self.assertIn("Rolling profit factor", decision.reason)

    def test_hola_uses_previous_day_close_for_daily_loss(self) -> None:
        rules = get_prop_firm_profile("hola_prime_2_step_prime_phase_1_100k")
        governor = RiskGovernor(rules, RiskSettings(internal_daily_stop_fraction=0.10))

        decision = governor.assess(
            sample_intent(),
            sample_account(equity=97_400.0, day_start_equity=100_000.0, previous_day_close_balance=102_500.0),
            [],
            ExecutionMode.DEMO,
        )

        self.assertFalse(decision.approved)
        self.assertIn("Firm daily-loss floor", decision.reason)


if __name__ == "__main__":
    unittest.main()
