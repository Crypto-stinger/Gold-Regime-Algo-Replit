import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Bot, AlertTriangle, Play, ShieldOff, Activity, TrendingUp, TrendingDown, ChevronRight } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useState } from "react";

interface ScoutSettings {
  mode: "strict" | "shadow" | "adaptive";
  killSwitch: boolean;
  minConfidence: number;
  intervalMinutes: number;
}

interface ScoutStatus {
  running: boolean;
  lastCycleAt: string | null;
  lastCycleLog: string[];
  cycleInProgress: boolean;
}

interface OverridesData {
  overrides: any[];
  stats: {
    totalProposals: number; executed: number; shadow: number; rejected: number;
    closedTrades: number; wins: number; losses: number; winRate: number;
    totalPnl: number; avgConfidence: number;
  };
}

export default function AIScoutPage() {
  const { toast } = useToast();
  const [pendingMinConf, setPendingMinConf] = useState<number | null>(null);

  const { data: settings } = useQuery<ScoutSettings>({ queryKey: ["/api/ai-scout/settings"] });
  const { data: status } = useQuery<ScoutStatus>({ queryKey: ["/api/ai-scout/status"], refetchInterval: 5000 });
  const { data: overridesData } = useQuery<OverridesData>({ queryKey: ["/api/ai-scout/overrides"], refetchInterval: 8000 });

  const updateSettings = useMutation({
    mutationFn: async (updates: Partial<ScoutSettings>) => {
      const res = await apiRequest("POST", "/api/ai-scout/settings", updates);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/ai-scout/settings"] });
      toast({ title: "Scout settings updated" });
    },
    onError: (err: any) => toast({ title: "Update failed", description: err.message, variant: "destructive" }),
  });

  const runNow = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/ai-scout/run-now", {});
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/ai-scout/status"] });
      queryClient.invalidateQueries({ queryKey: ["/api/ai-scout/overrides"] });
      toast({ title: `Cycle: ${data.status}`, description: data.detail });
    },
    onError: (err: any) => toast({ title: "Run failed", description: err.message, variant: "destructive" }),
  });

  const stats = overridesData?.stats;
  const killOn = settings?.killSwitch ?? false;
  const mode = settings?.mode ?? "strict";

  return (
    <div className="container mx-auto p-6 space-y-6 max-w-7xl">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Bot className="w-8 h-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold" data-testid="text-page-title">AI Scout — Adaptive Override Engine</h1>
            <p className="text-sm text-muted-foreground">GPT-4o trader running every {settings?.intervalMinutes ?? 10} min with hard guardrails</p>
          </div>
        </div>
        <Button onClick={() => runNow.mutate()} disabled={runNow.isPending || status?.cycleInProgress} data-testid="button-run-now">
          <Play className="w-4 h-4 mr-2" /> {status?.cycleInProgress ? "Running…" : "Run Cycle Now"}
        </Button>
      </div>

      {killOn && (
        <Card className="border-destructive bg-destructive/5">
          <CardContent className="flex items-center gap-3 py-4">
            <ShieldOff className="w-6 h-6 text-destructive" />
            <div className="flex-1">
              <div className="font-semibold text-destructive">KILL SWITCH ACTIVE</div>
              <div className="text-sm text-muted-foreground">All new entries blocked — strict strategy AND AI Scout overrides. Existing positions unaffected.</div>
            </div>
            <Button variant="outline" onClick={() => updateSettings.mutate({ killSwitch: false })} data-testid="button-disengage-kill">
              Disengage
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card data-testid="card-mode">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Activity className="w-5 h-5" /> Mode</CardTitle>
            <CardDescription>How the Scout interacts with the locked strategy</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {(["strict", "shadow", "adaptive"] as const).map(m => (
              <button
                key={m}
                onClick={() => updateSettings.mutate({ mode: m })}
                disabled={updateSettings.isPending}
                className={`w-full text-left p-3 rounded-lg border-2 transition-colors hover-elevate ${mode === m ? "border-primary bg-primary/5" : "border-border"}`}
                data-testid={`button-mode-${m}`}
              >
                <div className="flex items-center justify-between">
                  <div className="font-semibold capitalize">{m}</div>
                  {mode === m && <Badge variant="default">Active</Badge>}
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {m === "strict" && "Locked rule strategy only. AI Scout paused."}
                  {m === "shadow" && "Scout proposes & logs trades — never executes. Pure observation."}
                  {m === "adaptive" && "Scout executes high-conviction trades within hard guardrails."}
                </div>
              </button>
            ))}
          </CardContent>
        </Card>

        <Card data-testid="card-controls">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><AlertTriangle className="w-5 h-5" /> Safety Controls</CardTitle>
            <CardDescription>Kill switch and confidence threshold</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex items-center justify-between p-3 rounded-lg border">
              <div>
                <div className="font-semibold">Kill Switch</div>
                <div className="text-xs text-muted-foreground">Block ALL new entries (strict + override)</div>
              </div>
              <Switch
                checked={killOn}
                onCheckedChange={(v) => updateSettings.mutate({ killSwitch: v })}
                data-testid="switch-kill"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="font-semibold text-sm">Min Confidence</div>
                <Badge variant="outline" data-testid="badge-min-confidence">{((pendingMinConf ?? settings?.minConfidence ?? 0.7) * 100).toFixed(0)}%</Badge>
              </div>
              <Slider
                value={[Math.round(((pendingMinConf ?? settings?.minConfidence ?? 0.7) * 100))]}
                min={50} max={95} step={5}
                onValueChange={(v) => setPendingMinConf(v[0] / 100)}
                onValueCommit={(v) => { updateSettings.mutate({ minConfidence: v[0] / 100 }); setPendingMinConf(null); }}
                data-testid="slider-confidence"
              />
              <div className="text-xs text-muted-foreground mt-1">Proposals below threshold are logged but not executed.</div>
            </div>
            <div className="text-xs text-muted-foreground">
              <div>Cycle: every {settings?.intervalMinutes ?? 10} min</div>
              <div>Last cycle: {status?.lastCycleAt ? new Date(status.lastCycleAt).toLocaleTimeString() : "—"}</div>
              <div>Status: {status?.cycleInProgress ? "Running…" : status?.running ? "Idle" : "Stopped"}</div>
            </div>
          </CardContent>
        </Card>
      </div>

      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <StatCard label="Proposals" value={stats.totalProposals} testId="stat-proposals" />
          <StatCard label="Executed" value={stats.executed} testId="stat-executed" />
          <StatCard label="Win Rate" value={`${stats.winRate.toFixed(1)}%`} testId="stat-winrate" tone={stats.winRate >= 50 ? "good" : "bad"} />
          <StatCard label="Total PnL" value={`$${stats.totalPnl.toFixed(2)}`} testId="stat-pnl" tone={stats.totalPnl >= 0 ? "good" : "bad"} />
          <StatCard label="Avg Confidence" value={`${(stats.avgConfidence * 100).toFixed(0)}%`} testId="stat-confidence" />
        </div>
      )}

      <Tabs defaultValue="proposals">
        <TabsList>
          <TabsTrigger value="proposals" data-testid="tab-proposals">Recent Proposals</TabsTrigger>
          <TabsTrigger value="cycle-log" data-testid="tab-cycle-log">Last Cycle Log</TabsTrigger>
        </TabsList>

        <TabsContent value="proposals" className="space-y-2">
          {(overridesData?.overrides ?? []).length === 0 && (
            <Card><CardContent className="p-6 text-center text-muted-foreground">No proposals yet. The Scout runs every {settings?.intervalMinutes ?? 10} minutes.</CardContent></Card>
          )}
          {(overridesData?.overrides ?? []).map(o => <ProposalRow key={o.id} o={o} />)}
        </TabsContent>

        <TabsContent value="cycle-log">
          <Card>
            <CardContent className="p-4 font-mono text-xs space-y-1 max-h-96 overflow-y-auto">
              {(status?.lastCycleLog ?? []).length === 0 && <div className="text-muted-foreground">No cycle has run yet. Click "Run Cycle Now".</div>}
              {(status?.lastCycleLog ?? []).map((l, i) => <div key={i} data-testid={`log-line-${i}`}>{l}</div>)}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function StatCard({ label, value, tone, testId }: { label: string; value: any; tone?: "good" | "bad"; testId: string }) {
  const color = tone === "good" ? "text-green-500" : tone === "bad" ? "text-red-500" : "";
  return (
    <Card data-testid={testId}>
      <CardContent className="p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className={`text-2xl font-bold ${color}`}>{value}</div>
      </CardContent>
    </Card>
  );
}

function ProposalRow({ o }: { o: any }) {
  const isTrade = o.proposal?.decision !== "no_trade" && o.proposal?.side;
  const sideUp = isTrade ? String(o.proposal.side).toUpperCase() : null;
  const buy = sideUp === "BUY";
  const outcomeBadge = o.outcome === "win" ? <Badge className="bg-green-600 hover:bg-green-700">WIN ${(o.pnl ?? 0).toFixed(2)}</Badge>
    : o.outcome === "loss" ? <Badge variant="destructive">LOSS ${(o.pnl ?? 0).toFixed(2)}</Badge>
    : o.executed ? <Badge variant="outline">Open</Badge>
    : o.rejectionReason ? <Badge variant="secondary">Rejected</Badge>
    : <Badge variant="outline">Logged</Badge>;

  return (
    <Card data-testid={`row-proposal-${o.id}`}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {isTrade && (
                <Badge variant={buy ? "default" : "destructive"}>
                  {buy ? <TrendingUp className="w-3 h-3 mr-1" /> : <TrendingDown className="w-3 h-3 mr-1" />}{sideUp}
                </Badge>
              )}
              {!isTrade && <Badge variant="secondary">No-trade</Badge>}
              <span className="text-xs font-mono">{o.mode}</span>
              <span className="text-xs text-muted-foreground">conf {(o.confidence * 100).toFixed(0)}%</span>
              <span className="text-xs text-muted-foreground">{new Date(o.createdAt).toLocaleString()}</span>
              {outcomeBadge}
            </div>
            {isTrade && (
              <div className="text-sm font-mono mt-2">
                <span className="font-semibold">{o.proposal.setupName}</span>
                <span className="mx-2 text-muted-foreground">|</span>
                <span>Entry ${Number(o.proposal.entry).toFixed(2)}</span>
                <ChevronRight className="inline w-3 h-3 mx-1" />
                <span className="text-red-500">SL ${Number(o.proposal.stopLoss).toFixed(2)}</span>
                <span className="mx-2">/</span>
                <span className="text-green-500">TP ${Number(o.proposal.takeProfit).toFixed(2)}</span>
                <span className="mx-2 text-muted-foreground">|</span>
                <span>Risk {Number(o.proposal.sizePct).toFixed(2)}%</span>
              </div>
            )}
            <div className="text-sm mt-1 text-muted-foreground" data-testid={`text-reasoning-${o.id}`}>{o.reasoning}</div>
            {o.rejectionReason && <div className="text-xs text-amber-600 mt-1">Rejection: {o.rejectionReason}</div>}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
