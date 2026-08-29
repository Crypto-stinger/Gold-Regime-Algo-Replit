import type React from "react";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bot,
  Brain,
  CircleDollarSign,
  Database,
  FlaskConical,
  Globe2,
  GraduationCap,
  LineChart,
  Radio,
  Shield,
  Target,
  Wifi,
  WifiOff,
} from "lucide-react";
import { ScoreboardCard } from "@/components/scoreboard-card";
import { WatchlistPanel } from "@/components/watchlist-panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";

type AgentsStatus = {
  runtime: {
    authMode: string;
    startupJobsEnabled: boolean;
    executionMode: string;
  };
  broker: {
    ctraderEnabled: boolean;
    ctraderAutoTrade: boolean;
    ctraderIsLive: boolean;
  };
  propFirm?: {
    name: string;
    accountSize: number;
    profitTarget: number;
    maxDailyLoss: number;
    maxLoss: number;
  };
  agents: Array<{
    id: string;
    name: string;
    status: string;
    mode: string;
    page: string;
  }>;
};

type MarketStatus = {
  keys: {
    twelveData: boolean;
    finnhub: boolean;
  };
  data: {
    xauusd: {
      m1?: number;
      m15?: number;
      h1: number;
      h4: number;
      daily: number;
      lastFetched?: string | null;
    };
  };
};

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

type TraderLog = {
  timestamp: string;
  type: string;
  message: string;
};

type BrokerPosition = {
  positionId?: number | string;
  id?: number | string;
  side?: string | number;
  tradeSide?: string | number;
  entryPrice?: number;
  price?: number;
  currentPrice?: number;
  volume?: number;
  unrealizedPnl?: number;
  stopLoss?: number | null;
  sl?: number | null;
  takeProfit?: number | null;
  tp?: number | null;
  openTimestamp?: number;
};

type LiveTraderState = {
  running: boolean;
  connected: boolean;
  symbol: string;
  regime: string;
  currentPrice: number;
  positions: BrokerPosition[];
  dailyPnl: number;
  totalPnl: number;
  balance: number;
  tradesToday?: number;
  tradestoday?: number;
  consecutiveLosses: number;
  logs: TraderLog[];
  lastUpdate: string;
};

type LiveStatus = {
  connected: boolean;
  connection: {
    balance?: number;
    positions?: BrokerPosition[];
    currentPositions?: BrokerPosition[];
    leverage?: number | null;
    lastSpot?: {
      bid?: number;
      ask?: number;
    };
  } | null;
  trader: LiveTraderState | null;
  tradeCounts?: TradeCounts;
  startingBalance?: number;
  accountPnl?: number;
};

type AccountInfo = {
  connected: boolean;
  accountId: string | null;
  traderLogin?: string | null;
  balance?: number | null;
  leverage?: number | null;
  leverageSource?: string;
  lastSpot?: {
    bid?: number;
    ask?: number;
    timestamp?: number;
  };
};

type LiveTrade = {
  id: number;
  opened_at?: string;
  openedAt?: string;
  closed_at?: string | null;
  side: string;
  entry_price?: string | number;
  entryPrice?: number;
  exit_price?: string | number | null;
  volume?: string | number;
  stop_loss?: string | number | null;
  stopLoss?: number | null;
  take_profit?: string | number | null;
  takeProfit?: number | null;
  pnl?: string | number | null;
  status: string;
  regime?: string | null;
  source?: string | null;
  notes?: string | null;
  symbol?: string | null;
};

type LiveTradesResponse = {
  trades: LiveTrade[];
  stats?: {
    total: number;
    wins: number;
    losses: number;
    open: number;
    totalPnl: number;
    winRate: number;
  };
};

type PositionView = {
  id: string;
  symbol: string;
  side: "buy" | "sell";
  entry: number;
  current: number;
  stopLoss: number | null;
  takeProfit: number | null;
  volume: number | null;
  pnl: number | null;
  openedAt?: string;
  source: "broker" | "journal";
};

const workflowCards = [
  {
    title: "Agents",
    description: "View each AI, risk, review, and watchdog process.",
    href: "/agents",
    icon: Bot,
    primary: true,
  },
  {
    title: "Demo Lab",
    description: "Run broker-backed experiments before a challenge attempt.",
    href: "/demo-experiments",
    icon: FlaskConical,
  },
  {
    title: "Live Trading",
    description: "Connection, safety rails, positions, and controls.",
    href: "/live-trading",
    icon: Radio,
  },
  {
    title: "Learned Edge",
    description: "Durable lessons distilled from actual trade evidence.",
    href: "/ai-knowledge",
    icon: GraduationCap,
  },
];

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function sideLabel(value: unknown): "buy" | "sell" {
  if (typeof value === "number") return value === 2 ? "sell" : "buy";
  const raw = String(value || "").toLowerCase();
  return raw.includes("sell") || raw === "2" ? "sell" : "buy";
}

function midpoint(spot?: { bid?: number; ask?: number }): number | null {
  const bid = asNumber(spot?.bid);
  const ask = asNumber(spot?.ask);
  if (bid !== null && ask !== null) return (bid + ask) / 2;
  return bid ?? ask;
}

function money(value?: number | null, options?: { compact?: boolean }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "-";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: options?.compact ? 0 : 2,
  }).format(value);
}

function price(value?: number | null) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "-";
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function pnlClass(value?: number | null) {
  if (!value) return "text-foreground";
  return value > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400";
}

function isGoldMarketOpen(now = new Date()) {
  const day = now.getUTCDay();
  const hour = now.getUTCHours();
  if (day === 6) return false;
  if (day === 0 && hour < 22) return false;
  if (day === 5 && hour >= 22) return false;
  return true;
}

const sessionRows = [
  { name: "Sydney", startUtc: 22, endUtc: 7 },
  { name: "Tokyo", startUtc: 1, endUtc: 10 },
  { name: "London", startUtc: 8, endUtc: 17 },
  { name: "New York", startUtc: 14, endUtc: 23 },
];

function isSessionOpen(startUtc: number, endUtc: number, now = new Date()) {
  const hour = now.getUTCHours() + now.getUTCMinutes() / 60;
  return startUtc < endUtc ? hour >= startUtc && hour < endUtc : hour >= startUtc || hour < endUtc;
}

function formatUtcHour(hour: number) {
  return `${String(hour).padStart(2, "0")}:00`;
}

function StateBadge({ label, active, armed }: { label: string; active: boolean; armed?: boolean }) {
  const className = armed
    ? "border-red-500/40 text-red-600 dark:text-red-400"
    : active
      ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
      : "border-muted-foreground/40 text-muted-foreground";

  return (
    <Badge variant="outline" className={className}>
      {label}
    </Badge>
  );
}

function PnlTile({
  label,
  value,
  count,
  icon: Icon,
}: {
  label: string;
  value?: number | null;
  count?: number;
  icon: React.ElementType;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{label}</CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        <div className={`text-2xl font-semibold ${pnlClass(value)}`}>{money(value)}</div>
        <p className="mt-1 text-xs text-muted-foreground">
          {count === undefined ? "Recorded broker evidence" : `${count.toLocaleString()} trade${count === 1 ? "" : "s"}`}
        </p>
      </CardContent>
    </Card>
  );
}

function MarketOverviewCard({
  currentPrice,
  live,
}: {
  currentPrice: number | null;
  live?: LiveStatus;
}) {
  const marketOpen = isGoldMarketOpen();
  const spread = asNumber(live?.connection?.lastSpot?.ask) !== null && asNumber(live?.connection?.lastSpot?.bid) !== null
    ? asNumber(live?.connection?.lastSpot?.ask)! - asNumber(live?.connection?.lastSpot?.bid)!
    : null;

  return (
    <Card className="overflow-hidden border-cyan-500/25 bg-cyan-500/[0.04]">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Globe2 className="h-5 w-5 text-cyan-500" />
              XAUUSD Market
            </CardTitle>
            <CardDescription>Live trading overview — XAUUSD Gold</CardDescription>
          </div>
          <Badge className={marketOpen ? "bg-emerald-500 text-white" : "bg-red-500 text-white"}>
            {marketOpen ? "OPEN" : "CLOSED"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-end justify-between gap-3 rounded-md border bg-background/70 p-4">
          <div>
            <div className="text-xs uppercase text-muted-foreground">XAU/USD</div>
            <div className="mt-1 text-3xl font-semibold tracking-normal">
              {currentPrice === null ? "--" : `$${price(currentPrice)}`}
            </div>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            <div>Spread</div>
            <div className="font-mono text-sm text-foreground">{spread === null ? "-" : `$${spread.toFixed(2)}`}</div>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {sessionRows.map((session) => {
            const open = isSessionOpen(session.startUtc, session.endUtc);
            return (
              <div key={session.name} className={`rounded-md border p-3 ${open ? "border-emerald-500/30 bg-emerald-500/10" : "bg-background/60"}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{session.name}</span>
                  <span className={`h-2.5 w-2.5 rounded-full ${open ? "bg-emerald-500" : "bg-muted-foreground/30"}`} />
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {formatUtcHour(session.startUtc)}-{formatUtcHour(session.endUtc)} UTC
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function AccountCard({ account, live }: { account?: AccountInfo; live?: LiveStatus }) {
  const connected = Boolean(account?.connected || live?.connected);
  const accountLabel = account?.traderLogin || account?.accountId || "not connected";
  const apiId = account?.accountId || "pending";
  const balance = account?.balance ?? live?.connection?.balance ?? live?.trader?.balance ?? null;
  const leverage = account?.leverage ?? live?.connection?.leverage ?? null;
  const runner = live?.trader?.running;

  return (
    <Card className="border-indigo-500/25 bg-indigo-500/[0.04]">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              {connected ? <Wifi className="h-5 w-5 text-emerald-500" /> : <WifiOff className="h-5 w-5 text-red-500" />}
              Account Info
            </CardTitle>
            <CardDescription>{connected ? "cTrader Open API connected" : "Broker connection is down"}</CardDescription>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/live-trading">Switch</Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-md border bg-background/70 p-3">
            <div className="text-xs text-muted-foreground">cTrader ID</div>
            <div className="font-mono text-lg font-semibold">{accountLabel}</div>
          </div>
          <div className="rounded-md border bg-background/70 p-3">
            <div className="text-xs text-muted-foreground">API ID</div>
            <div className="font-mono text-lg font-semibold">{apiId}</div>
          </div>
          <div className="rounded-md border bg-background/70 p-3">
            <div className="text-xs text-muted-foreground">Balance</div>
            <div className="text-lg font-semibold">{money(balance)}</div>
          </div>
          <div className="rounded-md border bg-background/70 p-3">
            <div className="text-xs text-muted-foreground">Leverage</div>
            <div className="text-lg font-semibold">1:{leverage ?? "-"}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-background/70 p-3 text-sm">
          <StateBadge label={connected ? "connected" : "disconnected"} active={connected} />
          <StateBadge label={runner ? "bot running" : "bot stopped"} active={Boolean(runner)} armed={Boolean(runner)} />
          <span className="text-xs text-muted-foreground">
            {account?.leverageSource ? `leverage source: ${account.leverageSource}` : "demo account"}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function normalisePosition(raw: BrokerPosition, currentFallback: number | null, index: number): PositionView | null {
  const entry = asNumber(raw.entryPrice ?? raw.price);
  if (entry === null) return null;
  const current = asNumber(raw.currentPrice) ?? currentFallback ?? entry;
  return {
    id: String(raw.positionId ?? raw.id ?? index + 1),
    symbol: "XAUUSD",
    side: sideLabel(raw.side ?? raw.tradeSide),
    entry,
    current,
    stopLoss: asNumber(raw.stopLoss ?? raw.sl),
    takeProfit: asNumber(raw.takeProfit ?? raw.tp),
    volume: asNumber(raw.volume),
    pnl: asNumber(raw.unrealizedPnl),
    openedAt: raw.openTimestamp ? new Date(raw.openTimestamp).toISOString() : undefined,
    source: "broker",
  };
}

function tradeToPosition(trade: LiveTrade, currentFallback: number | null): PositionView | null {
  const entry = asNumber(trade.entryPrice ?? trade.entry_price);
  if (entry === null) return null;
  return {
    id: String(trade.id),
    symbol: trade.symbol || "XAUUSD",
    side: sideLabel(trade.side),
    entry,
    current: currentFallback ?? entry,
    stopLoss: asNumber(trade.stopLoss ?? trade.stop_loss),
    takeProfit: asNumber(trade.takeProfit ?? trade.take_profit),
    volume: asNumber(trade.volume),
    pnl: asNumber(trade.pnl),
    openedAt: trade.openedAt ?? trade.opened_at,
    source: "journal",
  };
}

function PositionLadder({ positions, currentPrice }: { positions: PositionView[]; currentPrice: number | null }) {
  const plotted = positions.slice(0, 4);
  const values = plotted.flatMap((position) =>
    [position.entry, position.current, position.stopLoss, position.takeProfit].filter((value): value is number => value !== null),
  );
  if (currentPrice !== null) values.push(currentPrice);

  const min = Math.min(...(values.length ? values : [0]));
  const max = Math.max(...(values.length ? values : [1]));
  const pad = Math.max((max - min) * 0.18, 1);
  const low = min - pad;
  const high = max + pad;
  const scale = (value: number) => 92 - ((value - low) / (high - low || 1)) * 76;

  if (plotted.length === 0) {
    return (
      <div className="flex min-h-[260px] items-center justify-center rounded-md border border-dashed bg-muted/20 p-6 text-center text-sm text-muted-foreground">
        No open positions are recorded. When a demo trade opens, entry, live price, stop loss, and take profit will plot here.
      </div>
    );
  }

  return (
    <div className="rounded-md border bg-muted/10 p-3">
      <svg viewBox="0 0 760 300" className="h-[300px] w-full" role="img" aria-label="Open position entry, stop loss, take profit, and live price map">
        <line x1="84" y1="22" x2="84" y2="276" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
        {[high, (high + low) / 2, low].map((tick) => (
          <g key={tick}>
            <line x1="76" y1={scale(tick)} x2="720" y2={scale(tick)} stroke="currentColor" strokeOpacity="0.08" />
            <text x="16" y={scale(tick) + 4} className="fill-muted-foreground text-[12px]">
              {price(tick)}
            </text>
          </g>
        ))}
        {currentPrice !== null && (
          <g>
            <line x1="76" y1={scale(currentPrice)} x2="720" y2={scale(currentPrice)} stroke="#2563eb" strokeWidth="2" strokeDasharray="8 7" />
            <text x="615" y={scale(currentPrice) - 8} className="fill-blue-600 text-[13px] font-semibold">
              Now {price(currentPrice)}
            </text>
          </g>
        )}
        {plotted.map((position, index) => {
          const x = 160 + index * 142;
          const entryY = scale(position.entry);
          const stopY = position.stopLoss !== null ? scale(position.stopLoss) : null;
          const takeY = position.takeProfit !== null ? scale(position.takeProfit) : null;
          const currentY = scale(position.current);
          const colour = position.side === "buy" ? "#059669" : "#dc2626";
          return (
            <g key={position.id}>
              {stopY !== null && (
                <>
                  <line x1={x} y1={entryY} x2={x} y2={stopY} stroke="#dc2626" strokeWidth="3" strokeOpacity="0.45" />
                  <circle cx={x} cy={stopY} r="7" fill="#dc2626" />
                  <text x={x + 12} y={stopY + 4} className="fill-red-600 text-[12px] font-medium">
                    S/L {price(position.stopLoss)}
                  </text>
                </>
              )}
              {takeY !== null && (
                <>
                  <line x1={x} y1={entryY} x2={x} y2={takeY} stroke="#059669" strokeWidth="3" strokeOpacity="0.45" />
                  <circle cx={x} cy={takeY} r="7" fill="#059669" />
                  <text x={x + 12} y={takeY + 4} className="fill-emerald-600 text-[12px] font-medium">
                    T/P {price(position.takeProfit)}
                  </text>
                </>
              )}
              <circle cx={x} cy={entryY} r="11" fill={colour} />
              <text x={x - 34} y={entryY - 16} className="fill-foreground text-[13px] font-semibold">
                {position.side.toUpperCase()} {price(position.entry)}
              </text>
              <circle cx={x} cy={currentY} r="5" fill="#2563eb" />
              <text x={x - 28} y="286" className="fill-muted-foreground text-[12px]">
                #{position.id}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function PositionsList({ positions }: { positions: PositionView[] }) {
  if (!positions.length) {
    return <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No open positions are currently recorded.</div>;
  }

  return (
    <div className="space-y-2">
      {positions.map((position) => (
        <div key={`${position.source}-${position.id}`} className="rounded-md border p-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Badge variant={position.side === "buy" ? "default" : "destructive"}>{position.side.toUpperCase()}</Badge>
                <span className="font-medium">{position.symbol}</span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Entry {price(position.entry)} | Now {price(position.current)} | {position.source}
              </div>
            </div>
            <div className={`text-right font-semibold ${pnlClass(position.pnl)}`}>{money(position.pnl)}</div>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
            <div className="rounded border bg-muted/20 p-2">
              <div className="text-muted-foreground">S/L</div>
              <div className="font-medium">{price(position.stopLoss)}</div>
            </div>
            <div className="rounded border bg-muted/20 p-2">
              <div className="text-muted-foreground">T/P</div>
              <div className="font-medium">{price(position.takeProfit)}</div>
            </div>
            <div className="rounded border bg-muted/20 p-2">
              <div className="text-muted-foreground">Volume</div>
              <div className="font-medium">{position.volume?.toLocaleString() ?? "-"}</div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function LearningLog({ logs, trades }: { logs: TraderLog[]; trades: LiveTrade[] }) {
  const items = [
    ...logs.slice(0, 8).map((log, index) => ({
      id: `log-${index}`,
      time: log.timestamp,
      label: log.type,
      text: log.message,
      tone: log.type === "error" || log.type === "warning" ? "warn" : "neutral",
    })),
    ...trades.slice(0, 8).map((trade) => {
      const tradePnl = asNumber(trade.pnl);
      const side = String(trade.side || "").toUpperCase();
      const opened = trade.openedAt ?? trade.opened_at ?? "";
      const text = `${side} ${trade.symbol || "XAUUSD"} @ ${price(asNumber(trade.entryPrice ?? trade.entry_price))} | ${trade.status}${tradePnl !== null ? ` | P&L ${money(tradePnl)}` : ""}`;
      return {
        id: `trade-${trade.id}`,
        time: opened,
        label: trade.source || "trade",
        text,
        tone: tradePnl === null ? "neutral" : tradePnl >= 0 ? "good" : "bad",
      };
    }),
  ]
    .filter((item) => item.text)
    .sort((a, b) => new Date(b.time || 0).getTime() - new Date(a.time || 0).getTime())
    .slice(0, 10);

  if (!items.length) {
    return (
      <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
        The learning log is waiting for demo trades, skips, closes, and review notes.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {items.map((item) => (
        <div key={item.id} className="rounded-md border p-3">
          <div className="flex items-center justify-between gap-3">
            <Badge variant="outline" className="capitalize">
              {item.label}
            </Badge>
            <span className="text-xs text-muted-foreground">{item.time ? new Date(item.time).toLocaleString() : ""}</span>
          </div>
          <p
            className={`mt-2 text-sm ${
              item.tone === "good"
                ? "text-emerald-700 dark:text-emerald-300"
                : item.tone === "bad" || item.tone === "warn"
                  ? "text-red-700 dark:text-red-300"
                  : "text-foreground"
            }`}
          >
            {item.text}
          </p>
        </div>
      ))}
    </div>
  );
}

export default function DashboardPage() {
  const { data: agents, isLoading: loadingAgents } = useQuery<AgentsStatus>({
    queryKey: ["/api/agents/status"],
    refetchInterval: 30_000,
  });
  const { data: market } = useQuery<MarketStatus>({
    queryKey: ["/api/market/status"],
    refetchInterval: 30_000,
  });
  const { data: live } = useQuery<LiveStatus>({
    queryKey: ["/api/live-trading/status"],
    refetchInterval: 10_000,
  });
  const { data: account } = useQuery<AccountInfo>({
    queryKey: ["/api/live-trading/account-info"],
    refetchInterval: 10_000,
  });
  const { data: liveTrades } = useQuery<LiveTradesResponse>({
    queryKey: ["/api/live-trades"],
    refetchInterval: 20_000,
  });

  const counts = live?.tradeCounts;
  const openJournalTrades = useMemo(() => (liveTrades?.trades || []).filter((trade) => trade.status === "open"), [liveTrades?.trades]);
  const currentPrice = live?.trader?.currentPrice || midpoint(live?.connection?.lastSpot) || null;
  const brokerPositions = live?.trader?.positions?.length
    ? live.trader.positions
    : live?.connection?.positions || live?.connection?.currentPositions || [];
  const positions = useMemo(() => {
    const fromBroker = brokerPositions
      .map((position, index) => normalisePosition(position, currentPrice, index))
      .filter((position): position is PositionView => Boolean(position));
    if (fromBroker.length) return fromBroker;
    return openJournalTrades
      .map((trade) => tradeToPosition(trade, currentPrice))
      .filter((position): position is PositionView => Boolean(position));
  }, [brokerPositions, currentPrice, openJournalTrades]);

  const brokerArmed = Boolean(
    agents?.broker.ctraderAutoTrade || agents?.broker.ctraderEnabled || agents?.broker.ctraderIsLive,
  );
  const brokerConnected = Boolean(live?.connected || account?.connected);
  const botRunning = Boolean(live?.trader?.running);
  const dataCounts = market?.data.xauusd;
  const hasPriceData = Boolean((dataCounts?.h1 || 0) + (dataCounts?.h4 || 0) + (dataCounts?.daily || 0));
  const accountSize = agents?.propFirm?.accountSize || live?.startingBalance || 100000;
  const profitTarget = agents?.propFirm?.profitTarget || 10000;
  const dailyLimit = agents?.propFirm?.maxDailyLoss || 5000;
  const maxLoss = agents?.propFirm?.maxLoss || 10000;
  const todayPnl = counts?.pnlToday ?? live?.trader?.dailyPnl ?? 0;
  const monthPnl = counts?.pnlThisMonth ?? 0;
  const yearPnl = counts?.pnlThisYear ?? counts?.pnlAllTime ?? live?.trader?.totalPnl ?? 0;
  const progressToTarget = Math.max(0, Math.min(100, (yearPnl / profitTarget) * 100));
  const dailyLossUsed = Math.max(0, Math.min(100, ((todayPnl < 0 ? Math.abs(todayPnl) : 0) / dailyLimit) * 100));
  const maxLossUsed = Math.max(0, Math.min(100, ((yearPnl < 0 ? Math.abs(yearPnl) : 0) / maxLoss) * 100));
  const traderLogs = live?.trader?.logs || [];

  return (
    <div className="container mx-auto max-w-7xl space-y-6 p-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <BarChart3 className="h-4 w-4" />
            Prop-firm research cockpit
          </div>
          <h1 className="mt-2 text-2xl font-bold" data-testid="heading-dashboard">Gold Regime Lab</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Demo evidence, agent supervision, and FTMO/Hola risk control before scale.
          </p>
        </div>
        <div className="space-y-3 md:text-right">
          <div className="flex flex-wrap gap-2 md:justify-end">
            <StateBadge label={botRunning ? "bot running" : agents?.runtime.executionMode || "observe"} active={botRunning || Boolean(agents?.runtime.executionMode)} armed={botRunning} />
            <StateBadge label={brokerConnected ? "cTrader connected" : brokerArmed ? "broker armed" : "broker off"} active={brokerConnected || !brokerArmed} armed={brokerArmed && !brokerConnected} />
            <StateBadge label={agents?.runtime.startupJobsEnabled ? "jobs on" : "quiet local"} active={!agents?.runtime.startupJobsEnabled} />
          </div>
          <div className="flex flex-wrap gap-2 md:justify-end">
            <Button asChild size="sm">
              <Link href="/advisor">Analyze Market</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/live-trading">Live Trading</Link>
            </Button>
          </div>
        </div>
      </div>

      <Alert className="border-amber-500/40 bg-amber-500/5">
        <AlertTriangle className="h-4 w-4 text-amber-500" />
        <AlertTitle>Current operating stance</AlertTitle>
        <AlertDescription>
          The Desktop launcher keeps automatic startup disabled, but this demo session can be connected and started manually from Live Trading. Legacy backtests remain audit material; broker-backed demo evidence is the decision path.
        </AlertDescription>
      </Alert>

      <div className="grid gap-4 xl:grid-cols-[1.05fr_0.95fr]">
        <div className="space-y-4">
          <MarketOverviewCard currentPrice={currentPrice} live={live} />
          <WatchlistPanel />
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
          <AccountCard account={account} live={live} />
          <ScoreboardCard />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <PnlTile label="Today" value={todayPnl} count={counts?.today} icon={CircleDollarSign} />
        <PnlTile label="This Month" value={monthPnl} count={counts?.thisMonth} icon={BarChart3} />
        <PnlTile label="This Year" value={yearPnl} count={counts?.thisYear} icon={LineChart} />
        <PnlTile label="Open Positions" value={positions.reduce((sum, position) => sum + (position.pnl || 0), 0)} count={positions.length} icon={Activity} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.35fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <LineChart className="h-5 w-5 text-primary" />
              Open Position Map
            </CardTitle>
            <CardDescription>
              Entry, current price, stop loss, and take profit for active demo evidence.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PositionLadder positions={positions} currentPrice={currentPrice} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Activity className="h-5 w-5 text-primary" />
              Open Positions
            </CardTitle>
            <CardDescription>{live?.connected ? "Broker connection active" : "Broker connection offline or disabled"}</CardDescription>
          </CardHeader>
          <CardContent>
            <PositionsList positions={positions} />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Shield className="h-5 w-5 text-primary" />
              Prop-Firm Guardrails
            </CardTitle>
            <CardDescription>{agents?.propFirm?.name || "FTMO-style 100K profile"}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loadingAgents ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-16" />)}
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-md border p-3">
                  <div className="text-xs text-muted-foreground">Account</div>
                  <div className="text-lg font-semibold">{money(accountSize, { compact: true })}</div>
                </div>
                <div className="rounded-md border p-3">
                  <div className="text-xs text-muted-foreground">Target</div>
                  <div className="text-lg font-semibold">{money(profitTarget, { compact: true })}</div>
                </div>
                <div className="rounded-md border p-3">
                  <div className="text-xs text-muted-foreground">Daily Limit</div>
                  <div className="text-lg font-semibold">{money(dailyLimit, { compact: true })}</div>
                </div>
                <div className="rounded-md border p-3">
                  <div className="text-xs text-muted-foreground">Max Loss</div>
                  <div className="text-lg font-semibold">{money(maxLoss, { compact: true })}</div>
                </div>
              </div>
            )}
            <div className="space-y-3">
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span>Progress to target</span>
                  <span>{progressToTarget.toFixed(1)}%</span>
                </div>
                <Progress value={progressToTarget} />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span>Daily loss used</span>
                  <span>{dailyLossUsed.toFixed(1)}%</span>
                </div>
                <Progress value={dailyLossUsed} />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span>Max loss used</span>
                  <span>{maxLossUsed.toFixed(1)}%</span>
                </div>
                <Progress value={maxLossUsed} />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Database className="h-5 w-5 text-primary" />
              Data Health
            </CardTitle>
            <CardDescription>Market-data readiness for XAUUSD research.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <StateBadge label="Twelve Data" active={Boolean(market?.keys.twelveData)} />
              <StateBadge label="Finnhub" active={Boolean(market?.keys.finnhub)} />
              <StateBadge label={hasPriceData ? "price data loaded" : "price data empty"} active={hasPriceData} />
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
              <div className="rounded-md border p-2">
                <div className="text-xs text-muted-foreground">M1</div>
                <div className="font-semibold">{(dataCounts?.m1 || 0).toLocaleString()}</div>
              </div>
              <div className="rounded-md border p-2">
                <div className="text-xs text-muted-foreground">M15</div>
                <div className="font-semibold">{(dataCounts?.m15 || 0).toLocaleString()}</div>
              </div>
              <div className="rounded-md border p-2">
                <div className="text-xs text-muted-foreground">H1</div>
                <div className="font-semibold">{(dataCounts?.h1 || 0).toLocaleString()}</div>
              </div>
              <div className="rounded-md border p-2">
                <div className="text-xs text-muted-foreground">H4</div>
                <div className="font-semibold">{(dataCounts?.h4 || 0).toLocaleString()}</div>
              </div>
              <div className="rounded-md border p-2">
                <div className="text-xs text-muted-foreground">Daily</div>
                <div className="font-semibold">{(dataCounts?.daily || 0).toLocaleString()}</div>
              </div>
            </div>
            <div className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
              The dashboard is weighted toward demo fills, recorded P&L, and live position risk. Backtests stay available for audit, not for green-lighting trades.
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[0.8fr_1.2fr]">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
          {workflowCards.map((item) => (
            <Card key={item.href} className={item.primary ? "border-primary/40 bg-primary/5" : ""}>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <item.icon className="h-5 w-5 text-primary" />
                  {item.primary && <Badge>Start here</Badge>}
                </div>
                <CardTitle className="text-base">{item.title}</CardTitle>
                <CardDescription>{item.description}</CardDescription>
              </CardHeader>
              <CardContent>
                <Button asChild variant={item.primary ? "default" : "outline"} size="sm" className="w-full">
                  <Link href={item.href}>
                    Open
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Brain className="h-5 w-5 text-primary" />
              Learning Log
            </CardTitle>
            <CardDescription>Recent trader messages and persisted trade evidence.</CardDescription>
          </CardHeader>
          <CardContent>
            <LearningLog logs={traderLogs} trades={liveTrades?.trades || []} />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Brain className="h-4 w-4 text-primary" />
              Advisor
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Ask for market reads, trade-plan drafts, and review notes. Parameter changes stay proposal-led.
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Target className="h-4 w-4 text-primary" />
              Evidence
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Prioritise broker-backed demo trades, actual fills, spread, slippage, and daily drawdown behaviour.
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="h-4 w-4 text-primary" />
              Cleanup
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Legacy backtests are hidden from the main workflow while Demo Lab becomes the validation path.
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
