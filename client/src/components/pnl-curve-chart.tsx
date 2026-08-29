import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface PlotPoint {
  price: number;
  pnl: number;
}

interface PnLCurveChartProps {
  plot: PlotPoint[];
  entryPrice: number;
  stopPrice: number;
  takeProfitPrice: number;
  breakevenPrice: number;
  dollarRisk: number;
}

export function PnLCurveChart({
  plot,
  entryPrice,
  stopPrice,
  takeProfitPrice,
  breakevenPrice,
  dollarRisk,
}: PnLCurveChartProps) {
  const svgData = useMemo(() => {
    if (!plot || plot.length < 2) return null;

    const prices = plot.map((p) => p.price);
    const pnls = plot.map((p) => p.pnl);
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const minPnl = Math.min(...pnls);
    const maxPnl = Math.max(...pnls);

    const width = 800;
    const height = 320;
    const padding = { top: 20, right: 60, bottom: 40, left: 60 };
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;

    const xScale = (p: number) =>
      padding.left + ((p - minPrice) / (maxPrice - minPrice)) * chartW;
    const yScale = (pnl: number) =>
      padding.top + chartH - ((pnl - minPnl) / (maxPnl - minPnl || 1)) * chartH;

    // Zero P&L line
    const zeroY = yScale(0);

    // Polyline for the curve
    const points = plot.map((p) => `${xScale(p.price)},${yScale(p.pnl)}`).join(" ");

    // Vertical marker lines
    const markers = [
      { price: stopPrice, label: "SL", color: "#ef4444" },
      { price: entryPrice, label: "Entry", color: "#a78bfa" },
      { price: breakevenPrice, label: "BE", color: "#f59e0b" },
      { price: takeProfitPrice, label: "TP", color: "#22c55e" },
    ];

    return { width, height, padding, points, zeroY, markers, xScale, yScale, minPrice, maxPrice, minPnl, maxPnl };
  }, [plot, entryPrice, stopPrice, takeProfitPrice, breakevenPrice]);

  if (!svgData) return null;

  const { width, height, padding, points, zeroY, markers, xScale, yScale, minPrice, maxPrice, minPnl, maxPnl } = svgData;

  // X-axis ticks (every $20)
  const xTicks: number[] = [];
  for (let p = Math.ceil(minPrice / 20) * 20; p <= maxPrice; p += 20) {
    xTicks.push(p);
  }

  // Y-axis ticks
  const yStep = Math.max(100, Math.round((maxPnl - minPnl) / 5 / 100) * 100) || 100;
  const yTicks: number[] = [];
  for (let v = Math.floor(minPnl / yStep) * yStep; v <= maxPnl + 0.001; v += yStep) {
    yTicks.push(v);
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-xs">P&L Curve (±$100)</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ maxHeight: 340 }}>
          {/* Background grid */}
          {yTicks.map((v) => (
            <line
              key={`h-${v}`}
              x1={padding.left}
              y1={yScale(v)}
              x2={width - padding.right}
              y2={yScale(v)}
              stroke="rgba(255,255,255,0.06)"
              strokeWidth={1}
            />
          ))}
          {xTicks.map((p) => (
            <line
              key={`v-${p}`}
              x1={xScale(p)}
              y1={padding.top}
              x2={xScale(p)}
              y2={height - padding.bottom}
              stroke="rgba(255,255,255,0.06)"
              strokeWidth={1}
            />
          ))}

          {/* Zero line */}
          <line
            x1={padding.left}
            y1={zeroY}
            x2={width - padding.right}
            y2={zeroY}
            stroke="rgba(255,255,255,0.25)"
            strokeWidth={1}
            strokeDasharray="4 4"
          />

          {/* P&L curve */}
          <polyline
            fill="none"
            stroke="#3b82f6"
            strokeWidth={2}
            points={points}
          />

          {/* Fill area above/below zero */}
          <path
            d={`M ${xScale(plot[0].price)},${zeroY} ${points.split(" ").map((pt, i) => `L ${pt}`).join(" ")} L ${xScale(plot[plot.length - 1].price)},${zeroY} Z`}
            fill="rgba(59,130,246,0.08)"
          />

          {/* Vertical markers */}
          {markers.map((m) => {
            const x = xScale(m.price);
            if (x < padding.left || x > width - padding.right) return null;
            return (
              <g key={m.label}>
                <line
                  x1={x}
                  y1={padding.top}
                  x2={x}
                  y2={height - padding.bottom}
                  stroke={m.color}
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  opacity={0.7}
                />
                <rect
                  x={x - 20}
                  y={padding.top - 14}
                  width={40}
                  height={14}
                  rx={3}
                  fill={m.color}
                  opacity={0.9}
                />
                <text
                  x={x}
                  y={padding.top - 4}
                  textAnchor="middle"
                  fill="#000"
                  fontSize={9}
                  fontWeight="bold"
                >
                  {m.label}
                </text>
              </g>
            );
          })}

          {/* X axis */}
          <line
            x1={padding.left}
            y1={height - padding.bottom}
            x2={width - padding.right}
            y2={height - padding.bottom}
            stroke="rgba(255,255,255,0.15)"
            strokeWidth={1}
          />
          {xTicks.map((p) => (
            <text
              key={`xt-${p}`}
              x={xScale(p)}
              y={height - padding.bottom + 16}
              textAnchor="middle"
              fill="#9ca3af"
              fontSize={9}
            >
              ${p.toFixed(0)}
            </text>
          ))}
          <text
            x={width / 2}
            y={height - 4}
            textAnchor="middle"
            fill="#9ca3af"
            fontSize={10}
          >
            Price (XAUUSD)
          </text>

          {/* Y axis */}
          <line
            x1={padding.left}
            y1={padding.top}
            x2={padding.left}
            y2={height - padding.bottom}
            stroke="rgba(255,255,255,0.15)"
            strokeWidth={1}
          />
          {yTicks.map((v) => (
            <text
              key={`yt-${v}`}
              x={padding.left - 8}
              y={yScale(v) + 3}
              textAnchor="end"
              fill="#9ca3af"
              fontSize={9}
            >
              ${v.toFixed(0)}
            </text>
          ))}
          <text
            x={14}
            y={height / 2}
            textAnchor="middle"
            fill="#9ca3af"
            fontSize={10}
            transform={`rotate(-90, 14, ${height / 2})`}
          >
            P&L ($)
          </text>
        </svg>

        {/* Legend */}
        <div className="flex flex-wrap gap-3 px-4 pb-3 text-[10px]">
          {markers.map((m) => (
            <div key={m.label} className="flex items-center gap-1">
              <div className="w-2 h-2 rounded-full" style={{ backgroundColor: m.color }} />
              <span className="text-muted-foreground">{m.label}: ${m.price.toFixed(2)}</span>
            </div>
          ))}
          <div className="flex items-center gap-1">
            <div className="w-4 h-0.5 bg-blue-500" />
            <span className="text-muted-foreground">Max risk: -${dollarRisk.toFixed(0)}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
