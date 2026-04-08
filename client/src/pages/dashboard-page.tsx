import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Area, AreaChart, CartesianGrid, XAxis, YAxis, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend, BarChart, Bar,
} from "recharts";
import { TrendingUp, TrendingDown, Target, Activity, BarChart3, FlaskConical, ArrowRight, Trophy, Ban, Globe, Search, Trash2, Clock, Eye, Circle, Wifi, WifiOff, RefreshCw, ChevronDown, Newspaper, ExternalLink, Play, Save, Rocket, Zap, CalendarDays } from "lucide-react";
import { useState, useEffect, useMemo } from "react";
import { ExportMenu } from "@/components/export-menu";
import { MarketAnalysisPanel } from "@/components/market-analysis-panel";
import { StrategyChart } from "@/components/strategy-chart";
import { useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { BacktestResult } from "@shared/schema";

type BacktestSummary = Omit<BacktestResult, "trades" | "equityCurve"> & { tradeCount: number };

type AsianMarketSnapshot = {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
  timestamp: string;
};

type AccountInfo = {
  connected: boolean;
  accountId?: string;
  traderLogin?: string;
  balance?: number;
  leverage?: number;
  leverageSource?: string;
  lastSpot?: { bid: number; ask: number; timestamp: number };
};

type DiscoveredAccount = {
  ctidTraderAccountId: number;
  traderLogin: number;
  isLive: boolean;
  brokerName: string;
};

function StatCard({ label, value, sub, positive, icon: Icon, loading }: {
  label: string; value: string; sub?: string; positive?: boolean; icon: React.ElementType; loading?: boolean;
}) {
  return (
    <Card data-testid={`card-stat-${label.toLowerCase().replace(/\s/g, "-")}`}>
      <CardContent className="pt-5 pb-4 px-5">
        {loading ? (
          <div className="space-y-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-8 w-16" /></div>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-1">{label}</div>
              <div className={`text-2xl font-bold leading-tight ${positive === true ? "text-emerald-600 dark:text-emerald-400" : positive === false ? "text-red-500 dark:text-red-400" : ""}`}
                data-testid={`value-${label.toLowerCase().replace(/\s/g, "-")}`}>
                {value}
              </div>
              {sub && <div className="text-xs text-muted-foreground mt-0.5">{sub}</div>}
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

type SessionInfo = {
  name: string;
  startUtc: number;
  endUtc: number;
  color: string;
};

const SESSIONS: SessionInfo[] = [
  { name: "Sydney", startUtc: 21, endUtc: 6, color: "text-purple-400" },
  { name: "Tokyo", startUtc: 0, endUtc: 9, color: "text-pink-400" },
  { name: "London", startUtc: 7, endUtc: 16, color: "text-blue-400" },
  { name: "New York", startUtc: 13, endUtc: 22, color: "text-amber-400" },
];

function isSessionOpen(session: SessionInfo, utcHour: number): boolean {
  if (session.startUtc < session.endUtc) {
    return utcHour >= session.startUtc && utcHour < session.endUtc;
  }
  return utcHour >= session.startUtc || utcHour < session.endUtc;
}

function isForexMarketOpen(now: Date): boolean {
  const utcDay = now.getUTCDay();
  const utcHour = now.getUTCHours();
  if (utcDay === 6) return false;
  if (utcDay === 0 && utcHour < 21) return false;
  if (utcDay === 5 && utcHour >= 21) return false;
  return true;
}

function formatSessionTime(utcHour: number): string {
  const d = new Date();
  d.setUTCHours(utcHour, 0, 0, 0);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
}

function getNextOpenTime(): string {
  const now = new Date();
  const target = new Date(now);
  const utcDay = now.getUTCDay();
  if (utcDay === 6) {
    target.setUTCDate(target.getUTCDate() + (7 - utcDay));
  } else if (utcDay === 0 && now.getUTCHours() < 21) {
    // same day at 21:00 UTC
  } else {
    target.setUTCDate(target.getUTCDate() + 1);
  }
  target.setUTCHours(21, 0, 0, 0);
  if (target <= now) target.setUTCDate(target.getUTCDate() + 1);
  return target.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }) + " " +
    target.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

function MarketHoursIndicator() {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  const utcHour = now.getUTCHours();
  const marketOpen = isForexMarketOpen(now);

  return (
    <Card data-testid="card-market-hours">
      <CardContent className="py-3 px-5">
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-2 shrink-0">
            <Clock className="w-3.5 h-3.5 text-primary" />
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">XAUUSD Market</span>
            {marketOpen ? (
              <Badge className="bg-emerald-500/20 text-emerald-400 border-emerald-500/30 text-xs" data-testid="badge-market-open">
                <Circle className="w-2 h-2 mr-1 fill-emerald-400" />OPEN
              </Badge>
            ) : (
              <Badge className="bg-red-500/20 text-red-400 border-red-500/30 text-xs" data-testid="badge-market-closed">
                <Circle className="w-2 h-2 mr-1 fill-red-400" />CLOSED
              </Badge>
            )}
          </div>

          {!marketOpen && (
            <span className="text-xs text-muted-foreground" data-testid="text-next-open">
              Opens {getNextOpenTime()}
            </span>
          )}

          <div className="flex items-center gap-3 ml-auto flex-wrap">
            {SESSIONS.map((session) => {
              const open = marketOpen && isSessionOpen(session, utcHour);
              return (
                <div
                  key={session.name}
                  className="flex items-center gap-1.5"
                  data-testid={`session-${session.name.toLowerCase().replace(/\s/g, "-")}`}
                >
                  <Circle className={`w-2 h-2 ${open ? "fill-emerald-400 text-emerald-400" : "fill-red-400 text-red-400"}`} />
                  <span className={`text-xs font-medium ${open ? session.color : "text-muted-foreground"}`}>
                    {session.name}
                  </span>
                  <span className="text-xs text-muted-foreground hidden sm:inline">
                    {formatSessionTime(session.startUtc)}–{formatSessionTime(session.endUtc)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function AccountInfoPanel() {
  const { toast } = useToast();
  const { data: accountInfo } = useQuery<AccountInfo>({
    queryKey: ["/api/live-trading/account-info"],
    refetchInterval: 5000,
  });

  const { data: lockedParams } = useQuery<Record<string, any>>({
    queryKey: ["/api/locked-params"],
  });

  const [showSwitcher, setShowSwitcher] = useState(false);
  const [accounts, setAccounts] = useState<DiscoveredAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);

  const switchMutation = useMutation({
    mutationFn: async ({ accountId, isLive }: { accountId: number; isLive: boolean }) => {
      const res = await apiRequest("POST", "/api/live-trading/switch-account", {
        accountId,
        isLive,
      });
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/live-trading/account-info"] });
      queryClient.invalidateQueries({ queryKey: ["/api/live-trading/status"] });
      queryClient.invalidateQueries({ queryKey: ["/api/live-trading/price-history"] });
      setShowSwitcher(false);
      toast({ title: "Account Switched", description: `Connected to account ${data.accountId}. Balance: $${data.balance?.toLocaleString()}` });
    },
    onError: (err: Error) => {
      toast({ title: "Switch Failed", description: err.message, variant: "destructive" });
    },
  });

  const discoverAccounts = async () => {
    setLoadingAccounts(true);
    try {
      const res = await apiRequest("POST", "/api/live-trading/discover-accounts", {});
      const data = await res.json();
      setAccounts(data.accounts || []);
    } catch (e) {}
    setLoadingAccounts(false);
  };

  const bid = accountInfo?.lastSpot?.bid;
  const ask = accountInfo?.lastSpot?.ask;
  const spread = bid && ask ? ((ask - bid) * 100).toFixed(1) : null;

  const displayLeverage = accountInfo?.leverage || lockedParams?.leverage || null;
  const leverageSource = accountInfo?.leverageSource || "config";

  return (
    <Card data-testid="card-account-info" className="h-full">
      <CardContent className="py-3 px-4">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            {accountInfo?.connected ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-red-400" />
            )}
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Account Info</span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => {
              setShowSwitcher(!showSwitcher);
              if (!showSwitcher && accounts.length === 0) discoverAccounts();
            }}
            data-testid="button-switch-account"
          >
            <RefreshCw className="w-3 h-3 mr-1" />Switch
          </Button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">cTrader ID</span>
            <span className="text-xs font-mono font-medium" data-testid="text-account-id">
              {accountInfo?.accountId || "—"}
            </span>
          </div>
          {(accountInfo?.traderLogin || (accounts.length > 0 && accounts[0]?.traderLogin)) && (
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Login</span>
              <span className="text-xs font-mono font-medium" data-testid="text-trader-login">
                {accountInfo?.traderLogin || accounts[0]?.traderLogin}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Balance</span>
            <span className="text-xs font-mono font-medium" data-testid="text-balance">
              ${accountInfo?.balance?.toLocaleString(undefined, { minimumFractionDigits: 2 }) || "—"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Leverage</span>
            <span className="text-xs font-mono font-medium" data-testid="text-leverage">
              {displayLeverage ? (
                <>
                  1:{displayLeverage}
                  {leverageSource === "config" && (
                    <span className="text-[9px] text-muted-foreground ml-1">(config)</span>
                  )}
                </>
              ) : "—"}
            </span>
          </div>
          {bid && (
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Bid / Ask</span>
              <span className="text-xs font-mono font-medium" data-testid="text-bid-ask">
                {bid.toFixed(2)} / {ask?.toFixed(2)} <span className="text-muted-foreground">({spread}c)</span>
              </span>
            </div>
          )}
        </div>

        {showSwitcher && (
          <div className="mt-3 pt-3 border-t border-border space-y-2">
            <span className="text-xs font-medium text-muted-foreground">Available Accounts</span>
            {loadingAccounts ? (
              <div className="text-xs text-muted-foreground">Loading...</div>
            ) : (
              <div className="space-y-1">
                {accounts.map((acc) => (
                  <Button
                    key={acc.ctidTraderAccountId}
                    variant={String(acc.ctidTraderAccountId) === accountInfo?.accountId ? "secondary" : "ghost"}
                    size="sm"
                    className="w-full justify-between h-7 text-xs"
                    disabled={switchMutation.isPending || String(acc.ctidTraderAccountId) === accountInfo?.accountId}
                    onClick={() => switchMutation.mutate({ accountId: acc.ctidTraderAccountId, isLive: acc.isLive })}
                    data-testid={`button-account-${acc.ctidTraderAccountId}`}
                  >
                    <span className="font-mono">{acc.traderLogin}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground">{acc.brokerName}</span>
                      <Badge variant={acc.isLive ? "destructive" : "secondary"} className="text-[10px] h-4 px-1">
                        {acc.isLive ? "LIVE" : "DEMO"}
                      </Badge>
                    </div>
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type PriceTick = { time: number; price: number };

function LiveMiniChart() {
  const { data } = useQuery<{ prices: PriceTick[] }>({
    queryKey: ["/api/live-trading/price-history"],
    refetchInterval: 10000,
  });

  const prices = data?.prices || [];
  const hasData = prices.length >= 2;

  const chartData = useMemo(() => {
    if (!hasData) return [];
    return prices.map((p) => ({
      time: new Date(p.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      price: p.price,
    }));
  }, [prices, hasData]);

  const currentPrice = prices.length > 0 ? prices[prices.length - 1].price : null;
  const startPrice = prices.length > 1 ? prices[0].price : null;
  const changeAmt = currentPrice && startPrice ? currentPrice - startPrice : null;
  const changePct = changeAmt && startPrice ? (changeAmt / startPrice) * 100 : null;
  const isUp = (changeAmt ?? 0) >= 0;

  const minPrice = hasData ? Math.min(...prices.map(p => p.price)) : 0;
  const maxPrice = hasData ? Math.max(...prices.map(p => p.price)) : 0;
  const padding = (maxPrice - minPrice) * 0.1 || 1;

  return (
    <Card data-testid="card-live-mini-chart" className="h-full">
      <CardContent className="py-3 px-4 h-full flex flex-col">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2">
            <Activity className="w-3.5 h-3.5 text-primary" />
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">XAUUSD Live</span>
          </div>
          {currentPrice && (
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold font-mono" data-testid="text-live-price">
                ${currentPrice.toFixed(2)}
              </span>
              {changeAmt !== null && (
                <span className={`text-xs font-mono font-semibold ${isUp ? "text-emerald-400" : "text-red-400"}`} data-testid="text-price-change">
                  {isUp ? "+" : ""}{changeAmt.toFixed(2)} ({changePct?.toFixed(3)}%)
                </span>
              )}
            </div>
          )}
        </div>
        {hasData ? (
          <div className="flex-1 min-h-[140px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 5, right: 5, bottom: 0, left: 5 }}>
                <defs>
                  <linearGradient id="miniChartGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={isUp ? "#10b981" : "#ef4444"} stopOpacity={0.3} />
                    <stop offset="100%" stopColor={isUp ? "#10b981" : "#ef4444"} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <YAxis domain={[minPrice - padding, maxPrice + padding]} hide />
                <XAxis dataKey="time" hide />
                <Tooltip
                  contentStyle={{ background: "#1a1a2e", border: "1px solid #333", borderRadius: 8, fontSize: 11 }}
                  labelStyle={{ color: "#888" }}
                  formatter={(v: number) => [`$${v.toFixed(2)}`, "Price"]}
                />
                <Area
                  type="monotone"
                  dataKey="price"
                  stroke={isUp ? "#10b981" : "#ef4444"}
                  strokeWidth={1.5}
                  fill="url(#miniChartGrad)"
                  dot={false}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground min-h-[140px]">
            {prices.length === 0 ? "Waiting for price data..." : "Collecting data points..."}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type AnalystIdea = {
  id: number;
  source: string;
  title: string;
  url: string;
  content: string;
  fetched_at: string;
};

function AnalystInsightsPanel() {
  const { data: ideas, isLoading } = useQuery<AnalystIdea[]>({
    queryKey: ["/api/analyst-ideas"],
    staleTime: 300000,
  });

  const refreshMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/analyst-ideas/refresh");
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/analyst-ideas"] });
    },
  });

  const items = ideas?.slice(0, 3) || [];

  return (
    <Card data-testid="card-analyst-insights">
      <CardContent className="py-3 px-5">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Newspaper className="w-3.5 h-3.5 text-primary" />
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">TradingView Analysis</span>
            <Badge variant="outline" className="text-[10px] h-4 px-1.5 border-primary/30 text-primary">Goldviewfx</Badge>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => refreshMutation.mutate()}
            disabled={refreshMutation.isPending}
            data-testid="button-refresh-analyst-dashboard"
          >
            <RefreshCw className={`w-3 h-3 mr-1 ${refreshMutation.isPending ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
        {isLoading ? (
          <div className="text-xs text-muted-foreground">Loading analyst insights...</div>
        ) : items.length === 0 ? (
          <div className="text-xs text-muted-foreground">No analyst insights available. Click Refresh to fetch latest from TradingView.</div>
        ) : (
          <div className="space-y-2">
            {items.map((idea) => {
              const age = Math.round((Date.now() - new Date(idea.fetched_at).getTime()) / (1000 * 60 * 60));
              const ageStr = age < 1 ? "just now" : age < 24 ? `${age}h ago` : `${Math.round(age / 24)}d ago`;
              return (
                <div key={idea.id} className="bg-muted/40 rounded-md p-2.5" data-testid={`dashboard-analyst-idea-${idea.id}`}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-medium text-xs truncate">{idea.title}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] text-muted-foreground">{ageStr}</span>
                      <a href={idea.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline" data-testid={`link-analyst-idea-${idea.id}`}>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground line-clamp-2">{idea.content}</p>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { data: backtests, isLoading } = useQuery<BacktestSummary[]>({ queryKey: ["/api/backtests"], staleTime: 0, refetchOnMount: "always" });
  const activeId = selectedId ?? backtests?.[0]?.id ?? null;

  const { data: fullResult, isLoading: loadingFull } = useQuery<BacktestResult>({
    queryKey: ["/api/backtest", activeId],
    enabled: !!activeId,
    staleTime: 0,
    refetchOnMount: "always",
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/backtest/${id}`);
    },
    onSuccess: (_data, deletedId) => {
      if (selectedId === deletedId) setSelectedId(null);
      queryClient.invalidateQueries({ queryKey: ["/api/backtests"] });
    },
  });

  const saveStrategyMutation = useMutation({
    mutationFn: async (bt: BacktestSummary) => {
      const name = prompt("Name this strategy:", `Strategy ${new Date(bt.createdAt).toLocaleDateString()} (${bt.stats.returnPct}% return)`);
      if (!name) throw new Error("cancelled");
      await apiRequest("POST", "/api/strategies", {
        name,
        category: Number(bt.stats.returnPct) >= 100 ? "HIGH" : Number(bt.stats.returnPct) >= 30 ? "MED" : "LOW",
        config: bt.config,
        stats: bt.stats,
        diagnostics: (bt as any).diagnostics ?? null,
        notes: `Saved from backtest ${bt.id.slice(0, 8)} — ${bt.stats.totalTrades} trades, ${bt.stats.winRate}% win, ${bt.stats.profitFactor} PF`,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/strategies"] });
      toast({ title: "Strategy saved", description: "You can view and export it from the Advisor page." });
    },
    onError: (err: Error) => {
      if (err.message !== "cancelled") {
        toast({ title: "Failed to save strategy", description: err.message, variant: "destructive" });
      }
    },
  });

  const handleImplement = (config: Record<string, any>, preserveDates = false) => {
    if (preserveDates && config.startDate && config.endDate) {
      localStorage.setItem("advisorSuggestedConfig", JSON.stringify(config));
    } else {
      const { startDate, endDate, ...params } = config;
      localStorage.setItem("advisorSuggestedConfig", JSON.stringify(params));
    }
    navigate("/backtest");
    toast({ title: "Strategy loaded", description: preserveDates ? "Pre-filled with original settings and date range." : "Backtest form has been pre-filled with this strategy's parameters. Run a backtest to verify." });
  };

  const { data: asianMarkets } = useQuery<AsianMarketSnapshot[]>({
    queryKey: ["/api/market/asian"],
  });

  const hasData = !!fullResult;
  const stats = fullResult?.stats;
  const recentTrades = fullResult?.trades.slice(-10).reverse() ?? [];

  const regimePie = fullResult ? [
    { name: "Range", value: fullResult.regimeCounts.range, fill: "hsl(200,70%,45%)" },
    { name: "Trend", value: fullResult.regimeCounts.trend, fill: "hsl(43,84%,45%)" },
    { name: "No Trade", value: fullResult.regimeCounts.no_trade, fill: "hsl(0,0%,55%)" },
  ] : [];

  const regimeTradePie = stats ? [
    { name: "Range", value: stats.rangeTrades, fill: "hsl(200,70%,45%)" },
    { name: "Trend", value: stats.trendTrades, fill: "hsl(43,84%,45%)" },
  ] : [];

  const hasAsianData = asianMarkets && asianMarkets.length > 0 && asianMarkets.some(a => a.price > 0);

  const testPeriod = useMemo(() => {
    if (!fullResult) return null;
    const config = fullResult.config;
    let earliest: Date | null = null;
    let latest: Date | null = null;
    if (config?.startDate && config?.endDate) {
      earliest = new Date(config.startDate);
      latest = new Date(config.endDate);
    } else if (fullResult.trades?.length) {
      const times = fullResult.trades.map(t => new Date(t.entryTime).getTime()).filter(t => !isNaN(t));
      if (times.length > 0) {
        earliest = new Date(Math.min(...times));
        latest = new Date(Math.max(...times));
      }
    }
    if (!earliest || !latest || isNaN(earliest.getTime()) || isNaN(latest.getTime())) return null;
    const diffMs = latest.getTime() - earliest.getTime();
    const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
    const weeks = Math.floor(diffDays / 7);
    const remainDays = diffDays % 7;
    const fmt = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    let duration = "";
    if (weeks > 0) duration += `${weeks}w`;
    if (remainDays > 0) duration += `${duration ? " " : ""}${remainDays}d`;
    if (!duration) duration = "< 1 day";
    return { start: fmt(earliest), end: fmt(latest), duration, weeks, days: diffDays };
  }, [fullResult]);

  return (
    <div className="flex flex-col h-full overflow-auto">
      <div className="p-6 border-b bg-background/80 backdrop-blur-sm sticky top-0 z-10">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl font-semibold" data-testid="heading-dashboard">Dashboard</h1>
            <div className="text-sm text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
              {hasData ? (
                <>
                  <span>{selectedId ? "Viewing saved backtest" : "Latest backtest"}</span>
                  {fullResult.dataSource === "synthetic" && (
                    <Badge variant="outline" className="text-xs border-amber-500/40 text-amber-600 dark:text-amber-400">Synthetic Data</Badge>
                  )}
                  {fullResult.dataSource === "real" && (
                    <Badge variant="outline" className="text-xs border-emerald-500/40 text-emerald-600 dark:text-emerald-400">Real Data</Badge>
                  )}
                  <span className="text-xs text-muted-foreground">({backtests?.length ?? 0} total saved)</span>
                  {testPeriod && (
                    <Badge variant="outline" className="text-xs border-blue-500/40 text-blue-600 dark:text-blue-400" data-testid="badge-test-period">
                      <Clock className="w-3 h-3 mr-1" />
                      {testPeriod.start} — {testPeriod.end} ({testPeriod.duration})
                    </Badge>
                  )}
                </>
              ) : <span>No backtest results yet</span>}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {fullResult && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleImplement(fullResult.config as any)}
                  data-testid="button-implement-selected"
                >
                  <Rocket className="w-4 h-4 mr-1.5" />
                  Implement Strategy
                </Button>
                <ExportMenu result={fullResult} />
              </>
            )}
            <Button onClick={() => setShowAnalysis(true)} data-testid="button-analyze-market">
              <Zap className="w-4 h-4 mr-1.5" />Analyze Market
            </Button>
          </div>
        </div>
      </div>

      {/* Market Hours + Account Info + Live Chart */}
      <div className="px-6 pt-4 space-y-4">
        <MarketHoursIndicator />
        <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4">
          <AccountInfoPanel />
          <LiveMiniChart />
        </div>
      </div>

      {/* Strategy Chart */}
      <div className="px-6 pt-4">
        <StrategyChart />
      </div>

      {/* Asian Markets Banner */}
      {hasAsianData && (
        <div className="px-6 pt-4">
          <Card>
            <CardContent className="py-3 px-5">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-1.5 shrink-0">
                  <Globe className="w-3.5 h-3.5 text-primary" />
                  <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Asian Markets</span>
                </div>
                <div className="flex items-center gap-4 flex-wrap">
                  {asianMarkets!.filter(a => a.price > 0).map((idx) => (
                    <div key={idx.symbol} className="flex items-center gap-2" data-testid={`asian-index-${idx.symbol}`}>
                      <span className="text-xs font-medium">{idx.name}</span>
                      <span className="text-xs font-mono">{idx.price.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</span>
                      <span className={`text-xs font-mono font-semibold ${idx.changePct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
                        {idx.changePct >= 0 ? "+" : ""}{idx.changePct.toFixed(2)}%
                      </span>
                    </div>
                  ))}
                </div>
                <span className="text-xs text-muted-foreground ml-auto shrink-0">
                  via Twelve Data
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* TradingView Analyst Insights */}
      <div className="px-6 pt-4">
        <AnalystInsightsPanel />
      </div>

      {!hasData && !isLoading && !loadingFull && (
        <div className="flex-1 flex items-center justify-center p-12">
          <div className="text-center max-w-sm">
            <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
              <BarChart3 className="w-8 h-8 text-primary" />
            </div>
            <h2 className="text-lg font-semibold mb-2">No Results Yet</h2>
            <div className="text-sm text-muted-foreground mb-6">Run your first backtest with the v2 regime engine. Fetch live data or use synthetic for testing.</div>
            <Button asChild data-testid="button-start-first-backtest">
              <Link href="/backtest">Get Started <ArrowRight className="w-4 h-4 ml-1.5" /></Link>
            </Button>
          </div>
        </div>
      )}

      {(hasData || loadingFull) && (
        <div className="p-6 space-y-6">
          {/* KPI Row 1 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Final Balance" value={stats ? `$${stats.finalBalance.toLocaleString()}` : "--"}
              sub={stats ? `Started $${fullResult!.config.startingBalance.toLocaleString()}` : undefined}
              positive={stats ? stats.netPnl >= 0 : undefined}
              icon={stats && stats.netPnl >= 0 ? TrendingUp : TrendingDown} loading={loadingFull} />
            <StatCard label="Net Return" value={stats ? `${stats.returnPct > 0 ? "+" : ""}${stats.returnPct}%` : "--"}
              sub={stats ? `$${stats.netPnl >= 0 ? "+" : ""}${stats.netPnl.toFixed(2)} P&L` : undefined}
              positive={stats ? stats.netPnl >= 0 : undefined}
              icon={Activity} loading={loadingFull} />
            <StatCard label="Win Rate" value={stats ? `${stats.winRate}%` : "--"}
              sub={stats ? `${stats.wins}W / ${stats.losses}L` : undefined}
              positive={stats ? stats.winRate >= 40 : undefined}
              icon={Target} loading={loadingFull} />
            <StatCard label="Profit Factor" value={stats ? `${stats.profitFactor}x` : "--"}
              sub={stats ? `Max DD: ${stats.maxDrawdownPct.toFixed(1)}%` : undefined}
              positive={stats ? stats.profitFactor >= 1.5 : undefined}
              icon={Trophy} loading={loadingFull} />
          </div>

          {/* KPI Row 2: Regime Breakdown */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Total Trades" value={stats ? `${stats.totalTrades}` : "--"}
              sub={stats ? `Avg R: ${stats.avgR}R` : undefined}
              icon={BarChart3} loading={loadingFull} />
            <StatCard label="Range Trades" value={stats ? `${stats.rangeTrades}` : "--"}
              sub={stats ? `Win ${stats.rangeWinRate}% · $${stats.rangePnl.toFixed(0)}` : undefined}
              positive={stats ? stats.rangePnl >= 0 : undefined}
              icon={Activity} loading={loadingFull} />
            <StatCard label="Trend Trades" value={stats ? `${stats.trendTrades}` : "--"}
              sub={stats ? `Win ${stats.trendWinRate}% · $${stats.trendPnl.toFixed(0)}` : undefined}
              positive={stats ? stats.trendPnl >= 0 : undefined}
              icon={TrendingUp} loading={loadingFull} />
            <StatCard label="No-Trade Bars" value={stats ? `${stats.noTradeBarCount.toLocaleString()}` : "--"}
              sub="Bars filtered out"
              icon={Ban} loading={loadingFull} />
          </div>

          {/* Diagnostics Panel */}
          {fullResult?.diagnostics && (
            <Card>
              <CardHeader className="pb-2 flex flex-row items-center gap-2">
                <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
                  <Search className="w-3.5 h-3.5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-base">Filter Diagnostics</CardTitle>
                  <CardDescription className="text-xs">Where bars are being blocked in the decision chain</CardDescription>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  {[
                    { label: "Session Block", value: fullResult.diagnostics.blockedBySession, color: "text-muted-foreground" },
                    { label: "News Block", value: fullResult.diagnostics.blockedByNews, color: "text-muted-foreground" },
                    { label: "Gap Block", value: fullResult.diagnostics.blockedByGap, color: "text-muted-foreground" },
                    { label: "Midpoint Block", value: fullResult.diagnostics.blockedByMidpointBand, color: "text-amber-600 dark:text-amber-400" },
                    { label: "Retest Dist Block", value: fullResult.diagnostics.blockedByRetestDistance, color: "text-amber-600 dark:text-amber-400" },
                    { label: "Narrow Range Block", value: fullResult.diagnostics.blockedByNarrowRange, color: "text-amber-600 dark:text-amber-400" },
                    { label: "Extreme ATR Block", value: fullResult.diagnostics.blockedByExtremeATR, color: "text-amber-600 dark:text-amber-400" },
                    { label: "Wick Ratio Block", value: fullResult.diagnostics.blockedByWickRatio, color: "text-amber-600 dark:text-amber-400" },
                    { label: "Compression Block", value: fullResult.diagnostics.blockedByCompression, color: "text-amber-600 dark:text-amber-400" },
                    { label: "Expansion Block", value: fullResult.diagnostics.blockedByExpansion, color: "text-amber-600 dark:text-amber-400" },
                    { label: "Peak Hours Block", value: fullResult.diagnostics.blockedByPeakHours || 0, color: "text-muted-foreground" },
                    { label: "Avoid Hours Block", value: fullResult.diagnostics.blockedByAvoidHours || 0, color: "text-muted-foreground" },
                    { label: "Max Trades/Day", value: fullResult.diagnostics.blockedByMaxTradesPerDay, color: "text-muted-foreground" },
                    { label: "Max Drawdown", value: fullResult.diagnostics.blockedByMaxDrawdown, color: "text-destructive" },
                    { label: "Daily Loss Limit", value: fullResult.diagnostics.blockedByDailyLossLimit, color: "text-destructive" },
                    { label: "Consec Loss Pause", value: fullResult.diagnostics.blockedByConsecutiveLossLimit, color: "text-destructive" },
                    { label: "Reduced Size (Loss)", value: fullResult.diagnostics.reducedSizeAfterLossCount, color: "text-amber-600 dark:text-amber-400" },
                    { label: "ATR Risk Scaled", value: fullResult.diagnostics.atrScaledRiskCount, color: "text-amber-600 dark:text-amber-400" },
                    { label: "2nd Trade Reduced", value: fullResult.diagnostics.secondTradeReducedRiskCount, color: "text-amber-600 dark:text-amber-400" },
                    { label: "Buy Candidates", value: fullResult.diagnostics.buyCandidates, color: "text-emerald-600 dark:text-emerald-400" },
                    { label: "Sell Candidates", value: fullResult.diagnostics.sellCandidates, color: "text-red-500 dark:text-red-400" },
                    { label: "Accepted Buys", value: fullResult.diagnostics.acceptedBuyTrades, color: "text-emerald-600 dark:text-emerald-400" },
                    { label: "Accepted Sells", value: fullResult.diagnostics.acceptedSellTrades, color: "text-red-500 dark:text-red-400" },
                  ].map(({ label, value, color }) => (
                    <div key={label} className="bg-muted/40 rounded-md p-2.5" data-testid={`diag-${label.toLowerCase().replace(/[\s\/]/g, "-")}`}>
                      <div className="text-xs text-muted-foreground mb-0.5">{label}</div>
                      <div className={`text-lg font-bold font-mono ${color}`}>{(value ?? 0).toLocaleString()}</div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Equity Curve */}
            <Card className="lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Equity Curve</CardTitle>
                <CardDescription className="text-xs">Balance over time</CardDescription>
              </CardHeader>
              <CardContent>
                {loadingFull ? <Skeleton className="h-52 w-full" /> : (
                  <ResponsiveContainer width="100%" height={208}>
                    <AreaChart data={fullResult?.equityCurve} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="balGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="hsl(43,84%,45%)" stopOpacity={0.25} />
                          <stop offset="95%" stopColor="hsl(43,84%,45%)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="time" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                        tickFormatter={(v) => v?.substring(5, 10) ?? ""} interval="preserveStartEnd" />
                      <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                        tickFormatter={(v) => `$${v}`} width={52} />
                      <Tooltip contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: "6px", fontSize: 12 }}
                        formatter={(val: number) => [`$${val.toLocaleString()}`, "Balance"]} />
                      <Area type="monotone" dataKey="balance" stroke="hsl(43,84%,45%)" strokeWidth={2} fill="url(#balGrad)" dot={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* Regime Distribution */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Regime Classification</CardTitle>
                <CardDescription className="text-xs">H1 bars by regime</CardDescription>
              </CardHeader>
              <CardContent>
                {loadingFull ? <Skeleton className="h-52 w-full" /> : (
                  <ResponsiveContainer width="100%" height={208}>
                    <PieChart>
                      <Pie data={regimePie} cx="50%" cy="45%" outerRadius={68} dataKey="value"
                        label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                        labelLine={false} fontSize={10}>
                        {regimePie.map((e, i) => <Cell key={i} fill={e.fill} />)}
                      </Pie>
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Trades by Regime + Monthly */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Trades by Regime</CardTitle>
              </CardHeader>
              <CardContent>
                {loadingFull ? <Skeleton className="h-36 w-full" /> : (
                  <ResponsiveContainer width="100%" height={140}>
                    <PieChart>
                      <Pie data={regimeTradePie} cx="50%" cy="50%" outerRadius={55} dataKey="value"
                        label={({ name, value }) => `${name}: ${value}`} labelLine={false} fontSize={11}>
                        {regimeTradePie.map((e, i) => <Cell key={i} fill={e.fill} />)}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Monthly P&L</CardTitle>
              </CardHeader>
              <CardContent>
                {loadingFull ? <Skeleton className="h-36 w-full" /> : (
                  <ResponsiveContainer width="100%" height={140}>
                    <BarChart data={fullResult?.monthlyReturns} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="month" tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }}
                        tickFormatter={(v) => v?.substring(5) ?? ""} />
                      <YAxis tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(v) => `${v}%`} width={32} />
                      <Tooltip contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: "6px", fontSize: 12 }}
                        formatter={(val: number) => [`${val.toFixed(2)}%`, "Return"]} />
                      <Bar dataKey="return" radius={[3, 3, 0, 0]}>
                        {(fullResult?.monthlyReturns ?? []).map((m, i) => (
                          <Cell key={i} fill={m.return >= 0 ? "hsl(43,84%,45%)" : "hsl(0,62%,50%)"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Backtest History Log */}
          {backtests && backtests.length > 0 && (
            <Card>
              <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Clock className="w-4 h-4" />
                    Backtest History
                  </CardTitle>
                  <CardDescription className="text-xs">{backtests.length} saved results — click to view, compare, or delete</CardDescription>
                </div>
                {selectedId && (
                  <Button variant="outline" size="sm" onClick={() => setSelectedId(null)} data-testid="button-view-latest">
                    View Latest
                  </Button>
                )}
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-xs text-muted-foreground">
                        <th className="text-left pb-2 font-medium">Run Date</th>
                        <th className="text-left pb-2 font-medium">Test Period</th>
                        <th className="text-left pb-2 font-medium">Source</th>
                        <th className="text-right pb-2 font-medium">Trades</th>
                        <th className="text-right pb-2 font-medium">Win%</th>
                        <th className="text-right pb-2 font-medium">PF</th>
                        <th className="text-right pb-2 font-medium">Return</th>
                        <th className="text-right pb-2 font-medium">Max DD</th>
                        <th className="text-right pb-2 font-medium">RR</th>
                        <th className="text-right pb-2 font-medium">Risk%</th>
                        <th className="text-center pb-2 font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {backtests.map((bt) => {
                        const isActive = bt.id === activeId;
                        return (
                          <tr
                            key={bt.id}
                            className={`border-b last:border-0 cursor-pointer transition-colors ${isActive ? "bg-primary/5 border-primary/20" : "hover:bg-muted/50"}`}
                            onClick={() => setSelectedId(bt.id)}
                            data-testid={`row-backtest-${bt.id.slice(0, 8)}`}
                          >
                            <td className="py-2 text-muted-foreground text-xs font-mono">
                              {new Date(bt.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                            </td>
                            <td className="py-2 text-muted-foreground text-[10px]" data-testid={`text-period-${bt.id.slice(0, 8)}`}>
                              {(() => {
                                const s = bt.config.startDate;
                                const e = bt.config.endDate;
                                if (s && e) {
                                  const sd = new Date(s);
                                  const ed = new Date(e);
                                  const diffD = Math.round((ed.getTime() - sd.getTime()) / 86400000);
                                  const w = Math.floor(diffD / 7);
                                  return `${sd.toLocaleDateString(undefined, { month: "short", day: "numeric" })} - ${ed.toLocaleDateString(undefined, { month: "short", day: "numeric" })} (${w}w)`;
                                }
                                return "Full range";
                              })()}
                            </td>
                            <td className="py-2">
                              <Badge variant="outline" className={`text-xs ${bt.dataSource === "real" ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : "border-amber-500/40 text-amber-600 dark:text-amber-400"}`}>
                                {bt.dataSource === "real" ? "Real" : "Synth"}
                              </Badge>
                            </td>
                            <td className="py-2 text-right font-mono text-xs">{bt.tradeCount}</td>
                            <td className="py-2 text-right font-mono text-xs">{bt.stats.winRate}%</td>
                            <td className="py-2 text-right font-mono text-xs">{bt.stats.profitFactor}</td>
                            <td className={`py-2 text-right font-mono text-xs font-medium ${bt.stats.returnPct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
                              {bt.stats.returnPct >= 0 ? "+" : ""}{bt.stats.returnPct}%
                            </td>
                            <td className={`py-2 text-right font-mono text-xs ${bt.stats.maxDrawdownPct <= 20 ? "text-emerald-600 dark:text-emerald-400" : bt.stats.maxDrawdownPct <= 40 ? "text-amber-600 dark:text-amber-400" : "text-red-500 dark:text-red-400"}`}>
                              {bt.stats.maxDrawdownPct}%
                            </td>
                            <td className="py-2 text-right font-mono text-xs">{bt.config.rewardRatio}:1</td>
                            <td className="py-2 text-right font-mono text-xs">{bt.config.riskPerTradePct ?? "-"}%</td>
                            <td className="py-2 text-center">
                              <div className="flex items-center justify-center gap-1">
                                {isActive && <Eye className="w-3.5 h-3.5 text-primary" />}
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 w-6 p-0 text-muted-foreground hover:text-emerald-600"
                                  title="Implement — pre-fill backtest with these params"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleImplement(bt.config as any);
                                  }}
                                  data-testid={`button-implement-${bt.id.slice(0, 8)}`}
                                >
                                  <Rocket className="w-3.5 h-3.5" />
                                </Button>
                                {bt.config.startDate && bt.config.endDate && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 w-6 p-0 text-muted-foreground hover:text-amber-500"
                                    title={`Implement with original dates: ${bt.config.startDate} → ${bt.config.endDate}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleImplement(bt.config as any, true);
                                    }}
                                    data-testid={`button-implement-dates-${bt.id.slice(0, 8)}`}
                                  >
                                    <CalendarDays className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 w-6 p-0 text-muted-foreground hover:text-blue-600"
                                  title="Save as strategy"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    saveStrategyMutation.mutate(bt);
                                  }}
                                  data-testid={`button-save-strategy-${bt.id.slice(0, 8)}`}
                                >
                                  <Save className="w-3.5 h-3.5" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                                  title="Delete backtest"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (confirm("Delete this backtest result?")) {
                                      deleteMutation.mutate(bt.id);
                                    }
                                  }}
                                  data-testid={`button-delete-${bt.id.slice(0, 8)}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Recent Trades */}
          <Card>
            <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Recent Trades</CardTitle>
                <CardDescription className="text-xs">Last 10 closed positions</CardDescription>
              </div>
              <Button variant="outline" size="sm" asChild data-testid="button-view-all-trades">
                <Link href="/trades">View All <ArrowRight className="w-3 h-3 ml-1" /></Link>
              </Button>
            </CardHeader>
            <CardContent>
              {loadingFull ? (
                <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
              ) : recentTrades.length === 0 ? (
                <div className="text-sm text-muted-foreground text-center py-4">No trades generated</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-xs text-muted-foreground">
                        <th className="text-left pb-2 font-medium">Date</th>
                        <th className="text-left pb-2 font-medium">Side</th>
                        <th className="text-left pb-2 font-medium">Regime</th>
                        <th className="text-left pb-2 font-medium">Reason</th>
                        <th className="text-right pb-2 font-medium">Entry</th>
                        <th className="text-right pb-2 font-medium">Exit</th>
                        <th className="text-right pb-2 font-medium">P&L</th>
                        <th className="text-right pb-2 font-medium">R</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentTrades.map((trade) => (
                        <tr key={trade.id} className="border-b last:border-0" data-testid={`row-trade-${trade.id.slice(0, 8)}`}>
                          <td className="py-2 text-muted-foreground text-xs">{trade.exitTime.substring(0, 10)}</td>
                          <td className="py-2">
                            <Badge variant="outline" className={`text-xs ${trade.side === "buy" ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : "border-red-500/40 text-red-600 dark:text-red-400"}`}>
                              {trade.side === "buy" ? "Buy" : "Sell"}
                            </Badge>
                          </td>
                          <td className="py-2">
                            <Badge variant="outline" className={`text-xs ${trade.regime === "trend" ? "border-amber-500/40 text-amber-600 dark:text-amber-400" : "border-blue-500/40 text-blue-600 dark:text-blue-400"}`}>
                              {trade.regime}
                            </Badge>
                          </td>
                          <td className="py-2 text-xs text-muted-foreground">{trade.entryReason.replace(/_/g, " ")}</td>
                          <td className="py-2 text-right font-mono text-xs">{trade.entryPrice.toFixed(2)}</td>
                          <td className="py-2 text-right font-mono text-xs">{trade.exitPrice.toFixed(2)}</td>
                          <td className={`py-2 text-right font-mono text-xs font-medium ${trade.pnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
                            {trade.pnl >= 0 ? "+" : ""}${trade.pnl.toFixed(2)}
                          </td>
                          <td className={`py-2 text-right font-mono text-xs ${trade.resultR >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
                            {trade.resultR >= 0 ? "+" : ""}{trade.resultR}R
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
      {showAnalysis && <MarketAnalysisPanel onClose={() => setShowAnalysis(false)} />}
    </div>
  );
}
