import numpy as np
import pandas as pd

def atr(df: pd.DataFrame, period: int = 14) -> pd.Series:
    prev_close = df["close"].shift(1)
    tr = pd.concat([
        (df["high"] - df["low"]).abs(),
        (df["high"] - prev_close).abs(),
        (df["low"] - prev_close).abs()
    ], axis=1).max(axis=1)
    return tr.rolling(period).mean()

def ema(series: pd.Series, period: int) -> pd.Series:
    return series.ewm(span=period, adjust=False).mean()

def bollinger_width(series: pd.Series, period: int = 20, dev: float = 2.0) -> pd.Series:
    ma = series.rolling(period).mean()
    sd = series.rolling(period).std()
    upper = ma + dev * sd
    lower = ma - dev * sd
    return (upper - lower) / series.replace(0, np.nan)

def add_features(h1: pd.DataFrame, h4: pd.DataFrame, daily: pd.DataFrame, atr_period=14, daily_ema=50):
    h1 = h1.copy()
    h4 = h4.copy()
    daily = daily.copy()

    h1["atr_h1"] = atr(h1, atr_period)
    h4["atr_h4"] = atr(h4, atr_period)
    h4["bb_width"] = bollinger_width(h4["close"], 20, 2.0)
    h4["h4_close_prev"] = h4["close"].shift(1)
    daily["ema_daily"] = ema(daily["close"], daily_ema)

    merged = pd.merge_asof(
        h1.sort_values("timestamp"),
        h4[["timestamp", "atr_h4", "bb_width", "high", "low", "close", "h4_close_prev"]].sort_values("timestamp"),
        on="timestamp",
        direction="backward"
    )
    merged = pd.merge_asof(
        merged.sort_values("timestamp"),
        daily[["timestamp", "close", "ema_daily"]].rename(columns={"close": "daily_close"}).sort_values("timestamp"),
        on="timestamp",
        direction="backward"
    )
    return merged

def classify_regime(
    row,
    avg_atr_h4,
    range_high,
    range_low,
    compression_threshold=0.012,
    expansion_threshold=1.2,
    midpoint_band_pct=0.15,
):
    if pd.isna(row["atr_h4"]) or pd.isna(row["bb_width"]) or pd.isna(avg_atr_h4):
        return "no_trade"

    range_size = max(range_high - range_low, 1e-9)
    midpoint = (range_high + range_low) / 2.0
    in_midpoint = abs(row["close"] - midpoint) < range_size * midpoint_band_pct

    compressed = row["bb_width"] <= compression_threshold
    expanding = row["atr_h4"] >= avg_atr_h4 * expansion_threshold

    # neutral / uncertain
    if in_midpoint and not expanding:
        return "no_trade"

    # likely trend
    if expanding and (row["close"] > range_high or row["close"] < range_low):
        return "trend"

    # likely range
    if compressed and range_low <= row["close"] <= range_high and not in_midpoint:
        return "range"

    return "no_trade"