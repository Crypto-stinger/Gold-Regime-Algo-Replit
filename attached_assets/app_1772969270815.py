import streamlit as st
import pandas as pd

from strategy_logic import load_price_csv, run_backtest
from reporting import metrics, pnl_by_regime, trades_by_regime
from filters import load_event_calendar

st.set_page_config(page_title="Gold Regime Lab v2", layout="wide")
st.title("Gold Regime Lab v2")
st.caption("H4 regime detection + H1 execution + liquidity-aware validation")

st.markdown(
    '''
Upload **real XAUUSD** CSV files for:
- H1
- H4
- Daily

Required columns:
`timestamp, open, high, low, close`

Optional:
`volume`

You may also upload an optional **event calendar CSV** with:
`timestamp_utc, event, impact`
'''
)

with st.sidebar:
    st.header("Backtest Configuration")
    starting_balance = st.number_input("Starting Balance", value=1500.0, step=100.0)
    lot_size = st.number_input("Lot Size / oz equivalent", value=1.0, step=0.1)
    atr_period = st.number_input("ATR Period", value=14, step=1)
    atr_stop_multiplier = st.number_input("ATR Stop Multiplier", value=2.0, step=0.1)
    reward_ratio = st.number_input("Reward : Risk Ratio", value=4.0, step=0.1)
    compression_threshold = st.number_input("Compression Threshold", value=0.012, step=0.001, format="%.3f")
    expansion_threshold = st.number_input("Expansion Threshold", value=1.20, step=0.05)
    range_width_bars = st.number_input("H4 Range Width Bars", value=12, step=1)
    midpoint_band_pct = st.number_input("Midpoint No-Trade Band %", value=0.15, step=0.01, format="%.2f")
    retest_buffer = st.number_input("Retest Buffer ($)", value=2.0, step=0.5)
    wick_ratio = st.number_input("Min Wick / Body Ratio", value=1.2, step=0.1)
    max_trades_per_day = st.number_input("Max Trades Per Day", value=1, step=1)
    session_mode = st.selectbox("Session Filter", ["London+NewYork", "London", "NewYork", "All"], index=0)
    news_before = st.number_input("News Blackout Before (min)", value=60, step=15)
    news_after = st.number_input("News Blackout After (min)", value=60, step=15)

st.subheader("Upload Data")
h1_file = st.file_uploader("H1 CSV", type=["csv"], key="h1")
h4_file = st.file_uploader("H4 CSV", type=["csv"], key="h4")
daily_file = st.file_uploader("Daily CSV", type=["csv"], key="daily")
events_file = st.file_uploader("Optional Event Calendar CSV", type=["csv"], key="events")

if h1_file and h4_file and daily_file:
    try:
        h1 = load_price_csv(h1_file)
        h4 = load_price_csv(h4_file)
        daily = load_price_csv(daily_file)
        events_df = load_event_calendar(events_file)

        output = run_backtest(
            h1=h1,
            h4=h4,
            daily=daily,
            events_df=events_df,
            starting_balance=starting_balance,
            lot_size=lot_size,
            atr_period=int(atr_period),
            atr_stop_multiplier=atr_stop_multiplier,
            reward_ratio=reward_ratio,
            compression_threshold=compression_threshold,
            expansion_threshold=expansion_threshold,
            range_width_bars=int(range_width_bars),
            midpoint_band_pct=midpoint_band_pct,
            retest_buffer=retest_buffer,
            wick_ratio=wick_ratio,
            session_mode=session_mode,
            max_trades_per_day=int(max_trades_per_day),
            news_before_min=int(news_before),
            news_after_min=int(news_after),
        )

        results = output["results"]
        ending_balance = output["ending_balance"]
        regime_counts = output["regime_counts"]
        stats = metrics(results, starting_balance, ending_balance)

        cols = st.columns(7)
        for col, (k, v) in zip(cols, stats.items()):
            col.metric(k, v)

        st.subheader("Regime Counts")
        regime_df = pd.DataFrame([{"regime": k, "count": v} for k, v in regime_counts.items()])
        st.dataframe(regime_df, use_container_width=True)

        if results is not None and not results.empty:
            st.subheader("Equity Curve")
            st.line_chart(results.set_index("exit_time")["equity"])

            st.subheader("Trades by Regime")
            st.bar_chart(trades_by_regime(results).set_index("regime"))

            st.subheader("PnL by Regime")
            st.bar_chart(pnl_by_regime(results).set_index("regime"))

            st.subheader("Trade Log")
            st.dataframe(results, use_container_width=True)

            st.download_button(
                "Download Trades CSV",
                data=results.to_csv(index=False).encode("utf-8"),
                file_name="gold_regime_v2_trades.csv",
                mime="text/csv",
            )
        else:
            st.warning("No trades produced. That can be valid if the filters are too strict or the uploaded period has no qualifying setups.")
    except Exception as e:
        st.error(f"Error while running backtest: {e}")
else:
    st.info("Upload H1, H4, and Daily files to begin.")