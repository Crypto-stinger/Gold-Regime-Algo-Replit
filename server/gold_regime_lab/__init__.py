"""Gold Regime Lab strategy and risk-governance primitives."""

from .prop_firms import PropFirmRules, get_prop_firm_profile
from .risk_governor import RiskGovernor, RiskSettings
from .strategy import GoldTrendTieredStrategy

__all__ = [
    "GoldTrendTieredStrategy",
    "PropFirmRules",
    "RiskGovernor",
    "RiskSettings",
    "get_prop_firm_profile",
]

