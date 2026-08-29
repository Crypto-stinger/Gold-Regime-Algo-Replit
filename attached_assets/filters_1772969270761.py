import pandas as pd

def load_event_calendar(file_obj):
    if file_obj is None:
        return pd.DataFrame(columns=["timestamp_utc", "event", "impact"])
    df = pd.read_csv(file_obj)
    if "timestamp_utc" not in df.columns:
        raise ValueError("Event calendar must include 'timestamp_utc'")
    df["timestamp_utc"] = pd.to_datetime(df["timestamp_utc"], utc=True, errors="coerce")
    df = df.dropna(subset=["timestamp_utc"]).sort_values("timestamp_utc").reset_index(drop=True)
    if "impact" not in df.columns:
        df["impact"] = "high"
    return df

def in_session(ts, session_mode="London+NewYork"):
    hour = ts.hour
    if session_mode == "All":
        return True
    if session_mode == "London":
        return 7 <= hour < 16
    if session_mode == "NewYork":
        return 12 <= hour < 21
    # London + New York overlap-friendly window
    return 7 <= hour < 21

def event_blackout(ts, events_df, minutes_before=60, minutes_after=60):
    if events_df is None or events_df.empty:
        return False
    lower = ts - pd.Timedelta(minutes=minutes_before)
    upper = ts + pd.Timedelta(minutes=minutes_after)
    hit = events_df[(events_df["timestamp_utc"] >= lower) & (events_df["timestamp_utc"] <= upper)]
    return not hit.empty

def midpoint_block(price, range_high, range_low, midpoint_band_pct=0.15):
    midpoint = (range_high + range_low) / 2.0
    range_size = max(range_high - range_low, 1e-9)
    return abs(price - midpoint) < range_size * midpoint_band_pct

def wick_body_ratio(row):
    body = abs(row["close"] - row["open"])
    upper_wick = row["high"] - max(row["open"], row["close"])
    lower_wick = min(row["open"], row["close"]) - row["low"]
    if body <= 1e-9:
        body = 1e-9
    return upper_wick / body, lower_wick / body

def is_bearish_rejection(row, min_ratio=1.2):
    upper_ratio, _ = wick_body_ratio(row)
    return row["close"] < row["open"] and upper_ratio >= min_ratio

def is_bullish_rejection(row, min_ratio=1.2):
    _, lower_ratio = wick_body_ratio(row)
    return row["close"] > row["open"] and lower_ratio >= min_ratio