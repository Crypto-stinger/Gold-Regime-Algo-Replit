from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class PropFirmRules:
    name: str
    account_size: float
    profit_target_fraction: float
    max_daily_loss_fraction: float
    max_loss_fraction: float
    daily_loss_reference: str
    max_loss_reference: str
    reset_timezone: str
    minimum_trading_days: int
    source_url: str


PROFILES: dict[str, PropFirmRules] = {
    "ftmo_2_step_phase_1_100k": PropFirmRules(
        name="FTMO 2-Step Phase 1 100K",
        account_size=100_000.0,
        profit_target_fraction=0.10,
        max_daily_loss_fraction=0.05,
        max_loss_fraction=0.10,
        daily_loss_reference="initial_balance",
        max_loss_reference="initial_balance_static",
        reset_timezone="Europe/Prague",
        minimum_trading_days=4,
        source_url="https://ftmo.com/en/trading-objectives/",
    ),
    "ftmo_2_step_verification_100k": PropFirmRules(
        name="FTMO 2-Step Verification 100K",
        account_size=100_000.0,
        profit_target_fraction=0.05,
        max_daily_loss_fraction=0.05,
        max_loss_fraction=0.10,
        daily_loss_reference="initial_balance",
        max_loss_reference="initial_balance_static",
        reset_timezone="Europe/Prague",
        minimum_trading_days=4,
        source_url="https://ftmo.com/en/trading-objectives/",
    ),
    "hola_prime_2_step_prime_phase_1_100k": PropFirmRules(
        name="Hola Prime 2-Step Prime Phase 1 100K",
        account_size=100_000.0,
        profit_target_fraction=0.08,
        max_daily_loss_fraction=0.05,
        max_loss_fraction=0.10,
        daily_loss_reference="previous_day_close_balance",
        max_loss_reference="initial_balance_static",
        reset_timezone="provider_server_time",
        minimum_trading_days=3,
        source_url="https://holaprime.com/forex/faq/hola-prime-challenges/hola-prime-2-step-prime-challenge/",
    ),
    "hola_prime_2_step_pro_phase_1_100k": PropFirmRules(
        name="Hola Prime 2-Step Pro Phase 1 100K",
        account_size=100_000.0,
        profit_target_fraction=0.08,
        max_daily_loss_fraction=0.05,
        max_loss_fraction=0.10,
        daily_loss_reference="previous_day_close_balance",
        max_loss_reference="initial_balance_static",
        reset_timezone="provider_server_time",
        minimum_trading_days=2,
        source_url="https://holaprime.com/forex/faq/hola-prime-challenges/hola-prime-2-step-pro-challenge/",
    ),
}


def get_prop_firm_profile(profile_id: str) -> PropFirmRules:
    try:
        return PROFILES[profile_id]
    except KeyError as exc:
        choices = ", ".join(sorted(PROFILES))
        raise ValueError(f"Unknown prop-firm profile '{profile_id}'. Choose one of: {choices}") from exc

