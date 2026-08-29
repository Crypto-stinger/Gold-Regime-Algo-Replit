import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  CalendarClock,
  ChevronDown,
  RefreshCw,
  CheckCircle2,
  XCircle,
  TrendingUp,
  TrendingDown,
  Lightbulb,
  Ban,
  SlidersHorizontal,
  ArrowRight,
  BookOpen,
  AlertTriangle,
} from "lucide-react";

type Adjustment = {
  key: string;
  from: number;
  to: number;
  rationale: string;
  expectedEffect: string;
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
    decisions?: number;
    entries?: number;
    blockReasons?: Record<string, number>;
    closedTrades?: number;
    wins?: number;
    losses?: number;
    dayPnl?: number;
    brokerDeals?: Array<{
      dealId: number;
      tradeSide: number;
      executionPrice: number;
      volume: number;
      commission: number;
      dealStatus: number;
      executionTimestamp: number;
      closeProfit: number | null;
      closeSwap: number | null;
    }>;
  };
  proposedAdjustment: Adjustment | null;
  proposalId: string | null;
  report: any;
  status: string;
  proposalStatus: string | null;
};

function formatDate(d: string): string {
  return new Date(d + "T00:00:00.000Z").toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function ReviewCard({ r }: { r: DailyReview }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const stats = r.dayStats || {};
  const pnl = Number(stats.dayPnl ?? 0);
  const adj = r.proposedAdjustment;
  const proposalStatus = r.proposalStatus;

  const decide = useMutation({
    mutationFn: async (action: "approve" | "reject") => {
      const res = await apiRequest("POST", `/api/locked-params/proposals/${r.proposalId}/${action}`);
      return res.json();
    },
    onSuccess: (_data, action) => {
      queryClient.invalidateQueries({ queryKey: ["/api/daily-reviews"] });
      queryClient.invalidateQueries({ queryKey: ["/api/locked-params/changelog"] });
      queryClient.invalidateQueries({ queryKey: ["/api/locked-params/proposals"] });
      toast({
        title: action === "approve" ? "Adjustment applied" : "Adjustment rejected",
        description: action === "approve"
          ? "The change is now live and logged in the parameter changelog."
          : "No change was made to your live strategy.",
      });
    },
    onError: (err: any) => {
      toast({ title: "Action failed", description: err.message, variant: "destructive" });
    },
  });

  const blockReasons = stats.blockReasons || {};
  const topBlocks = Object.entries(blockReasons).sort((a, b) => b[1] - a[1]).slice(0, 5);

  return (
    <Card data-testid={`card-review-${r.id}`} className="overflow-hidden">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <CardHeader className="cursor-pointer hover-elevate py-3" data-testid={`trigger-review-${r.id}`}>
            <div className="flex items-center gap-3 flex-wrap">
              <CalendarClock className="w-4 h-4 text-primary shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-sm" data-testid={`text-review-date-${r.id}`}>
                    {formatDate(r.reviewDate)}
                  </span>
                </div>
                <div className="flex items-center gap-3 mt-1 flex-wrap text-xs text-muted-foreground">
                  <span data-testid={`text-review-trades-${r.id}`}>
                    {stats.closedTrades ?? 0} trade{(stats.closedTrades ?? 0) === 1 ? "" : "s"}
                  </span>
                  <span className="flex items-center gap-1">
                    {pnl >= 0 ? <TrendingUp className="w-3 h-3 text-green-500" /> : <TrendingDown className="w-3 h-3 text-red-500" />}
                    <span className={pnl >= 0 ? "text-green-500" : "text-red-500"}>
                      {pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}
                    </span>
                  </span>
                  {(stats.wins ?? 0) + (stats.losses ?? 0) > 0 && (
                    <span>{stats.wins ?? 0}W / {stats.losses ?? 0}L</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {adj ? (
                  proposalStatus === "approved" ? (
                    <Badge variant="outline" className="gap-1 text-green-500" data-testid={`badge-status-${r.id}`}>
                      <CheckCircle2 className="w-3 h-3" /> Applied
                    </Badge>
                  ) : proposalStatus === "rejected" ? (
                    <Badge variant="outline" className="gap-1 text-muted-foreground" data-testid={`badge-status-${r.id}`}>
                      <XCircle className="w-3 h-3" /> Rejected
                    </Badge>
                  ) : (
                    <Badge variant="default" className="gap-1" data-testid={`badge-status-${r.id}`}>
                      <SlidersHorizontal className="w-3 h-3" /> Proposal pending
                    </Badge>
                  )
                ) : (
                  <Badge variant="secondary" className="gap-1 text-[10px]" data-testid={`badge-status-${r.id}`}>
                    <Ban className="w-3 h-3" /> No change
                  </Badge>
                )}
                <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
              </div>
            </div>
          </CardHeader>
        </CollapsibleTrigger>

        <CollapsibleContent>
          <CardContent className="space-y-4 pt-0 text-sm">
            {r.summary && (
              <div>
                <div className="text-xs font-semibold mb-1">Verdict</div>
                <p className="text-xs text-muted-foreground leading-relaxed" data-testid={`text-summary-${r.id}`}>{r.summary}</p>
              </div>
            )}

            {r.noTradeReason && (
              <div className="p-3 rounded-md border border-border bg-card">
                <div className="text-xs font-semibold mb-1 flex items-center gap-1">
                  <Ban className="w-3.5 h-3.5 text-muted-foreground" /> Why it traded / didn't trade
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{r.noTradeReason}</p>
                {topBlocks.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {topBlocks.map(([reason, count]) => (
                      <Badge key={reason} variant="secondary" className="text-[10px]">{reason}: {count}</Badge>
                    ))}
                  </div>
                )}
              </div>
            )}

            {r.lossAnalysis.length > 0 && (
              <div>
                <div className="text-xs font-semibold mb-1 flex items-center gap-1">
                  <TrendingDown className="w-3.5 h-3.5 text-red-500" /> Loss analysis
                </div>
                <div className="space-y-2">
                  {r.lossAnalysis.map((l, i) => (
                    <div key={i} className="p-2 rounded-md bg-muted/40 text-xs">
                      {l.trade && <div className="font-medium">{l.trade}</div>}
                      {l.reason && <p className="text-muted-foreground">{l.reason}</p>}
                      {l.lesson && <p className="text-muted-foreground italic mt-0.5">Lesson: {l.lesson}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {r.profitAnalysis.length > 0 && (
              <div>
                <div className="text-xs font-semibold mb-1 flex items-center gap-1">
                  <TrendingUp className="w-3.5 h-3.5 text-green-500" /> Profit analysis
                </div>
                <div className="space-y-2">
                  {r.profitAnalysis.map((p, i) => (
                    <div key={i} className="p-2 rounded-md bg-muted/40 text-xs">
                      {p.trade && <div className="font-medium">{p.trade}</div>}
                      {p.reason && <p className="text-muted-foreground">{p.reason}</p>}
                      {p.reinforce && <p className="text-muted-foreground italic mt-0.5">Keep doing: {p.reinforce}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Broker Journal — exact fills from cTrader for human verification */}
            {stats.brokerDeals && stats.brokerDeals.length > 0 && (
              <div className="p-3 rounded-md border border-border bg-card">
                <div className="text-xs font-semibold mb-2 flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5 text-primary" /> Broker journal (exact fills)
                </div>
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {stats.brokerDeals.map((deal, i) => (
                    <div key={i} className="flex items-center justify-between text-[10px] text-muted-foreground py-0.5 border-b border-border/40 last:border-0">
                      <span className="font-mono">#{deal.dealId}</span>
                      <span className={deal.tradeSide === 1 ? "text-green-500" : "text-red-500"}>
                        {deal.tradeSide === 1 ? "BUY" : deal.tradeSide === 2 ? "SELL" : "?"}
                      </span>
                      <span>${deal.executionPrice?.toFixed(2) ?? "?"}</span>
                      <span>{(deal.volume / 10000).toFixed(2)} lots</span>
                      <span>com ${deal.commission?.toFixed(2) ?? "?"}</span>
                      {deal.closeProfit != null && (
                        <span className={deal.closeProfit >= 0 ? "text-green-500" : "text-red-500"}>
                          P&L ${deal.closeProfit.toFixed(2)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {stats.brokerDeals && stats.brokerDeals.length === 0 && stats.closedTrades && stats.closedTrades > 0 && (
              <div className="p-3 rounded-md border border-yellow-500/20 bg-yellow-500/5 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-yellow-500 shrink-0 mt-0.5" />
                <p className="text-[10px] text-muted-foreground">
                  Broker journal is missing for a day with recorded trades. The review relied on the bot’s internal DB only — discrepancies (slippage, missing commissions, orphan fills) were not detectable. Ensure cTrader was connected at review time.
                </p>
              </div>
            )}

            {adj && (
              <div className="p-3 rounded-md border border-primary/40 bg-primary/5">
                <div className="text-xs font-semibold mb-2 flex items-center gap-1">
                  <Lightbulb className="w-3.5 h-3.5 text-primary" /> Proposed adjustment
                </div>
                <div className="flex items-center gap-2 text-sm font-mono mb-2">
                  <span data-testid={`text-adj-key-${r.id}`}>{adj.key}</span>
                  <span className="text-muted-foreground">{String(adj.from)}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-primary" />
                  <span className="text-primary font-semibold" data-testid={`text-adj-to-${r.id}`}>{String(adj.to)}</span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed mb-1"><strong>Why:</strong> {adj.rationale}</p>
                {adj.expectedEffect && (
                  <p className="text-xs text-muted-foreground leading-relaxed mb-2"><strong>Expected effect:</strong> {adj.expectedEffect}</p>
                )}
                {proposalStatus === "pending" ? (
                  <div className="flex items-center gap-2 mt-2">
                    <Button
                      size="sm"
                      onClick={() => decide.mutate("approve")}
                      disabled={decide.isPending}
                      data-testid={`button-approve-${r.id}`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Approve &amp; apply
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => decide.mutate("reject")}
                      disabled={decide.isPending}
                      data-testid={`button-reject-${r.id}`}
                    >
                      <XCircle className="w-3.5 h-3.5 mr-1" /> Reject
                    </Button>
                  </div>
                ) : (
                  <Badge variant="outline" className={proposalStatus === "approved" ? "text-green-500" : "text-muted-foreground"}>
                    {proposalStatus === "approved" ? "Applied to live strategy" : "Rejected — no change made"}
                  </Badge>
                )}
              </div>
            )}
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

export default function DailyReviewPage() {
  const { toast } = useToast();

  const { data: reviews = [], isLoading } = useQuery<DailyReview[]>({
    queryKey: ["/api/daily-reviews"],
  });

  const generate = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/daily-reviews/generate");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/daily-reviews"] });
      toast({ title: "Daily review generated", description: "The AI has reviewed today's activity." });
    },
    onError: (err: any) => {
      toast({ title: "Could not generate review", description: err.message, variant: "destructive" });
    },
  });

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-5xl mx-auto">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <CalendarClock className="w-6 h-6 text-primary" /> Daily Review
          </h1>
          <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
            Every trading day the AI reviews why it did or didn't trade, why each loss happened and why
            each profit happened — then proposes at most one small, reversible tweak. Nothing changes
            until you approve it.
          </p>
        </div>
        <Button
          onClick={() => generate.mutate()}
          disabled={generate.isPending}
          data-testid="button-generate-review"
        >
          <RefreshCw className={`w-4 h-4 mr-2 ${generate.isPending ? "animate-spin" : ""}`} />
          {generate.isPending ? "Reviewing…" : "Review Today Now"}
        </Button>
      </div>

      {isLoading ? (
        <div className="text-center text-sm text-muted-foreground py-12" data-testid="text-loading">Loading reviews…</div>
      ) : reviews.length === 0 ? (
        <div className="text-center text-sm text-muted-foreground py-12" data-testid="text-empty">
          No daily reviews yet. One is generated automatically after each trading day closes (21:30 UTC
          on weekdays), or use "Review Today Now".
        </div>
      ) : (
        <div className="space-y-3" data-testid="list-reviews">
          {reviews.map((r) => <ReviewCard key={r.id} r={r} />)}
        </div>
      )}
    </div>
  );
}
