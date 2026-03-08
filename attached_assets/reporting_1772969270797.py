import numpy as np
import pandas as pd

def metrics(results: pd.DataFrame, starting_balance: float, ending_balance: float):
    if results is None or results.empty:
        return {
            "Trades": 0,
            "Win rate %": 0.0,
            "Profit factor": 0.0,
            "Net PnL": 0.0,
            "Return %": 0.0,
            "Max Drawdown": 0.0,
            "Average R": 0.0,
        }

    gross_profit = results.loc[results["pnl"] > 0, "pnl"].sum()
    gross_loss = abs(results.loc[results["pnl"] < 0, "pnl"].sum())
    pf = gross_profit / gross_loss if gross_loss > 0 else np.nan
    win_rate = (results["pnl"] > 0).mean() * 100.0
    max_dd = results["drawdown"].min() if "drawdown" in results.columns else 0.0
    avg_r = results["result_r"].mean() if "result_r" in results.columns else 0.0

    return {
        "Trades": int(len(results)),
        "Win rate %": round(win_rate, 2),
        "Profit factor": round(float(pf), 2) if pd.notna(pf) else "N/A",
        "Net PnL": round(float(results["pnl"].sum()), 2),
        "Return %": round((ending_balance / starting_balance - 1.0) * 100.0, 2),
        "Max Drawdown": round(float(max_dd), 2),
        "Average R": round(float(avg_r), 2),
    }

def pnl_by_regime(results: pd.DataFrame):
    if results is None or results.empty:
        return pd.DataFrame(columns=["regime", "pnl"])
    return results.groupby("regime", as_index=False)["pnl"].sum()

def trades_by_regime(results: pd.DataFrame):
    if results is None or results.empty:
        return pd.DataFrame(columns=["regime", "count"])
    return results.groupby("regime", as_index=False).size().rename(columns={"size": "count"})