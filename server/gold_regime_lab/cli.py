from __future__ import annotations

import argparse
import json
from pathlib import Path

from .config import load_env_file
from .ctrader_adapter import load_ctrader_config
from .prop_firms import get_prop_firm_profile


def status(env_path: str) -> int:
    env = load_env_file(env_path)
    profile_id = env.get("PROP_FIRM_PROFILE", "ftmo_2_step_phase_1_100k")
    rules = get_prop_firm_profile(profile_id)
    ctrader = load_ctrader_config(env_path)

    payload = {
        "env_file_exists": Path(env_path).exists(),
        "prop_firm_profile": profile_id,
        "prop_firm_name": rules.name,
        "account_size": rules.account_size,
        "profit_target_cash": round(rules.account_size * rules.profit_target_fraction, 2),
        "max_daily_loss_cash": round(rules.account_size * rules.max_daily_loss_fraction, 2),
        "max_loss_cash": round(rules.account_size * rules.max_loss_fraction, 2),
        "ctrader": {
            "enabled": ctrader.enabled,
            "environment": ctrader.environment,
            "auto_trade": ctrader.auto_trade,
            "ready_for_demo_connection": ctrader.ready_for_demo_connection,
        },
        "market_data_keys": {
            "twelve_data": bool(env.get("TWELVE_DATA_API_KEY")),
            "finnhub": bool(env.get("FINNHUB_API_KEY")),
            "fred": bool(env.get("FRED_API_KEY")),
        },
    }
    print(json.dumps(payload, indent=2))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Gold Regime Lab utility commands.")
    parser.add_argument("command", choices=["status"])
    parser.add_argument("--env", default=".env", help="Path to .env file.")
    args = parser.parse_args()

    if args.command == "status":
        return status(args.env)
    raise ValueError(f"Unsupported command: {args.command}")


if __name__ == "__main__":
    raise SystemExit(main())
