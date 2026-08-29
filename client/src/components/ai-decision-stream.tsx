import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader2, Brain, RefreshCw, CheckCircle2, Ban, Clock, XCircle, TrendingUp, TrendingDown } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

type Decision = {
  id: number;
  timestamp: string;
  decision: string;
  side: string | null;
  price: number | string | null;
  regime: string | null;
  block_reason: string | null;
  notes: string | null;
  outcome: string | null;
  pnl: number | string | null;
};

const REASON_LABELS: Record<string, string> = {
  rollover_period: "Daily rollover period — broker spreads widen, sitting out",
  regime_no_trade: "Regime is No-Trade — market too risky to enter",
  outside_session: "Outside London/New York trading session",
  outside_entry_window: "Outside the allowed entry window after session open",
  avoid_hour: "Inside an avoided hour (historically poor results)",
  outside_peak_hours: "Outside peak liquidity hours",
  max_daily_trades: "Daily trade limit reached",
  consecutive_losses: "Too many losses in a row — pausing to protect capital",
  max_drawdown: "Max drawdown limit hit — trading halted",
  daily_loss_limit: "Daily loss limit reached",
  position_open: "A position is already open",
  pending_order_in_flight: "An order is already being placed",
  order_cooldown: "Cooldown active after a recent order",
  spread_too_wide: "Spread too wide — cost of entry too high right now",
  news_blackout: "High-impact news blackout — avoiding the spike",
  no_signal: "No valid entry signal (RSI / setup conditions not met)",
};

function reasonText(r: string | null): string {
  if (!r) return "";
  return REASON_LABELS[r] ?? r.replace(/_/g, " ");
}

type DerivedStatus = {
  kind: "filled" | "win" | "loss" | "rejected" | "no_fill" | "pending" | "skip";
  label: string;
  detail: string;
  color: string;
  Icon: typeof CheckCircle2;
};

function deriveStatus(d: Decision): DerivedStatus {
  const isEntry = d.decision?.toLowerCase() === "entry";
  const outcome = (d.outcome ?? "").toLowerCase();

  if (!isEntry) {
    return {
      kind: "skip",
      label: "SKIPPED",
      detail: reasonText(d.block_reason),
      color: "text-foreground/80",
      Icon: Ban,
    };
  }

  switch (outcome) {
    case "win":
      return { kind: "win", label: "TRADE WON", detail: "Entry filled and closed in profit.", color: "text-emerald-400", Icon: TrendingUp };
    case "loss":
      return { kind: "loss", label: "TRADE LOST", detail: "Entry filled and closed at a loss.", color: "text-red-400", Icon: TrendingDown };
    case "filled":
      return { kind: "filled", label: "ENTERED TRADE", detail: "Order filled — position opened.", color: "text-emerald-400", Icon: CheckCircle2 };
    case "rejected":
      return { kind: "rejected", label: "ORDER REJECTED", detail: "Broker rejected the order — no trade was placed.", color: "text-red-400", Icon: XCircle };
    case "no_fill":
      return { kind: "no_fill", label: "NO FILL", detail: "Order did not fill — no position was opened.", color: "text-amber-400", Icon: XCircle };
    default:
      return { kind: "pending", label: "ENTRY SIGNAL", detail: "Conditions met — awaiting fill confirmation. Not yet a confirmed trade.", color: "text-amber-400", Icon: Clock };
  }
}

function fmtPrice(p: number | string | null): string {
  if (p == null) return "";
  const n = typeof p === "string" ? parseFloat(p) : p;
  return isFinite(n) ? `$${n.toFixed(2)}` : "";
}

export function AiDecisionStream() {
  const { data, isLoading, isError, isFetching, refetch } = useQuery<Decision[]>({
    queryKey: ["/api/ai-monitor/decisions"],
    refetchInterval: 15000,
  });

  const decisions = (data ?? []).slice(0, 30);

  return (
    <Card data-testid="card-ai-decision-stream">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm flex items-center gap-2">
            <Brain className="w-4 h-4 text-primary" />
            AI Decision Stream
            <Badge variant="outline" className="text-[10px] ml-1 text-emerald-400 border-emerald-500/40 animate-pulse">
              LIVE
            </Badge>
          </CardTitle>
          <Button variant="ghost" size="sm" onClick={() => refetch()} className="h-6 w-6 p-0" data-testid="button-refresh-decisions">
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Why the bot enters or skips each check — updates automatically.</p>
      </CardHeader>
      <CardContent className="p-0">
        {isLoading && (
          <div className="h-40 flex items-center justify-center" data-testid="decisions-loading">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        )}

        {!isLoading && isError && (
          <div className="h-40 flex flex-col items-center justify-center text-center px-6 gap-2" data-testid="decisions-error">
            <Brain className="w-8 h-8 text-red-400/50" />
            <p className="text-sm font-medium text-red-400">Couldn't load decisions</p>
            <p className="text-xs text-muted-foreground">Will retry automatically, or tap refresh.</p>
          </div>
        )}

        {!isLoading && !isError && decisions.length === 0 && (
          <div className="h-40 flex flex-col items-center justify-center text-center px-6 gap-2" data-testid="decisions-empty">
            <Brain className="w-8 h-8 text-muted-foreground/40" />
            <p className="text-sm font-medium">No decisions logged yet</p>
            <p className="text-xs text-muted-foreground max-w-xs">
              Once the bot is connected and running, every entry and skip it makes will stream here with the reason.
            </p>
          </div>
        )}

        {!isLoading && decisions.length > 0 && (
          <div className="max-h-80 overflow-y-auto divide-y divide-border/40">
            {decisions.map((d) => {
              const status = deriveStatus(d);
              const StatusIcon = status.Icon;
              const ts = d.timestamp ? new Date(d.timestamp) : null;
              const isToday = ts ? ts.toDateString() === new Date().toDateString() : false;
              const time = ts
                ? isToday
                  ? ts.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
                  : ts.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                : "";
              const pnlNum = d.pnl != null ? (typeof d.pnl === "string" ? parseFloat(d.pnl) : d.pnl) : null;
              return (
                <div key={d.id} className="px-4 py-2 flex items-start gap-2.5 text-xs" data-testid={`decision-row-${d.id}`}>
                  <StatusIcon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${status.kind === "skip" ? "text-muted-foreground" : status.color}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`font-semibold ${status.color}`} data-testid={`decision-status-${d.id}`}>
                        {status.label}
                      </span>
                      {d.side && status.kind !== "skip" && (
                        <Badge variant="outline" className="text-[10px] px-1 py-0 h-4 border-border/60">{String(d.side).toUpperCase()}</Badge>
                      )}
                      {pnlNum != null && (status.kind === "win" || status.kind === "loss") && (
                        <span className={`text-[10px] font-mono ${pnlNum >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                          {pnlNum >= 0 ? "+" : ""}${pnlNum.toFixed(2)}
                        </span>
                      )}
                      {d.regime && (
                        <span className="text-[10px] text-muted-foreground">{d.regime}</span>
                      )}
                      {d.price != null && (
                        <span className="text-[10px] font-mono text-amber-400/80">{fmtPrice(d.price)}</span>
                      )}
                      <span className="text-[10px] text-muted-foreground ml-auto">{time}</span>
                    </div>
                    {status.detail && (
                      <div className="text-muted-foreground mt-0.5" data-testid={`decision-reason-${d.id}`}>
                        {status.detail}{status.kind !== "skip" && d.notes ? ` ${d.notes}` : ""}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
