from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from .config import bool_from_env, load_env_file
from .models import GovernedTrade


@dataclass(frozen=True)
class CTraderConfig:
    enabled: bool
    environment: str
    auto_trade: bool
    has_client_id: bool
    has_client_secret: bool
    has_refresh_token: bool
    has_account_id: bool

    @property
    def ready_for_demo_connection(self) -> bool:
        return (
            self.enabled
            and self.environment == "demo"
            and self.has_client_id
            and self.has_client_secret
            and self.has_refresh_token
            and self.has_account_id
        )


def load_ctrader_config(env_path: str | Path = ".env") -> CTraderConfig:
    env = load_env_file(env_path)
    return CTraderConfig(
        enabled=bool_from_env(env.get("CTRADER_ENABLED"), default=False),
        environment=env.get("CTRADER_ENV", "demo").lower(),
        auto_trade=bool_from_env(env.get("CTRADER_AUTO_TRADE"), default=False),
        has_client_id=bool(env.get("CTRADER_CLIENT_ID")),
        has_client_secret=bool(env.get("CTRADER_CLIENT_SECRET")),
        has_refresh_token=bool(env.get("CTRADER_REFRESH_TOKEN")),
        has_account_id=bool(env.get("CTRADER_ACCOUNT_ID")),
    )


class CTraderDryRunAdapter:
    def __init__(self, config: CTraderConfig) -> None:
        self.config = config

    def submit(self, trade: GovernedTrade) -> dict[str, object]:
        if not trade.approved:
            return {"submitted": False, "reason": trade.reason}
        if not self.config.ready_for_demo_connection:
            return {"submitted": False, "reason": "cTrader demo credentials are not complete or not enabled."}
        if not self.config.auto_trade:
            return {"submitted": False, "reason": "CTRADER_AUTO_TRADE is disabled; dry-run only."}

        return {
            "submitted": False,
            "reason": "Broker submission is intentionally not implemented in this pass.",
            "risk_cash": trade.risk_cash,
            "units": trade.units,
        }

