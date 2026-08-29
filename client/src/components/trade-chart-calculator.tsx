import { useEffect, useRef, useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, ArrowUp, ArrowDown, Copy } from "lucide-react";
import { createChart, ColorType, LineStyle } from "lightweight-charts";
import type { IChartApi, CandlestickData, Time } from "lightweight-charts";

// ─── Types ───
type ChartCandle = { time: number; open: number; high: number; low: number; close: number };
type ChartData = { candles: ChartCandle[]; levels: any };

interface TradePlan {
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  balance: number;
  riskPct: number;
}

interface TradeMetrics {
  riskAmount: number;
  slDistance: number;
  tp1Distance: number;
  tp2Distance: number;
  rr1: number;
  rr2: number;
  ounces: number;
  volume: number;
  lots: string;
  marginRequired: number;
  profit1: number;
  profit2: number;
  loss: number;
  isValid: boolean;
  violations: string[];
}

// ─── FTMO Constants ───
const FTMO = {
  leverage: 100,
  maxDrawdownPct: 10,
  maxDailyLossPct: 5,
  minRR: 3,
};

function calcMetrics(plan: TradePlan): TradeMetrics {
  const violations: string[] = [];
  const { entry, sl, tp1, tp2, balance, riskPct } = plan;

  const slDistance = Math.abs(entry - sl);
  const tp1Distance = Math.abs(tp1 - entry);
  const tp2Distance = Math.abs(tp2 - entry);

  const riskAmount = balance * (riskPct / 100);
  const idealOunces = slDistance > 0 ? riskAmount / slDistance : 0;
  const rawVolume = Math.floor(idealOunces * 100);
  const volume = Math.max(100, Math.floor(rawVolume / 100) * 100 || 100);
  // cTrader units: 100 units = 1 oz; 10000 units = 1 broker lot (100 oz)
  const ounces = volume / 100;
  const lots = (volume / 10000).toFixed(2);
  const marginRequired = (ounces * entry) / FTMO.leverage;

  const rr1 = slDistance > 0 ? tp1Distance / slDistance : 0;
  const rr2 = slDistance > 0 ? tp2Distance / slDistance : 0;

  const profit1 = tp1Distance * ounces;
  const profit2 = tp2Distance * ounces;
  const loss = slDistance * ounces;

  if (rr1 < FTMO.minRR) violations.push(`TP1 R:R ${rr1.toFixed(1)}:1 < minimum ${FTMO.minRR}:1`);
  if (rr2 < FTMO.minRR) violations.push(`TP2 R:R ${rr2.toFixed(1)}:1 < minimum ${FTMO.minRR}:1`);
  if (riskPct > FTMO.maxDailyLossPct) violations.push(`Risk ${riskPct}% > FTMO daily loss limit ${FTMO.maxDailyLossPct}%`);
  if (marginRequired > balance * 0.5) violations.push(`Margin $${marginRequired.toFixed(2)} > 50% of balance`);
  if (slDistance <= 0) violations.push("SL must differ from Entry");

  // TP direction check
  const isLong = tp1 > entry;
  if (isLong && sl > entry) violations.push("For long trades, SL must be below Entry");
  if (!isLong && sl < entry) violations.push("For short trades, SL must be above Entry");
  if (isLong && tp2 < tp1) violations.push("TP2 must be above TP1 for long trades");
  if (!isLong && tp2 > tp1) violations.push("TP2 must be below TP1 for short trades");

  return {
    riskAmount, slDistance, tp1Distance, tp2Distance,
    rr1, rr2, ounces, volume, lots, marginRequired,
    profit1, profit2, loss, isValid: violations.length === 0, violations,
  };
}

// ─── Main Component ───
export function TradeChartCalculator({
  initialPlan,
  onPlanChange,
}: {
  initialPlan?: Partial<TradePlan>;
  onPlanChange?: (plan: TradePlan, metrics: TradeMetrics) => void;
}) {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [chartData, setChartData] = useState<ChartData | null>(null);
  const [loading, setLoading] = useState(true);
  const [timeframe, setTimeframe] = useState<"h1" | "h4">("h1");

  const [plan, setPlan] = useState<TradePlan>({
    entry: initialPlan?.entry ?? 3995.0,
    sl: initialPlan?.sl ?? 4005.0,
    tp1: initialPlan?.tp1 ?? 3970.0,
    tp2: initialPlan?.tp2 ?? 3960.0,
    balance: initialPlan?.balance ?? 100000,
    riskPct: initialPlan?.riskPct ?? 0.75,
  });

  const metrics = useMemo(() => calcMetrics(plan), [plan]);

  // Fetch chart data
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/chart-data?timeframe=${timeframe}&count=150`)
      .then((r) => r.json())
      .then((d: ChartData) => {
        if (!cancelled) setChartData(d);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
    return () => { cancelled = true; };
  }, [timeframe]);

  // Build / rebuild chart
  useEffect(() => {
    if (!chartContainerRef.current || !chartData || chartData.candles.length === 0) return;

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
      rightPriceScale: {
        borderColor: "rgba(255,255,255,0.1)",
        scaleMargins: { top: 0.05, bottom: 0.05 },
      },
      timeScale: {
        borderColor: "rgba(255,255,255,0.1)",
        timeVisible: true,
        secondsVisible: false,
      },
      handleScroll: { vertTouchDrag: false },
    });

    chartRef.current = chart;

    const series = chart.addCandlestickSeries({
      upColor: "#22c55e", downColor: "#ef4444",
      borderDownColor: "#ef4444", borderUpColor: "#22c55e",
      wickDownColor: "#ef4444", wickUpColor: "#22c55e",
    });

    const sorted = [...chartData.candles].sort((a, b) => a.time - b.time);
    const deduped: typeof sorted = [];
    for (const c of sorted) {
      if (deduped.length === 0 || c.time > deduped[deduped.length - 1].time) deduped.push(c);
    }

    const cd: CandlestickData<Time>[] = deduped.map((c) => ({
      time: c.time as Time, open: c.open, high: c.high, low: c.low, close: c.close,
    }));
    series.setData(cd);

    // Add trade plan lines
    const priceLines = [
      { price: plan.entry, color: "#a78bfa", title: "Entry", width: 2 },
      { price: plan.sl, color: "#ef4444", title: "SL", width: 2 },
      { price: plan.tp1, color: "#22c55e", title: "TP1", width: 2 },
      { price: plan.tp2, color: "#86efac", title: "TP2", width: 1 },
    ];

    for (const pl of priceLines) {
      series.createPriceLine({
        price: pl.price, color: pl.color, lineWidth: pl.width as any,
        lineStyle: LineStyle.Solid, axisLabelVisible: true, title: pl.title,
      });
    }

    // Support/Resistance from chart data
    if (chartData.levels) {
      const L = chartData.levels;
      if (L.rangeHigh) {
        series.createPriceLine({ price: L.rangeHigh, color: "#ef4444", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "Res" });
      }
      if (L.rangeLow) {
        series.createPriceLine({ price: L.rangeLow, color: "#22c55e", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "Sup" });
      }
    }

    chart.timeScale().fitContent();

    let disposed = false;
    const ro = new ResizeObserver((entries) => {
      if (disposed || entries.length === 0) return;
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) chart.applyOptions({ width, height });
    });
    ro.observe(container);

    return () => {
      disposed = true;
      ro.disconnect();
      try { chart.remove(); } catch {}
      chartRef.current = null;
    };
  }, [chartData, plan.entry, plan.sl, plan.tp1, plan.tp2]);

  // Notify parent
  useEffect(() => {
    onPlanChange?.(plan, metrics);
  }, [plan, metrics, onPlanChange]);

  const updatePlan = (changes: Partial<TradePlan>) => {
    setPlan((p) => ({ ...p, ...changes }));
  };

  const isLong = plan.tp1 > plan.entry;

  // Price range for visual bar
  const copyLots = () => {
    navigator.clipboard.writeText(metrics.lots);
  };

  return (
    <div className="space-y-4">
      {/* Chart + Visual Bar + Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-4">
        {/* Left: Chart + Price Bar */}
        <Card className="overflow-hidden">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">XAUUSD Visual Planner</CardTitle>
              <div className="flex gap-1">
                {(["h1", "h4"] as const).map((tf) => (
                  <button
                    key={tf}
                    onClick={() => setTimeframe(tf)}
                    className={`px-2 py-0.5 text-[10px] font-semibold rounded ${
                      timeframe === tf ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {tf.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="relative" style={{ height: 420 }} ref={chartContainerRef}>
              {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/80 z-20">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Right: Metrics Panel */}
        <div className="space-y-3">
          {/* Validity Banner */}
          <Card className={metrics.isValid ? "border-green-600/50" : "border-red-600/50"}>
            <CardContent className="pt-4 pb-3">
              <div className="flex items-center gap-2 mb-2">
                {metrics.isValid ? (
                  <Badge className="bg-green-500/20 text-green-400 border-green-500/30">PASS</Badge>
                ) : (
                  <Badge className="bg-red-500/20 text-red-400 border-red-500/30">BLOCKED</Badge>
                )}
                <span className="text-xs text-muted-foreground">
                  {isLong ? "Long" : "Short"} @ ${plan.entry.toFixed(2)}
                </span>
              </div>
              {metrics.violations.length > 0 && (
                <ul className="text-[11px] text-red-300 space-y-0.5">
                  {metrics.violations.map((v, i) => (
                    <li key={i}>• {v}</li>
                  ))}
                </ul>
              )}
              {metrics.isValid && (
                <p className="text-[11px] text-green-300">All FTMO safety checks passed.</p>
              )}
            </CardContent>
          </Card>

          {/* Position Size */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs">Position Size</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Lot Size</span>
                <span className="font-bold text-primary">{metrics.lots}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Volume</span>
                <span className="font-mono">{metrics.volume}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Ounces</span>
                <span className="font-mono">{metrics.ounces.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Margin Required</span>
                <span className="font-mono" data-testid="text-margin-required">${metrics.marginRequired.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Margin Available</span>
                <span className={`font-mono ${plan.balance - metrics.marginRequired < 0 ? "text-red-400" : "text-green-400"}`} data-testid="text-margin-available">
                  ${(plan.balance - metrics.marginRequired).toFixed(2)}
                </span>
              </div>
              <Button size="sm" variant="outline" className="w-full mt-1" onClick={copyLots}>
                <Copy className="h-3.5 w-3.5 mr-1" /> Copy Lots to cTrader
              </Button>
            </CardContent>
          </Card>

          {/* Risk / Reward */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs">Risk / Reward</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Risk Amount</span>
                <span className="font-bold text-red-400">${metrics.riskAmount.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Risk %</span>
                <span className="font-mono">{plan.riskPct.toFixed(2)}%</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">SL Distance</span>
                <span className="font-mono">${metrics.slDistance.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">TP1 R:R</span>
                <span className={`font-bold ${metrics.rr1 >= 3 ? "text-green-400" : "text-red-400"}`}>
                  {metrics.rr1.toFixed(2)}:1
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">TP2 R:R</span>
                <span className={`font-bold ${metrics.rr2 >= 3 ? "text-green-400" : "text-red-400"}`}>
                  {metrics.rr2.toFixed(2)}:1
                </span>
              </div>
            </CardContent>
          </Card>

          {/* P&L Scenarios */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs">P&L Scenarios</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="flex justify-between text-sm items-center">
                <span className="text-muted-foreground flex items-center gap-1">
                  <ArrowDown className="h-3 w-3 text-red-400" /> Hit SL
                </span>
                <span className="font-bold text-red-400">-${metrics.loss.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm items-center">
                <span className="text-muted-foreground flex items-center gap-1">
                  <ArrowUp className="h-3 w-3 text-green-400" /> Hit TP1
                </span>
                <span className="font-bold text-green-400">+${metrics.profit1.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm items-center">
                <span className="text-muted-foreground flex items-center gap-1">
                  <ArrowUp className="h-3 w-3 text-green-300" /> Hit TP2
                </span>
                <span className="font-bold text-green-300">+${metrics.profit2.toFixed(2)}</span>
              </div>
              <div className="pt-1 border-t text-[10px] text-muted-foreground">
                Net at TP1: ${(metrics.profit1 - metrics.loss).toFixed(2)} | Net at TP2: ${(metrics.profit2 - metrics.loss).toFixed(2)}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Order Ticket (cTrader-style) — chart lines follow these values automatically */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <CardTitle className="text-sm">Order Ticket</CardTitle>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                <label className="text-xs text-muted-foreground">Balance ($)</label>
                <input
                  type="number"
                  value={plan.balance}
                  onChange={(e) => updatePlan({ balance: Number(e.target.value) })}
                  className="w-28 bg-muted border rounded px-2 py-1 text-sm"
                  data-testid="calc-balance"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <label className="text-xs text-muted-foreground">Risk %</label>
                <input
                  type="number"
                  step={0.05}
                  value={plan.riskPct}
                  onChange={(e) => updatePlan({ riskPct: Number(e.target.value) })}
                  className="w-20 bg-muted border rounded px-2 py-1 text-sm"
                  data-testid="calc-risk"
                />
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground border-b">
                <th className="text-left py-1.5 font-medium">Level</th>
                <th className="text-left py-1.5 font-medium">Price ($)</th>
                <th className="text-right py-1.5 font-medium">Distance</th>
                <th className="text-right py-1.5 font-medium">Est. P&L</th>
                <th className="text-right py-1.5 font-medium">R:R</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border/50">
                <td className="py-2 font-semibold text-violet-400">Entry ({isLong ? "Buy" : "Sell"})</td>
                <td className="py-2">
                  <input
                    type="number"
                    step={0.01}
                    value={plan.entry}
                    onChange={(e) => updatePlan({ entry: Number(e.target.value) })}
                    className="w-32 bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-entry"
                  />
                </td>
                <td className="py-2 text-right text-muted-foreground">—</td>
                <td className="py-2 text-right text-muted-foreground">—</td>
                <td className="py-2 text-right text-muted-foreground">—</td>
              </tr>
              <tr className="border-b border-border/50">
                <td className="py-2 font-semibold text-red-400">Stop Loss</td>
                <td className="py-2">
                  <input
                    type="number"
                    step={0.01}
                    value={plan.sl}
                    onChange={(e) => updatePlan({ sl: Number(e.target.value) })}
                    className="w-32 bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-sl"
                  />
                </td>
                <td className="py-2 text-right font-mono" data-testid="ticket-sl-dist">${metrics.slDistance.toFixed(2)}</td>
                <td className="py-2 text-right font-bold text-red-400" data-testid="ticket-sl-pnl">-${metrics.loss.toFixed(2)}</td>
                <td className="py-2 text-right text-muted-foreground">1:1</td>
              </tr>
              <tr className="border-b border-border/50">
                <td className="py-2 font-semibold text-green-400">Take Profit 1</td>
                <td className="py-2">
                  <input
                    type="number"
                    step={0.01}
                    value={plan.tp1}
                    onChange={(e) => updatePlan({ tp1: Number(e.target.value) })}
                    className="w-32 bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-tp1"
                  />
                </td>
                <td className="py-2 text-right font-mono" data-testid="ticket-tp1-dist">${metrics.tp1Distance.toFixed(2)}</td>
                <td className="py-2 text-right font-bold text-green-400" data-testid="ticket-tp1-pnl">+${metrics.profit1.toFixed(2)}</td>
                <td className={`py-2 text-right font-bold ${metrics.rr1 >= 3 ? "text-green-400" : "text-red-400"}`}>{metrics.rr1.toFixed(2)}:1</td>
              </tr>
              <tr>
                <td className="py-2 font-semibold text-green-300">Take Profit 2</td>
                <td className="py-2">
                  <input
                    type="number"
                    step={0.01}
                    value={plan.tp2}
                    onChange={(e) => updatePlan({ tp2: Number(e.target.value) })}
                    className="w-32 bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-tp2"
                  />
                </td>
                <td className="py-2 text-right font-mono" data-testid="ticket-tp2-dist">${metrics.tp2Distance.toFixed(2)}</td>
                <td className="py-2 text-right font-bold text-green-300" data-testid="ticket-tp2-pnl">+${metrics.profit2.toFixed(2)}</td>
                <td className={`py-2 text-right font-bold ${metrics.rr2 >= 3 ? "text-green-400" : "text-red-400"}`}>{metrics.rr2.toFixed(2)}:1</td>
              </tr>
            </tbody>
          </table>
          <p className="text-[11px] text-muted-foreground mt-2">
            Type your prices here — the chart lines update automatically. Direction (Buy/Sell) is worked out from where your take profits sit relative to entry.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
