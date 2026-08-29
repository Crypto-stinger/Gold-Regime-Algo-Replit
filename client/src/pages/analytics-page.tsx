import type React from "react";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Activity,
  BarChart3,
  BookOpenCheck,
  Brain,
  Database,
  LineChart,
  ListChecks,
  Radio,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";

type RowCountMap = Record<string, number>;

type TradeCounts = {
  today: number;
  thisWeek: number;
  thisMonth: number;
  thisYear: number;
  allTime: number;
  pnlToday: number;
  pnlThisWeek: number;
  pnlThisMonth: number;
  pnlThisYear: number;
  pnlAllTime: number;
};

type Decision = {
  id: number;
  timestamp: string;
  decision: string;
  side?: string | null;
  price?: number | string | null;
  regime?: string | null;
  block_reason?: string | null;
  outcome?: string | null;
  pnl?: number | string | null;
  notes?: string | null;
};

type Observation = {
  id: number;
  timestamp: string;
  price?: number | string | null;
  spread?: number | string | null;
  regime?: string | null;
  session?: string | null;
  notes?: string | null;
};

type AnalyticsOverview = {
  generatedAt: string;
  account: {
    connected: boolean;
    apiAccountId?: string | null;
    traderLogin?: string | null;
    isLive: boolean;
    balance?: number | null;
    leverage?: number | null;
    lastSpot?: number | null;
  };
  live: {
    running: boolean;
    trader?: {
      regime?: string;
      currentPrice?: number;
      dailyPnl?: number;
      totalPnl?: number;
      positions?: unknown[];
      consecutiveLosses?: number;
      logs?: unknown[];
    } | null;
    priceHistory?: unknown[];
  };
  performanceScore?: {
    score: number;
    grade: string;
    summary?: string;
    stats?: {
      winRate?: number;
      returnPct?: number;
      maxDrawdownPct?: number;
      closedTrades?: number;
    };
  } | null;
  tradeCounts: TradeCounts;
  liveTradeStats: {
    total: number;
    wins: number;
    losses: number;
    open: number;
    totalPnl: number;
    winRate: number;
  };
  decisionStats: {
    total: number;
    entries: number;
    skips: number;
    wins: number;
    losses: number;
    totalPnl?: number;
    total_pnl?: number;
  };
  decisions: Decision[];
  observations: Observation[];
  observationCount: number;
  learnings: Array<{ id: number; category: string; insight: string; confidence: number; times_reinforced?: number }>;
  reports: {
    latestReview?: any | null;
    latestMorning?: any | null;
    latestSituation?: any | null;
  };
  distributions: {
    blockReasons: Array<{ reason: string; count: number }>;
    regimes: Array<{ regime: string; count: number }>;
    dailyPnl: Array<{ day: string; trades: number; pnl: number }>;
  };
  tableCounts: RowCountMap;
  dataHealth?: {
    xauusd?: {
      m1?: number;
      m15?: number;
      h1?: number;
      h4?: number;
      daily?: number;
      lastFetched?: string | null;
    };
  };
};

const money = (value?: number | string | null) => {
  const n = Number(value ?? 0);
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 })}`;
};

const num = (value?: number | string | null, digits = 0) => {
  const n = Number(value ?? 0);
  return n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
};

const pct = (value?: number | string | null) => `${num(value, 1)}%`;

const shortDate = (value?: string | null) => {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

function StatTile({
  label,
  value,
  detail,
  icon: Icon,
  tone = "neutral",
}: {
  label: string;
  value: string;
  detail?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: "neutral" | "green" | "red" | "amber" | "blue";
}) {
  const tones = {
    neutral: "bg-muted text-muted-foreground",
    green: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    red: "bg-red-500/10 text-red-600 dark:text-red-400",
    amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    blue: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  };

  return (
    <div className="rounded-md border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium uppercase text-muted-foreground">{label}</div>
          <div className="mt-2 truncate text-2xl font-semibold">{value}</div>
          {detail && <div className="mt-1 text-xs text-muted-foreground">{detail}</div>}
        </div>
        <div className={`rounded-md p-2 ${tones[tone]}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
}

function CountPill({ label, value }: { label: string; value?: number }) {
  return (
    <div className="rounded-md border bg-muted/30 px-3 py-2">
      <div className="text-[10px] uppercase text-muted-foreground">{label}</div>
      <div className="mt-1 text-base font-semibold">{value ?? 0}</div>
    </div>
  );
}

function DistributionBars({ rows, labelKey }: { rows: Array<Record<string, any>>; labelKey: string }) {
  const max = Math.max(...rows.map((row) => Number(row.count) || 0), 1);
  if (rows.length === 0) {
    return <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No rows stored yet.</div>;
  }

  return (
    <div className="space-y-3">
      {rows.map((row) => {
        const label = String(row[labelKey] || "unknown");
        const value = Number(row.count) || 0;
        return (
          <div key={label} className="space-y-1.5">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="truncate font-medium">{label.replace(/_/g, " ")}</span>
              <span className="text-muted-foreground">{value}</span>
            </div>
            <Progress value={(value / max) * 100} className="h-2" />
          </div>
        );
      })}
    </div>
  );
}

function DailyPnlStrip({ rows }: { rows: Array<{ day: string; pnl: number; trades: number }> }) {
  const max = Math.max(...rows.map((row) => Math.abs(Number(row.pnl) || 0)), 1);
  if (rows.length === 0) {
    return <div className="flex h-24 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">No closed P&L rows yet.</div>;
  }

  return (
    <div className="flex h-28 items-end gap-1 rounded-md border bg-muted/20 p-3">
      {rows.map((row) => {
        const pnl = Number(row.pnl) || 0;
        const height = Math.max(8, Math.round((Math.abs(pnl) / max) * 84));
        const cls = pnl >= 0 ? "bg-emerald-500" : "bg-red-500";
        return (
          <div key={row.day} className="flex min-w-0 flex-1 items-end justify-center" title={`${row.day}: ${money(pnl)} from ${row.trades} trade(s)`}>
            <div className={`w-full max-w-5 rounded-sm ${cls}`} style={{ height }} />
          </div>
        );
      })}
    </div>
  );
}

function EvidenceRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between border-b py-2 text-sm last:border-b-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono font-semibold">{value}</span>
    </div>
  );
}

export default function AnalyticsPage() {
  const { data, isLoading, error } = useQuery<AnalyticsOverview>({
    queryKey: ["/api/analytics/overview"],
    refetchInterval: 15000,
    staleTime: 0,
  });

  const tableCounts = data?.tableCounts || {};
  const dataRows = data?.dataHealth?.xauusd;

  const recentDecisionMix = useMemo(() => {
    const decisions = data?.decisions || [];
    const entries = decisions.filter((d) => d.decision === "entry").length;
    const skips = decisions.filter((d) => d.decision === "skip").length;
    return { entries, skips, total: decisions.length };
  }, [data?.decisions]);

  if (error) {
    return (
      <div className="p-6">
        <Alert variant="destructive">
          <AlertTitle>Analytics unavailable</AlertTitle>
          <AlertDescription>{error instanceof Error ? error.message : "The analytics endpoint could not be loaded."}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-background">
      <div className="border-b bg-background/95 px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase text-muted-foreground">
              <Database className="h-3.5 w-3.5" />
              Analytics store
            </div>
            <h1 className="mt-2 text-2xl font-bold" data-testid="heading-analytics">Trading Analytics</h1>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              Stored evidence, trade outcomes, blocked decisions, market observations, reports, and data health for the demo strategy.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/ai-manager"><Sparkles className="mr-2 h-4 w-4" />AI Manager</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/logs"><ListChecks className="mr-2 h-4 w-4" />Raw Logs</Link>
            </Button>
          </div>
        </div>
      </div>

      <div className="space-y-6 p-6">
        {isLoading && !data ? (
          <div className="grid gap-4 md:grid-cols-4">
            {Array.from({ length: 8 }).map((_, index) => <Skeleton key={index} className="h-28" />)}
          </div>
        ) : (
          <>
            <Alert className={data?.account.connected ? "border-emerald-500/40 bg-emerald-500/5" : "border-amber-500/40 bg-amber-500/5"}>
              {data?.account.connected ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
              <AlertTitle>{data?.account.connected ? "cTrader evidence feed connected" : "Broker feed is offline"}</AlertTitle>
              <AlertDescription>
                Account {data?.account.traderLogin || data?.account.apiAccountId || "--"} · {data?.live.running ? "runner active" : "runner stopped"} · last refresh {shortDate(data?.generatedAt)}
              </AlertDescription>
            </Alert>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <StatTile label="Today P&L" value={money(data?.tradeCounts.pnlToday)} detail={`${data?.tradeCounts.today ?? 0} trades today`} icon={TrendingUp} tone={Number(data?.tradeCounts.pnlToday || 0) >= 0 ? "green" : "red"} />
              <StatTile label="Month P&L" value={money(data?.tradeCounts.pnlThisMonth)} detail={`${data?.tradeCounts.thisMonth ?? 0} trades this month`} icon={BarChart3} tone={Number(data?.tradeCounts.pnlThisMonth || 0) >= 0 ? "green" : "red"} />
              <StatTile label="Year P&L" value={money(data?.tradeCounts.pnlThisYear)} detail={`${data?.tradeCounts.thisYear ?? 0} trades this year`} icon={LineChart} tone={Number(data?.tradeCounts.pnlThisYear || 0) >= 0 ? "green" : "red"} />
              <StatTile label="Open Positions" value={String(data?.liveTradeStats.open ?? data?.live.trader?.positions?.length ?? 0)} detail={`regime: ${data?.live.trader?.regime || "unknown"}`} icon={Radio} tone={(data?.liveTradeStats.open || 0) > 0 ? "amber" : "blue"} />
            </div>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <CountPill label="Live trades" value={tableCounts.live_trades} />
              <CountPill label="Trade decisions" value={tableCounts.trade_decisions} />
              <CountPill label="Market observations" value={tableCounts.market_observations ?? data?.observationCount} />
              <CountPill label="AI learnings" value={tableCounts.ai_learnings} />
            </div>

            <div className="grid gap-4 xl:grid-cols-[1.25fr_0.75fr]">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base"><LineChart className="h-4 w-4" />30-Day P&L</CardTitle>
                  <CardDescription>{money(data?.tradeCounts.pnlAllTime)} all-time closed P&L across {data?.tradeCounts.allTime ?? 0} stored trades</CardDescription>
                </CardHeader>
                <CardContent>
                  <DailyPnlStrip rows={data?.distributions.dailyPnl || []} />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-4 w-4" />Report Card</CardTitle>
                  <CardDescription>{data?.performanceScore?.summary || "Waiting for enough closed trades."}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-end justify-between">
                    <div className="text-4xl font-bold">{data?.performanceScore?.score ?? "--"}</div>
                    <Badge variant="outline">Grade {data?.performanceScore?.grade || "--"}</Badge>
                  </div>
                  <Progress value={Number(data?.performanceScore?.score || 0)} />
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="rounded-md bg-muted/40 p-2"><div className="font-semibold">{pct(data?.performanceScore?.stats?.winRate ?? data?.liveTradeStats.winRate)}</div><div className="text-muted-foreground">Win rate</div></div>
                    <div className="rounded-md bg-muted/40 p-2"><div className="font-semibold">{pct(data?.performanceScore?.stats?.returnPct)}</div><div className="text-muted-foreground">Return</div></div>
                    <div className="rounded-md bg-muted/40 p-2"><div className="font-semibold">{pct(data?.performanceScore?.stats?.maxDrawdownPct)}</div><div className="text-muted-foreground">Max DD</div></div>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base"><Activity className="h-4 w-4" />Blocked Decisions</CardTitle>
                  <CardDescription>Last 30 days</CardDescription>
                </CardHeader>
                <CardContent>
                  <DistributionBars rows={data?.distributions.blockReasons || []} labelKey="reason" />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base"><Brain className="h-4 w-4" />Regime Mix</CardTitle>
                  <CardDescription>Last 7 days of observations</CardDescription>
                </CardHeader>
                <CardContent>
                  <DistributionBars rows={data?.distributions.regimes || []} labelKey="regime" />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base"><Database className="h-4 w-4" />Data Health</CardTitle>
                  <CardDescription>XAUUSD candle store</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  <EvidenceRow label="M1 candles" value={dataRows?.m1 ?? 0} />
                  <EvidenceRow label="M15 candles" value={dataRows?.m15 ?? 0} />
                  <EvidenceRow label="H1 candles" value={dataRows?.h1 ?? 0} />
                  <EvidenceRow label="H4 candles" value={dataRows?.h4 ?? 0} />
                  <EvidenceRow label="Daily candles" value={dataRows?.daily ?? 0} />
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base"><ListChecks className="h-4 w-4" />Recent Decision Evidence</CardTitle>
                  <CardDescription>{recentDecisionMix.entries} entries · {recentDecisionMix.skips} skips in the latest {recentDecisionMix.total}</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="max-h-96 overflow-auto">
                    {(data?.decisions || []).slice(0, 12).map((decision) => (
                      <div key={decision.id} className="grid gap-2 border-b p-4 text-sm last:border-b-0 md:grid-cols-[9rem_1fr_auto]">
                        <div className="text-xs text-muted-foreground">{shortDate(decision.timestamp)}</div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={decision.decision === "entry" ? "default" : "secondary"}>{decision.decision}</Badge>
                            {decision.side && <Badge variant="outline">{decision.side}</Badge>}
                            {decision.regime && <Badge variant="outline">{decision.regime}</Badge>}
                          </div>
                          <div className="mt-2 truncate text-muted-foreground">
                            {decision.block_reason || decision.notes || "No notes recorded"}
                          </div>
                        </div>
                        <div className="text-right font-mono text-xs">
                          <div>{decision.price ? `$${num(decision.price, 2)}` : "--"}</div>
                          {decision.pnl != null && <div className={Number(decision.pnl) >= 0 ? "text-emerald-600" : "text-red-600"}>{money(decision.pnl)}</div>}
                        </div>
                      </div>
                    ))}
                    {(data?.decisions || []).length === 0 && <div className="p-6 text-sm text-muted-foreground">No trade decisions stored yet.</div>}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base"><BookOpenCheck className="h-4 w-4" />Recent Market Observations</CardTitle>
                  <CardDescription>{data?.observationCount ?? 0} observations stored</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="max-h-96 overflow-auto">
                    {(data?.observations || []).slice(0, 12).map((observation) => (
                      <div key={observation.id} className="grid gap-2 border-b p-4 text-sm last:border-b-0 md:grid-cols-[9rem_1fr_auto]">
                        <div className="text-xs text-muted-foreground">{shortDate(observation.timestamp)}</div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {observation.regime && <Badge variant="outline">{observation.regime}</Badge>}
                            {observation.session && <Badge variant="secondary">{observation.session}</Badge>}
                          </div>
                          <div className="mt-2 truncate text-muted-foreground">{observation.notes || "Market snapshot recorded"}</div>
                        </div>
                        <div className="text-right font-mono text-xs">
                          <div>{observation.price ? `$${num(observation.price, 2)}` : "--"}</div>
                          <div className="text-muted-foreground">spr {num(observation.spread, 2)}</div>
                        </div>
                      </div>
                    ))}
                    {(data?.observations || []).length === 0 && <div className="p-6 text-sm text-muted-foreground">No market observations stored yet.</div>}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Latest Morning Plan</CardTitle>
                  <CardDescription>{shortDate(data?.reports.latestMorning?.created_at)}</CardDescription>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">
                  {data?.reports.latestMorning?.headline || data?.reports.latestMorning?.briefing?.headline || "No morning briefing stored yet."}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Latest Situation Pulse</CardTitle>
                  <CardDescription>{shortDate(data?.reports.latestSituation?.created_at)}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2 text-sm text-muted-foreground">
                  <div>{data?.reports.latestSituation?.report?.summary || data?.reports.latestSituation?.report?.verdict || "No situation report stored yet."}</div>
                  {data?.reports.latestSituation?.bias && <Badge variant="outline">{data.reports.latestSituation.bias}</Badge>}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Latest Evening Review</CardTitle>
                  <CardDescription>{shortDate(data?.reports.latestReview?.created_at)}</CardDescription>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">
                  {data?.reports.latestReview?.summary || data?.reports.latestReview?.report?.verdict || "No daily review stored yet."}
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
