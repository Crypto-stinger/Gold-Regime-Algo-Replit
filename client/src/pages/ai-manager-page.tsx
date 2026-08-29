import { useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Brain,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  FileText,
  LineChart,
  RefreshCw,
  Shield,
  Sparkles,
  Sunrise,
  Sunset,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

type AgentsStatus = {
  agents: Array<{ id: string; name: string; status: string; mode: string; page: string; role?: string }>;
  broker: { ctraderEnabled: boolean; ctraderAutoTrade: boolean; ctraderIsLive: boolean };
  runtime: { executionMode: string; startupJobsEnabled: boolean };
};

type LiveStatus = {
  connected: boolean;
  trader: {
    running: boolean;
    regime: string;
    currentPrice: number;
    positions: unknown[];
    dailyPnl: number;
    totalPnl: number;
    balance: number;
    tradestoday?: number;
    consecutiveLosses: number;
    logs: Array<{ timestamp: string; type: string; message: string }>;
  } | null;
  tradeCounts?: {
    today: number;
    thisWeek: number;
    thisMonth: number;
    thisYear: number;
    allTime: number;
    pnlToday: number;
    pnlThisMonth: number;
    pnlThisYear: number;
    pnlAllTime: number;
  };
};

type AccountInfo = {
  connected: boolean;
  accountId: string | null;
  traderLogin?: string | null;
  balance?: number | null;
};

type MorningBriefing = {
  id: number;
  created_at: string;
  headline: string | null;
  briefing: any;
};

type SituationReport = {
  id: number;
  created_at: string;
  report_type: string;
  bias: string | null;
  regime: string | null;
  confidence: string | null;
  report: any;
  graded: boolean;
  accuracy_score: string | null;
};

type DailyReview = {
  id: number;
  createdAt: string;
  reviewDate: string;
  summary: string;
  noTradeReason: string | null;
  lossAnalysis: Array<{ trade?: string; reason?: string; lesson?: string }>;
  profitAnalysis: Array<{ trade?: string; reason?: string; reinforce?: string }>;
  dayStats: {
    closedTrades?: number;
    wins?: number;
    losses?: number;
    dayPnl?: number;
    blockReasons?: Record<string, number>;
  };
  proposedAdjustment: { key: string; to: number; rationale: string } | null;
  proposalStatus: string | null;
};

type PerformanceScore = {
  score: number;
  grade: string;
  label: string;
  message: string;
  stats: {
    closedTrades: number;
    winRate: number;
    returnPct: number;
    maxDrawdownPct: number;
  };
};

function money(value?: number | null) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "-";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(Number(value));
}

function pct(value?: number | null) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "-";
  return `${Number(value).toFixed(2)}%`;
}

function dateTime(value?: string | null) {
  if (!value) return "-";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

function pnlClass(value?: number | null) {
  if (!value) return "text-foreground";
  return value > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400";
}

function StatusBadge({ value }: { value: string }) {
  const raw = value.toLowerCase();
  const good = raw.includes("active") || raw.includes("running") || raw.includes("connected") || raw.includes("open");
  const warn = raw.includes("armed") || raw.includes("warning") || raw.includes("paused");
  return (
    <Badge variant="outline" className={good ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : warn ? "border-amber-500/40 text-amber-600 dark:text-amber-400" : ""}>
      {value}
    </Badge>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-md border bg-card/70 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-1 text-lg font-semibold ${tone === "good" ? "text-emerald-600 dark:text-emerald-400" : tone === "bad" ? "text-red-600 dark:text-red-400" : ""}`}>
        {value}
      </div>
    </div>
  );
}

function latest<T>(rows?: T[]): T | null {
  return rows && rows.length > 0 ? rows[0] : null;
}

function topBlockReasons(review?: DailyReview | null) {
  return Object.entries(review?.dayStats?.blockReasons || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
}

export default function AIManagerPage() {
  const { toast } = useToast();
  const { data: agents, isLoading: loadingAgents } = useQuery<AgentsStatus>({ queryKey: ["/api/agents/status"], refetchInterval: 30_000 });
  const { data: live } = useQuery<LiveStatus>({ queryKey: ["/api/live-trading/status"], refetchInterval: 10_000 });
  const { data: account } = useQuery<AccountInfo>({ queryKey: ["/api/live-trading/account-info"], refetchInterval: 10_000 });
  const { data: morning = [], isLoading: loadingMorning } = useQuery<MorningBriefing[]>({ queryKey: ["/api/morning-briefings"] });
  const { data: situations = [], isLoading: loadingSituations } = useQuery<SituationReport[]>({ queryKey: ["/api/situation-reports"] });
  const { data: reviews = [], isLoading: loadingReviews } = useQuery<DailyReview[]>({ queryKey: ["/api/daily-reviews"] });
  const { data: score } = useQuery<PerformanceScore>({ queryKey: ["/api/performance-score"], refetchInterval: 60_000 });

  const generateMorning = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/morning-briefings/generate")).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/morning-briefings"] });
      toast({ title: "Morning plan saved", description: "AI Manager has collected a fresh morning briefing." });
    },
    onError: (err: Error) => toast({ title: "Morning plan failed", description: err.message, variant: "destructive" }),
  });

  const generateSituation = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/situation-reports/generate")).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/situation-reports"] });
      toast({ title: "Situation report saved", description: "AI Manager has added a live market pulse." });
    },
    onError: (err: Error) => toast({ title: "Situation report failed", description: err.message, variant: "destructive" }),
  });

  const generateReview = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/daily-reviews/generate")).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/daily-reviews"] });
      queryClient.invalidateQueries({ queryKey: ["/api/performance-score"] });
      toast({ title: "Evening review saved", description: "AI Manager has collected today's review." });
    },
    onError: (err: Error) => toast({ title: "Evening review failed", description: err.message, variant: "destructive" }),
  });

  const latestMorning = latest(morning);
  const latestSituation = latest(situations);
  const latestReview = latest(reviews);
  const counts = live?.tradeCounts;
  const connected = Boolean(live?.connected || account?.connected);
  const running = Boolean(live?.trader?.running);
  const managerVerdict = useMemo(() => {
    if (!connected) return "Broker connection is offline. The manager can report, but broker-grounded evidence is incomplete.";
    if (!running) return "cTrader is connected. The strategy runner is stopped, so the manager is watching but not collecting live decisions.";
    if (live?.trader?.positions?.length) return "The manager is supervising an open demo position and will preserve the broker journal for review.";
    return "The manager is supervising the live demo runner. No position is open, so it is waiting for a valid setup.";
  }, [connected, running, live?.trader?.positions?.length]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Sparkles className="h-4 w-4 text-primary" />
            Consolidated agent desk
          </div>
          <h1 className="mt-2 text-2xl font-bold" data-testid="heading-ai-manager">AI Manager</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Morning plan, live situation pulse, evening review, agent status, broker evidence, and learning notes in one place.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => generateMorning.mutate()} disabled={generateMorning.isPending} data-testid="button-manager-morning">
            <Sunrise className={`mr-2 h-4 w-4 ${generateMorning.isPending ? "animate-spin" : ""}`} />
            Morning Plan
          </Button>
          <Button variant="outline" onClick={() => generateSituation.mutate()} disabled={generateSituation.isPending} data-testid="button-manager-situation">
            <RefreshCw className={`mr-2 h-4 w-4 ${generateSituation.isPending ? "animate-spin" : ""}`} />
            Situation Pulse
          </Button>
          <Button variant="outline" onClick={() => generateReview.mutate()} disabled={generateReview.isPending} data-testid="button-manager-review">
            <Sunset className={`mr-2 h-4 w-4 ${generateReview.isPending ? "animate-spin" : ""}`} />
            Evening Review
          </Button>
        </div>
      </div>

      <Alert className="border-cyan-500/35 bg-cyan-500/5">
        <Brain className="h-4 w-4 text-cyan-500" />
        <AlertTitle>Manager verdict</AlertTitle>
        <AlertDescription>{managerVerdict}</AlertDescription>
      </Alert>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Metric label="cTrader account" value={account?.traderLogin || account?.accountId || "not connected"} />
        <Metric label="Balance" value={money(account?.balance ?? live?.trader?.balance)} />
        <Metric label="Today" value={money(counts?.pnlToday ?? live?.trader?.dailyPnl ?? 0)} tone={(counts?.pnlToday ?? 0) >= 0 ? "good" : "bad"} />
        <Metric label="Bot status" value={running ? "Running" : connected ? "Connected" : "Offline"} tone={running ? "good" : undefined} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_0.9fr]">
        <Card className="border-amber-500/25 bg-amber-500/[0.04]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sunrise className="h-5 w-5 text-amber-500" />
              Morning Plan
            </CardTitle>
            <CardDescription>{latestMorning ? dateTime(latestMorning.created_at) : "No briefing saved yet"}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {loadingMorning ? (
              <Skeleton className="h-28" />
            ) : latestMorning ? (
              <>
                <p className="text-sm font-medium">{latestMorning.headline || latestMorning.briefing?.headline || "Morning briefing"}</p>
                <p className="text-sm text-muted-foreground">{latestMorning.briefing?.summary || latestMorning.briefing?.narrative || "No summary stored."}</p>
                {Array.isArray(latestMorning.briefing?.rankings) && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {latestMorning.briefing.rankings.slice(0, 4).map((r: any) => (
                      <div key={`${r.rank}-${r.market}`} className="rounded-md border bg-background/70 p-3 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">#{r.rank} {r.market}</span>
                          <Badge variant="outline">{r.stance || "watch"}</Badge>
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">Edge {r.edgeScore ?? "-"} / 100</div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No morning plan has been generated for this workspace yet.</p>
            )}
          </CardContent>
        </Card>

        <Card className="border-blue-500/25 bg-blue-500/[0.04]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <LineChart className="h-5 w-5 text-blue-500" />
              Live Situation
            </CardTitle>
            <CardDescription>{latestSituation ? dateTime(latestSituation.created_at) : "No situation report saved yet"}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {loadingSituations ? (
              <Skeleton className="h-28" />
            ) : latestSituation ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <StatusBadge value={latestSituation.bias || "neutral"} />
                  <StatusBadge value={latestSituation.regime || live?.trader?.regime || "unknown"} />
                  {latestSituation.confidence && <StatusBadge value={`${Math.round(Number(latestSituation.confidence) * 10)}% confidence`} />}
                </div>
                <p className="text-sm text-muted-foreground">{latestSituation.report?.summary || latestSituation.report?.marketOverview?.summary || "No narrative stored."}</p>
                {latestSituation.accuracy_score && (
                  <div className="rounded-md border bg-background/70 p-3 text-sm">
                    Forecast grade: <span className="font-semibold">{latestSituation.accuracy_score}/100</span>
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No live situation report has been generated yet.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_0.9fr]">
        <Card className="border-emerald-500/25 bg-emerald-500/[0.04]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sunset className="h-5 w-5 text-emerald-500" />
              Evening Review
            </CardTitle>
            <CardDescription>{latestReview ? dateTime(latestReview.createdAt) : "No daily review saved yet"}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loadingReviews ? (
              <Skeleton className="h-32" />
            ) : latestReview ? (
              <>
                <div className="grid gap-2 sm:grid-cols-4">
                  <Metric label="Trades" value={String(latestReview.dayStats?.closedTrades ?? 0)} />
                  <Metric label="P&L" value={money(latestReview.dayStats?.dayPnl ?? 0)} tone={(latestReview.dayStats?.dayPnl ?? 0) >= 0 ? "good" : "bad"} />
                  <Metric label="Wins" value={String(latestReview.dayStats?.wins ?? 0)} />
                  <Metric label="Losses" value={String(latestReview.dayStats?.losses ?? 0)} />
                </div>
                <div>
                  <div className="mb-1 text-xs font-semibold">Verdict</div>
                  <p className="text-sm text-muted-foreground">{latestReview.summary}</p>
                </div>
                {latestReview.noTradeReason && (
                  <div className="rounded-md border bg-background/70 p-3">
                    <div className="mb-1 text-xs font-semibold">Why it traded or stood down</div>
                    <p className="text-sm text-muted-foreground">{latestReview.noTradeReason}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {topBlockReasons(latestReview).map(([reason, count]) => (
                        <Badge key={reason} variant="secondary" className="text-[10px]">{reason}: {count}</Badge>
                      ))}
                    </div>
                  </div>
                )}
                {latestReview.lossAnalysis.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1 text-xs font-semibold">
                      <TrendingDown className="h-3.5 w-3.5 text-red-500" />
                      Loss analysis
                    </div>
                    {latestReview.lossAnalysis.slice(0, 3).map((loss, index) => (
                      <div key={index} className="rounded-md border bg-background/70 p-3 text-sm">
                        <div className="font-medium">{loss.trade}</div>
                        <p className="mt-1 text-muted-foreground">{loss.reason}</p>
                        {loss.lesson && <p className="mt-1 text-muted-foreground">Lesson: {loss.lesson}</p>}
                      </div>
                    ))}
                  </div>
                )}
                {latestReview.profitAnalysis.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1 text-xs font-semibold">
                      <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
                      Profit analysis
                    </div>
                    {latestReview.profitAnalysis.slice(0, 3).map((profit, index) => (
                      <div key={index} className="rounded-md border bg-background/70 p-3 text-sm">
                        <div className="font-medium">{profit.trade}</div>
                        <p className="mt-1 text-muted-foreground">{profit.reason}</p>
                        {profit.reinforce && <p className="mt-1 text-muted-foreground">Keep doing: {profit.reinforce}</p>}
                      </div>
                    ))}
                  </div>
                )}
                <div className="rounded-md border bg-background/70 p-3 text-sm">
                  {latestReview.proposedAdjustment ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className="gap-1"><CheckCircle2 className="h-3 w-3" /> Proposal</Badge>
                      <span>{latestReview.proposedAdjustment.key} {"->"} {String(latestReview.proposedAdjustment.to)}</span>
                      <span className="text-muted-foreground">Status: {latestReview.proposalStatus || "pending"}</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Shield className="h-4 w-4" />
                      No parameter change proposed.
                    </div>
                  )}
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No evening review has been generated for this workspace yet.</p>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-primary" />
                Agent Roll-Up
              </CardTitle>
              <CardDescription>What the specialist agents are reporting to the manager.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {loadingAgents ? (
                <Skeleton className="h-32" />
              ) : (
                (agents?.agents || []).map((agent) => (
                  <Link key={agent.id} href={agent.page}>
                    <div className="rounded-md border p-3 transition-colors hover:bg-muted/40">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-medium">{agent.name}</span>
                        <div className="flex gap-1.5">
                          <StatusBadge value={agent.status} />
                          <StatusBadge value={agent.mode} />
                        </div>
                      </div>
                      {agent.role && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{agent.role}</p>}
                    </div>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ClipboardList className="h-5 w-5 text-primary" />
                Report Card
              </CardTitle>
              <CardDescription>{score ? `Grade ${score.grade} - ${score.label}` : "Score unavailable"}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {score ? (
                <>
                  <div className="flex items-end gap-2">
                    <span className="text-5xl font-bold">{score.score}</span>
                    <span className="pb-1 text-muted-foreground">/100</span>
                  </div>
                  <p className="text-sm text-muted-foreground">{score.message}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Metric label="Closed trades" value={String(score.stats.closedTrades)} />
                    <Metric label="Win rate" value={pct(score.stats.winRate)} />
                    <Metric label="Return" value={pct(score.stats.returnPct)} tone={score.stats.returnPct >= 0 ? "good" : "bad"} />
                    <Metric label="Max DD" value={pct(score.stats.maxDrawdownPct)} />
                  </div>
                </>
              ) : (
                <Skeleton className="h-28" />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-primary" />
                Specialist Reports
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              <Button asChild variant="outline" className="justify-between">
                <Link href="/reports">Morning and session reports <ArrowRight className="h-4 w-4" /></Link>
              </Button>
              <Button asChild variant="outline" className="justify-between">
                <Link href="/daily-review">Daily reviews and proposals <ArrowRight className="h-4 w-4" /></Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      {!connected && (
        <Alert className="border-amber-500/40 bg-amber-500/5">
          <AlertTriangle className="h-4 w-4 text-amber-500" />
          <AlertTitle>Broker evidence missing</AlertTitle>
          <AlertDescription>
            Reviews can still use the internal database, but cTrader deal history is the ground truth for fills, slippage, commissions, and orphan trades.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
