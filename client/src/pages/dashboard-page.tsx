import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Area, AreaChart, CartesianGrid, XAxis, YAxis, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend,
} from "recharts";
import { TrendingUp, TrendingDown, Target, Activity, BarChart3, FlaskConical, ArrowRight, Trophy, AlertCircle } from "lucide-react";
import { ExportMenu } from "@/components/export-menu";
import type { BacktestResult } from "@shared/schema";

type BacktestSummary = Omit<BacktestResult, "trades" | "equityCurve"> & { tradeCount: number };

function StatCard({
  label,
  value,
  sub,
  positive,
  icon: Icon,
  loading,
}: {
  label: string;
  value: string;
  sub?: string;
  positive?: boolean;
  icon: React.ElementType;
  loading?: boolean;
}) {
  return (
    <Card data-testid={`card-stat-${label.toLowerCase().replace(/\s/g, "-")}`}>
      <CardContent className="pt-5 pb-4 px-5">
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-8 w-16" />
          </div>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-1">{label}</p>
              <p
                className={`text-2xl font-bold leading-tight ${positive === true ? "text-emerald-600 dark:text-emerald-400" : positive === false ? "text-red-500 dark:text-red-400" : ""}`}
                data-testid={`value-${label.toLowerCase().replace(/\s/g, "-")}`}
              >
                {value}
              </p>
              {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
            </div>
            <div className="w-9 h-9 rounded-md bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
              <Icon className="w-4 h-4 text-primary" />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const REGIME_COLORS = {
  trend: "hsl(43,84%,45%)",
  range: "hsl(200,70%,45%)",
  neutral: "hsl(0,0%,60%)",
};

export default function DashboardPage() {
  const { data: backtests, isLoading } = useQuery<BacktestSummary[]>({
    queryKey: ["/api/backtests"],
  });

  const latest = backtests?.[0] as BacktestSummary | undefined;

  const { data: fullResult, isLoading: loadingFull } = useQuery<BacktestResult>({
    queryKey: ["/api/backtest", latest?.id],
    enabled: !!latest?.id,
  });

  const hasData = !!fullResult;
  const stats = fullResult?.stats;

  const recentTrades = fullResult?.trades.slice(-10).reverse() ?? [];

  const pieData = fullResult
    ? [
        { name: "Trend", value: fullResult.regimeDistribution.trend },
        { name: "Range", value: fullResult.regimeDistribution.range },
      ]
    : [];

  return (
    <div className="flex flex-col h-full overflow-auto">
      <div className="p-6 border-b bg-background/80 backdrop-blur-sm sticky top-0 z-10">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl font-semibold" data-testid="heading-dashboard">Dashboard</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {hasData
                ? `Latest backtest · ${fullResult.config.fromDate} → ${fullResult.config.toDate}`
                : "No backtest results yet"}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {fullResult && <ExportMenu result={fullResult} />}
            <Button asChild data-testid="button-run-backtest">
              <Link href="/backtest">
                <FlaskConical className="w-4 h-4 mr-1.5" />
                Run Backtest
              </Link>
            </Button>
          </div>
        </div>
      </div>

      {!hasData && !isLoading && !loadingFull && (
        <div className="flex-1 flex items-center justify-center p-12">
          <div className="text-center max-w-sm">
            <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
              <BarChart3 className="w-8 h-8 text-primary" />
            </div>
            <h2 className="text-lg font-semibold mb-2">No Results Yet</h2>
            <p className="text-sm text-muted-foreground mb-6">
              Run your first backtest to see the Gold Regime strategy performance metrics here.
            </p>
            <Button asChild data-testid="button-start-first-backtest">
              <Link href="/backtest">
                Get Started <ArrowRight className="w-4 h-4 ml-1.5" />
              </Link>
            </Button>
          </div>
        </div>
      )}

      {(hasData || loadingFull) && (
        <div className="p-6 space-y-6">
          {/* KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              label="Final Balance"
              value={stats ? `$${stats.finalBalance.toLocaleString()}` : "—"}
              sub={stats ? `Started $${fullResult!.config.startingBalance.toLocaleString()}` : undefined}
              positive={stats ? stats.totalPnl >= 0 : undefined}
              icon={stats && stats.totalPnl >= 0 ? TrendingUp : TrendingDown}
              loading={loadingFull}
            />
            <StatCard
              label="Total Return"
              value={stats ? `${stats.totalPnlPercent > 0 ? "+" : ""}${stats.totalPnlPercent}%` : "—"}
              sub={stats ? `$${stats.totalPnl >= 0 ? "+" : ""}${stats.totalPnl.toFixed(2)} P&L` : undefined}
              positive={stats ? stats.totalPnl >= 0 : undefined}
              icon={Activity}
              loading={loadingFull}
            />
            <StatCard
              label="Win Rate"
              value={stats ? `${stats.winRate}%` : "—"}
              sub={stats ? `${stats.wins}W / ${stats.losses}L` : undefined}
              positive={stats ? stats.winRate >= 50 : undefined}
              icon={Target}
              loading={loadingFull}
            />
            <StatCard
              label="Profit Factor"
              value={stats ? `${stats.profitFactor}x` : "—"}
              sub={stats ? `Max DD: ${stats.maxDrawdownPercent}%` : undefined}
              positive={stats ? stats.profitFactor >= 1.5 : undefined}
              icon={Trophy}
              loading={loadingFull}
            />
          </div>

          {/* Second KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              label="Total Trades"
              value={stats ? `${stats.totalTrades}` : "—"}
              sub={stats ? `${stats.avgHoldingHours}h avg hold` : undefined}
              icon={BarChart3}
              loading={loadingFull}
            />
            <StatCard
              label="Expectancy"
              value={stats ? `$${stats.expectancy.toFixed(2)}` : "—"}
              sub="Per trade avg"
              positive={stats ? stats.expectancy > 0 : undefined}
              icon={TrendingUp}
              loading={loadingFull}
            />
            <StatCard
              label="Trend Win Rate"
              value={stats ? `${stats.trendWinRate}%` : "—"}
              sub={stats ? `${stats.trendTrades} trades` : undefined}
              positive={stats ? stats.trendWinRate >= 50 : undefined}
              icon={TrendingUp}
              loading={loadingFull}
            />
            <StatCard
              label="Range Win Rate"
              value={stats ? `${stats.rangeWinRate}%` : "—"}
              sub={stats ? `${stats.rangeTrades} trades` : undefined}
              positive={stats ? stats.rangeWinRate >= 50 : undefined}
              icon={Activity}
              loading={loadingFull}
            />
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Equity Curve */}
            <Card className="lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Equity Curve</CardTitle>
                <CardDescription className="text-xs">Balance over time</CardDescription>
              </CardHeader>
              <CardContent>
                {loadingFull ? (
                  <Skeleton className="h-52 w-full" />
                ) : (
                  <ResponsiveContainer width="100%" height={208}>
                    <AreaChart data={fullResult?.equityCurve} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="balGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="hsl(43,84%,45%)" stopOpacity={0.25} />
                          <stop offset="95%" stopColor="hsl(43,84%,45%)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis
                        dataKey="time"
                        tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                        tickFormatter={(v) => v?.substring(5, 10) ?? ""}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                        tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
                        width={52}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "hsl(var(--popover))",
                          border: "1px solid hsl(var(--border))",
                          borderRadius: "6px",
                          fontSize: 12,
                        }}
                        formatter={(val: number) => [`$${val.toLocaleString()}`, "Balance"]}
                      />
                      <Area
                        type="monotone"
                        dataKey="balance"
                        stroke="hsl(43,84%,45%)"
                        strokeWidth={2}
                        fill="url(#balGrad)"
                        dot={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* Regime Distribution */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Regime Distribution</CardTitle>
                <CardDescription className="text-xs">H4 candles by type</CardDescription>
              </CardHeader>
              <CardContent>
                {loadingFull ? (
                  <Skeleton className="h-52 w-full" />
                ) : (
                  <ResponsiveContainer width="100%" height={208}>
                    <PieChart>
                      <Pie
                        data={pieData}
                        cx="50%"
                        cy="45%"
                        outerRadius={72}
                        dataKey="value"
                        label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                        labelLine={false}
                        fontSize={11}
                      >
                        <Cell fill={REGIME_COLORS.trend} />
                        <Cell fill={REGIME_COLORS.range} />
                      </Pie>
                      <Legend
                        iconType="circle"
                        iconSize={8}
                        wrapperStyle={{ fontSize: 12 }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Recent Trades */}
          <Card>
            <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Recent Trades</CardTitle>
                <CardDescription className="text-xs">Last 10 closed positions</CardDescription>
              </div>
              <Button variant="outline" size="sm" asChild data-testid="button-view-all-trades">
                <Link href="/trades">
                  View All <ArrowRight className="w-3 h-3 ml-1" />
                </Link>
              </Button>
            </CardHeader>
            <CardContent>
              {loadingFull ? (
                <div className="space-y-2">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <Skeleton key={i} className="h-9 w-full" />
                  ))}
                </div>
              ) : recentTrades.length === 0 ? (
                <div className="text-sm text-muted-foreground text-center py-4">No trades yet</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-xs text-muted-foreground">
                        <th className="text-left pb-2 font-medium">Date</th>
                        <th className="text-left pb-2 font-medium">Dir</th>
                        <th className="text-left pb-2 font-medium">Regime</th>
                        <th className="text-right pb-2 font-medium">Entry</th>
                        <th className="text-right pb-2 font-medium">Exit</th>
                        <th className="text-right pb-2 font-medium">P&L</th>
                        <th className="text-right pb-2 font-medium">Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentTrades.map((trade) => (
                        <tr key={trade.id} className="border-b last:border-0" data-testid={`row-trade-${trade.id.slice(0, 8)}`}>
                          <td className="py-2 text-muted-foreground text-xs">{trade.exitTime.substring(0, 10)}</td>
                          <td className="py-2">
                            <Badge
                              variant="outline"
                              className={`text-xs ${trade.direction === "long" ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : "border-red-500/40 text-red-600 dark:text-red-400"}`}
                            >
                              {trade.direction === "long" ? "↑ Long" : "↓ Short"}
                            </Badge>
                          </td>
                          <td className="py-2">
                            <Badge
                              variant="outline"
                              className={`text-xs ${trade.regime === "trend" ? "border-amber-500/40 text-amber-600 dark:text-amber-400" : "border-blue-500/40 text-blue-600 dark:text-blue-400"}`}
                            >
                              {trade.regime}
                            </Badge>
                          </td>
                          <td className="py-2 text-right font-mono text-xs">{trade.entryPrice.toFixed(2)}</td>
                          <td className="py-2 text-right font-mono text-xs">{trade.exitPrice.toFixed(2)}</td>
                          <td className={`py-2 text-right font-mono text-xs font-medium ${trade.pnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
                            {trade.pnl >= 0 ? "+" : ""}${trade.pnl.toFixed(2)}
                          </td>
                          <td className="py-2 text-right">
                            <Badge
                              className={`text-xs ${trade.result === "win" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-0" : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0"}`}
                            >
                              {trade.result === "win" ? "Win" : "Loss"}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
