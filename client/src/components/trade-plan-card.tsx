import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader2, Target, RefreshCw, TrendingUp, TrendingDown, Radio, Clock } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { createChart, ColorType, CrosshairMode, LineStyle } from "lightweight-charts";
import type { IChartApi, CandlestickData, Time } from "lightweight-charts";

type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };

type TradePlanResponse = {
  mode: "live" | "planned" | "none";
  phase: string | null;
  currentPrice: number;
  plan: {
    direction: string;
    entryLow: number | null;
    entryHigh: number | null;
    stopLoss: number | null;
    takeProfit: number | null;
    riskPerTrade: string | null;
    regime: string | null;
    reasoning: string | null;
    planDate: string;
  } | null;
  tracked: {
    side: string;
    entryLow?: number | null;
    entryHigh?: number | null;
    entryPrice?: number | null;
    stopLoss?: number | null;
    takeProfit?: number | null;
    volume?: number | null;
    pnl?: number | null;
    progressToTarget?: number | null;
  } | null;
  candles: Candle[];
  timeframe?: string;
  regime: string | null;
  updatedAt: string;
};

const TIMEFRAMES: { value: string; label: string }[] = [
  { value: "m1", label: "1m" },
  { value: "m15", label: "15m" },
  { value: "h1", label: "1H" },
  { value: "h4", label: "4H" },
  { value: "d1", label: "1D" },
];

const PHASE_LABELS: Record<string, string> = {
  awaiting_entry: "Waiting for entry",
  in_entry_zone: "Price in entry zone",
  target_reached: "Target level reached",
  stop_reached: "Stop level reached",
  in_profit: "Live — in profit",
  in_drawdown: "Live — in drawdown",
};

function fmt(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "—";
  return `$${n.toFixed(2)}`;
}

export function TradePlanCard() {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const [tf, setTf] = useState<string>("h1");

  const { data, isLoading, isError, isFetching, refetch } = useQuery<TradePlanResponse>({
    queryKey: [`/api/trade-plan/active?tf=${tf}`],
    refetchInterval: 15000,
  });

  const hasCandles = !!data && data.candles.length > 0;

  useEffect(() => {
    if (!chartContainerRef.current || !data || data.candles.length === 0) return;

    if (chartRef.current) {
      try { chartRef.current.remove(); } catch {}
      chartRef.current = null;
    }

    const container = chartContainerRef.current;
    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#9ca3af",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.04)" },
        horzLines: { color: "rgba(255,255,255,0.04)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "rgba(255,255,255,0.15)", labelBackgroundColor: "#1f2937" },
        horzLine: { color: "rgba(255,255,255,0.15)", labelBackgroundColor: "#1f2937" },
      },
      rightPriceScale: {
        borderColor: "rgba(255,255,255,0.1)",
        scaleMargins: { top: 0.1, bottom: 0.1 },
      },
      timeScale: {
        borderColor: "rgba(255,255,255,0.1)",
        timeVisible: true,
        secondsVisible: false,
      },
    });
    chartRef.current = chart;

    const candleSeries = chart.addCandlestickSeries({
      upColor: "#22c55e",
      downColor: "#ef4444",
      borderDownColor: "#ef4444",
      borderUpColor: "#22c55e",
      wickDownColor: "#ef4444",
      wickUpColor: "#22c55e",
    });

    const sorted = [...data.candles].sort((a, b) => a.time - b.time);
    const deduped: Candle[] = [];
    for (const c of sorted) {
      if (deduped.length === 0 || c.time > deduped[deduped.length - 1].time) deduped.push(c);
    }
    const candleData: CandlestickData<Time>[] = deduped.map((c) => ({
      time: c.time as Time, open: c.open, high: c.high, low: c.low, close: c.close,
    }));
    // Pull the most recent candle up to the live price so the chart always ends at "now".
    if (data.currentPrice > 0 && candleData.length > 0) {
      const last = candleData[candleData.length - 1];
      last.close = data.currentPrice;
      last.high = Math.max(last.high, data.currentPrice);
      last.low = Math.min(last.low, data.currentPrice);
    }
    candleSeries.setData(candleData);

    const t = data.tracked;
    const isLive = data.mode === "live";

    // Entry line(s)
    if (t) {
      const entry = isLive ? t.entryPrice : (t.entryLow != null && t.entryHigh != null ? (t.entryLow + t.entryHigh) / 2 : t.entryLow);
      if (entry != null && isFinite(entry)) {
        candleSeries.createPriceLine({
          price: entry,
          color: "#3b82f6",
          lineWidth: 2,
          lineStyle: isLive ? LineStyle.Solid : LineStyle.Dashed,
          axisLabelVisible: true,
          title: isLive ? "Entry (live)" : "Entry",
        });
      }
      // Entry zone band (planned only, when a true range exists)
      if (!isLive && t.entryLow != null && t.entryHigh != null && t.entryHigh !== t.entryLow) {
        for (const edge of [t.entryLow, t.entryHigh]) {
          candleSeries.createPriceLine({
            price: edge,
            color: "rgba(59,130,246,0.35)",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: false,
            title: "",
          });
        }
      }
      if (t.stopLoss != null && isFinite(t.stopLoss)) {
        candleSeries.createPriceLine({
          price: t.stopLoss,
          color: "#ef4444",
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: "Stop Loss",
        });
      }
      if (t.takeProfit != null && isFinite(t.takeProfit)) {
        candleSeries.createPriceLine({
          price: t.takeProfit,
          color: "#22c55e",
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: "Take Profit",
        });
      }
    }

    // Current price marker
    if (data.currentPrice > 0) {
      candleSeries.createPriceLine({
        price: data.currentPrice,
        color: "#f59e0b",
        lineWidth: 1,
        lineStyle: LineStyle.LargeDashed,
        axisLabelVisible: true,
        title: "Now",
      });
    }

    chart.timeScale().fitContent();

    let disposed = false;
    const resizeObserver = new ResizeObserver((entries) => {
      if (disposed || entries.length === 0) return;
      try {
        const { width, height } = entries[0].contentRect;
        if (width > 0 && height > 0) chart.applyOptions({ width, height });
      } catch {}
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      try { chart.remove(); } catch {}
      chartRef.current = null;
    };
  }, [data]);

  const mode = data?.mode ?? "none";
  const plan = data?.plan;
  const t = data?.tracked;
  const side = (t?.side ?? plan?.direction ?? "").toUpperCase();
  const isBuy = side === "BUY";
  const phaseLabel = data?.phase ? (PHASE_LABELS[data.phase] ?? data.phase) : null;
  const pnl = t?.pnl;

  return (
    <Card className="overflow-hidden" data-testid="trade-plan-card">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Target className="w-4 h-4 text-primary" />
            Today's Plan
            {mode === "live" && (
              <Badge variant="outline" className="text-[10px] ml-1 text-emerald-400 border-emerald-500/40 animate-pulse" data-testid="badge-plan-live">
                <Radio className="w-2.5 h-2.5 mr-1" /> LIVE TRADE
              </Badge>
            )}
            {mode === "planned" && (
              <Badge variant="outline" className="text-[10px] ml-1 text-blue-400 border-blue-500/30" data-testid="badge-plan-planned">
                <Clock className="w-2.5 h-2.5 mr-1" /> PLANNED
              </Badge>
            )}
            {side && mode !== "none" && (
              <Badge variant="outline" className={`text-[10px] ${isBuy ? "text-emerald-400 border-emerald-500/30" : "text-red-400 border-red-500/30"}`} data-testid="badge-plan-side">
                {isBuy ? <TrendingUp className="w-2.5 h-2.5 mr-1" /> : <TrendingDown className="w-2.5 h-2.5 mr-1" />}
                {side}
              </Badge>
            )}
          </CardTitle>
          <div className="flex items-center gap-1">
            <div className="flex items-center rounded-md border border-border/60 overflow-hidden" data-testid="group-timeframe">
              {TIMEFRAMES.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setTf(opt.value)}
                  className={`px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    tf === opt.value
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                  }`}
                  data-testid={`button-tf-${opt.value}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <Button variant="ghost" size="sm" onClick={() => refetch()} className="h-6 w-6 p-0" data-testid="button-refresh-plan">
              <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0 relative">
        {isLoading && (
          <div className="h-[320px] flex items-center justify-center" data-testid="plan-loading">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        )}

        {!isLoading && isError && !hasCandles && (
          <div className="h-[320px] flex flex-col items-center justify-center text-center px-6 gap-2" data-testid="plan-error">
            <Target className="w-8 h-8 text-red-400/50" />
            <p className="text-sm font-medium text-red-400">Couldn't load the live chart</p>
            <p className="text-xs text-muted-foreground">Will retry automatically, or tap refresh.</p>
          </div>
        )}

        {!isLoading && !isError && !hasCandles && (
          <div className="h-[320px] flex flex-col items-center justify-center text-center px-6 gap-2" data-testid="plan-empty">
            <Target className="w-8 h-8 text-muted-foreground/40" />
            <p className="text-sm font-medium">Waiting for live price data…</p>
            <p className="text-xs text-muted-foreground max-w-xs">
              The chart will appear as soon as price data streams in. When the AI proposes a BUY or SELL,
              its entry, stop-loss and take-profit will be drawn here and track live.
            </p>
          </div>
        )}

        {!isLoading && hasCandles && (
          <>
            <div className="px-4 pt-1 pb-2 flex items-center justify-between gap-2 flex-wrap">
              {phaseLabel ? (
                <span
                  className={`text-xs font-medium ${
                    data?.phase === "in_profit" || data?.phase === "target_reached" ? "text-emerald-400" :
                    data?.phase === "in_drawdown" || data?.phase === "stop_reached" ? "text-red-400" :
                    data?.phase === "in_entry_zone" ? "text-amber-400" : "text-muted-foreground"
                  }`}
                  data-testid="text-plan-phase"
                >
                  {phaseLabel}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground" data-testid="text-plan-watching">
                  No active setup — bot is watching the market live.
                </span>
              )}
              <span className="text-xs font-mono font-semibold text-amber-400" data-testid="text-chart-live-price">
                {fmt(data?.currentPrice)}
              </span>
            </div>
            <div ref={chartContainerRef} className="w-full h-[320px]" data-testid="plan-chart-container" />
            {mode !== "none" && (
              <div className="px-4 pb-3 pt-2 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1.5 text-[11px] border-t border-border/50">
                <div>
                  <div className="text-muted-foreground">Entry</div>
                  <div className="font-semibold text-blue-400" data-testid="text-plan-entry">
                    {mode === "live"
                      ? fmt(t?.entryPrice)
                      : t?.entryLow != null && t?.entryHigh != null && t.entryHigh !== t.entryLow
                        ? `${fmt(t.entryLow)}–${fmt(t.entryHigh)}`
                        : fmt(t?.entryLow)}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">Stop Loss</div>
                  <div className="font-semibold text-red-400" data-testid="text-plan-sl">{fmt(t?.stopLoss)}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Take Profit</div>
                  <div className="font-semibold text-emerald-400" data-testid="text-plan-tp">{fmt(t?.takeProfit)}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">{mode === "live" ? "Unrealized P&L" : "Current Price"}</div>
                  {mode === "live" ? (
                    <div className={`font-semibold ${pnl != null && pnl >= 0 ? "text-emerald-400" : "text-red-400"}`} data-testid="text-plan-pnl">
                      {pnl != null ? `${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}` : "—"}
                    </div>
                  ) : (
                    <div className="font-semibold text-amber-400" data-testid="text-plan-price">{fmt(data?.currentPrice)}</div>
                  )}
                </div>
              </div>
            )}
            {mode === "planned" && plan?.reasoning && (
              <div className="px-4 pb-3 text-[11px] text-muted-foreground border-t border-border/50 pt-2" data-testid="text-plan-reasoning">
                <span className="text-foreground/70 font-medium">Why: </span>{plan.reasoning}
              </div>
            )}
            {mode === "live" && (
              <div className="px-4 pb-3 text-[11px] text-muted-foreground border-t border-border/50 pt-2">
                Now following the real open position. Lines show the broker's actual entry, stop and target.
                {t?.volume != null && <> Volume: <span className="text-foreground/80">{t.volume}</span>.</>}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
