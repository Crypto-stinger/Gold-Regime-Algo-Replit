import pandas as pd
from filters import (
    in_session,
    event_blackout,
    midpoint_block,
    is_bearish_rejection,
    is_bullish_rejection,
)
from regime_engine import add_features, classify_regime


def load_price_csv(file_obj):
    df = pd.read_csv(file_obj)
    lower_map = {c.lower(): c for c in df.columns}
    required = ["timestamp", "open", "high", "low", "close"]
    missing = [c for c in required if c not in lower_map]
    if missing:
        raise ValueError(f"Missing columns: {missing}")

    df = df.rename(columns={lower_map[k]: k for k in lower_map})
    df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True, errors="coerce")
    df = df.dropna(subset=["timestamp"]).sort_values("timestamp").reset_index(drop=True)
    return df


def run_backtest(
    h1,
    h4,
    daily,
    events_df=None,
    starting_balance=1500.0,
    lot_size=1.0,
    atr_period=14,
    atr_stop_multiplier=2.0,
    reward_ratio=4.0,
    compression_threshold=0.012,
    expansion_threshold=1.2,
    range_width_bars=12,
    midpoint_band_pct=0.15,
    retest_buffer=2.0,
    wick_ratio=1.2,
    session_mode="London+NewYork",
    max_trades_per_day=1,
    news_before_min=60,
    news_after_min=60,
):
    data = add_features(h1, h4, daily, atr_period=atr_period, daily_ema=50)

    balance = starting_balance
    open_trade = None
    trades = []
    regime_counts = {"range": 0, "trend": 0, "no_trade": 0}
    daily_trade_counter = {}

    for i in range(max(100, range_width_bars), len(data)):
        row = data.iloc[i]
        ts = row["timestamp"]
        day_key = ts.date()

        # Manage existing open trade first
        if open_trade is not None:
            exit_price = None
            reason = None

            if open_trade["side"] == "buy":
                if row["low"] <= open_trade["stop"]:
                    exit_price = open_trade["stop"]
                    reason = "stop"
                elif row["high"] >= open_trade["target"]:
                    exit_price = open_trade["target"]
                    reason = "target"
            else:
                if row["high"] >= open_trade["stop"]:
                    exit_price = open_trade["stop"]
                    reason = "stop"
                elif row["low"] <= open_trade["target"]:
                    exit_price = open_trade["target"]
                    reason = "target"

            if exit_price is not None:
                pnl = (exit_price - open_trade["entry"]) * lot_size
                if open_trade["side"] == "sell":
                    pnl *= -1

                balance += pnl

                risk_dollars = abs(open_trade["entry"] - open_trade["stop"]) * lot_size
                result_r = pnl / risk_dollars if risk_dollars else 0.0

                trades.append(
                    {
                        "entry_time": open_trade["entry_time"],
                        "exit_time": ts,
                        "side": open_trade["side"],
                        "entry": open_trade["entry"],
                        "exit": exit_price,
                        "stop": open_trade["stop"],
                        "target": open_trade["target"],
                        "regime": open_trade["regime"],
                        "entry_reason": open_trade["entry_reason"],
                        "exit_reason": reason,
                        "pnl": pnl,
                        "result_r": result_r,
                    }
                )
                open_trade = None

        if open_trade is not None:
            continue

        if daily_trade_counter.get(day_key, 0) >= max_trades_per_day:
            continue

        if not in_session(ts, session_mode=session_mode):
            regime_counts["no_trade"] += 1
            continue

        if event_blackout(
            ts,
            events_df,
            minutes_before=news_before_min,
            minutes_after=news_after_min,
        ):
            regime_counts["no_trade"] += 1
            continue

        if (
            pd.isna(row["atr_h1"])
            or pd.isna(row["atr_h4"])
            or pd.isna(row["ema_daily"])
            or pd.isna(row["daily_close"])
        ):
            regime_counts["no_trade"] += 1
            continue

        h4_hist = h4[h4["timestamp"] <= ts].tail(range_width_bars)
        if len(h4_hist) < range_width_bars:
            regime_counts["no_trade"] += 1
            continue

        range_high = h4_hist["high"].max()
        range_low = h4_hist["low"].min()
        avg_atr_h4 = h4_hist["atr_h4"].dropna().tail(10).mean()

        regime = classify_regime(
            row=row,
            avg_atr_h4=avg_atr_h4,
            range_high=range_high,
            range_low=range_low,
            compression_threshold=compression_threshold,
            expansion_threshold=expansion_threshold,
            midpoint_band_pct=midpoint_band_pct,
        )
        regime_counts[regime] += 1

        bullish_bias = row["daily_close"] > row["ema_daily"]
        bearish_bias = row["daily_close"] < row["ema_daily"]

        if regime == "no_trade":
            continue

        stop_distance = row["atr_h1"] * atr_stop_multiplier
        if stop_distance <= 0:
            continue

        # Hard midpoint block
        if midpoint_block(
            row["close"],
            range_high,
            range_low,
            midpoint_band_pct=midpoint_band_pct,
        ):
            continue

        prev_close = data.iloc[i - 1]["close"]
        curr = row

        # RANGE MODE
        if regime == "range":
            near_resistance = curr["high"] >= (range_high - retest_buffer)
            near_support = curr["low"] <= (range_low + retest_buffer)

            if (
                near_resistance
                and (bearish_bias or not bullish_bias)
                and is_bearish_rejection(curr, min_ratio=wick_ratio)
            ):
                entry = curr["close"]
                stop = entry + stop_distance
                target = entry - stop_distance * reward_ratio
                open_trade = {
                    "entry_time": ts,
                    "side": "sell",
                    "entry": entry,
                    "stop": stop,
                    "target": target,
                    "regime": regime,
                    "entry_reason": "range_resistance_rejection",
                }
                daily_trade_counter[day_key] = daily_trade_counter.get(day_key, 0) + 1
                continue

            if (
                near_support
                and (bullish_bias or not bearish_bias)
                and is_bullish_rejection(curr, min_ratio=wick_ratio)
            ):
                entry = curr["close"]
                stop = entry - stop_distance
                target = entry + stop_distance * reward_ratio
                open_trade = {
                    "entry_time": ts,
                    "side": "buy",
                    "entry": entry,
                    "stop": stop,
                    "target": target,
                    "regime": regime,
                    "entry_reason": "range_support_rejection",
                }
                daily_trade_counter[day_key] = daily_trade_counter.get(day_key, 0) + 1
                continue

        # TREND MODE
        if regime == "trend":
            broke_above = prev_close <= range_high and curr["close"] > range_high
            broke_below = prev_close >= range_low and curr["close"] < range_low

            if bullish_bias and broke_above:
                accepted = (
                    curr["close"] > range_high
                    and curr["low"] >= (range_high - retest_buffer)
                )
                if accepted:
                    entry = curr["close"]
                    stop = entry - stop_distance
                    target = entry + stop_distance * reward_ratio
                    open_trade = {
                        "entry_time": ts,
                        "side": "buy",
                        "entry": entry,
                        "stop": stop,
                        "target": target,
                        "regime": regime,
                        "entry_reason": "trend_breakout_acceptance_long",
                    }
                    daily_trade_counter[day_key] = daily_trade_counter.get(day_key, 0) + 1
                    continue

            if bearish_bias and broke_below:
                accepted = (
                    curr["close"] < range_low
                    and curr["high"] <= (range_low + retest_buffer)
                )
                if accepted:
                    entry = curr["close"]
                    stop = entry + stop_distance
                    target = entry - stop_distance * reward_ratio
                    open_trade = {
                        "entry_time": ts,
                        "side": "sell",
                        "entry": entry,
                        "stop": stop,
                        "target": target,
                        "regime": regime,
                        "entry_reason": "trend_breakout_acceptance_short",
                    }
                    daily_trade_counter[day_key] = daily_trade_counter.get(day_key, 0) + 1
                    continue

    results = pd.DataFrame(trades)
    if not results.empty:
        results["cum_pnl"] = results["pnl"].cumsum()
        results["equity"] = starting_balance + results["cum_pnl"]
        peak = results["equity"].cummax()
        results["drawdown"] = results["equity"] - peak

    return {
        "ending_balance": balance,
        "results": results,
        "regime_counts": regime_counts,
    }