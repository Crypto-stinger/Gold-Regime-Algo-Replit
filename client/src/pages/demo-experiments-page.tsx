import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CirclePause,
  FlaskConical,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  Square,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";

type Profile = {
  id: string;
  version: string;
  name: string;
  kind: string;
  maxTradesPerDay: number;
  rewardRatio: number;
  session: { timeZone: string; startHour: number; endHour: number };
  assumptions: string[];
};

type Account = {
  accountId: number;
  traderLogin: string | null;
  isPrimaryV16Account: boolean;
  brokerEnvironment: string;
  selectable: boolean;
};

type DemoRun = {
  id: string;
  profile_id: string;
  profile_version: string;
  profile_name: string;
  account_id: number;
  status: string;
  config: Record<string, any>;
  assumptions: string[];
  pause_reason: string | null;
  initial_balance: number | string | null;
  last_balance: number | string | null;
  realized_pnl: number | string;
  trade_count: number | string;
  open_trade_count: number | string;
  wins: number | string;
  losses: number | string;
  runtime: any | null;
  updated_at: string;
};

type DemoTrade = {
  id: number;
  position_id: string;
  side: string;
  status: string;
  entry_price: number | string | null;
  exit_price: number | string | null;
  volume: number | string | null;
  stop_loss: number | string | null;
  take_profit: number | string | null;
  pnl: number | string | null;
  opened_at: string | null;
  closed_at: string | null;
};

const money = (value: unknown) => {
  const number = Number(value ?? 0);
  return `${number >= 0 ? "+" : ""}$${number.toFixed(2)}`;
};

function StatusPill({ status }: { status: string }) {
  const styles: Record<string, string> = {
    running: "bg-emerald-400/10 border-emerald-400/30 text-emerald-300",
    starting: "bg-cyan-400/10 border-cyan-400/30 text-cyan-300",
    paused: "bg-amber-400/10 border-amber-400/30 text-amber-300",
    faulted: "bg-rose-400/10 border-rose-400/30 text-rose-300",
    stopped: "bg-slate-400/10 border-slate-400/30 text-slate-300",
  };
  return (
    <Badge className={`border text-[10px] uppercase tracking-[0.16em] ${styles[status] || styles.stopped}`}>
      {status}
    </Badge>
  );
}

export default function DemoExperimentsPage() {
  const { toast } = useToast();
  const [profileId, setProfileId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const profilesQuery = useQuery<{ demoOnly: boolean; profiles: Profile[] }>({
    queryKey: ["/api/demo-experiments/profiles"],
  });
  const accountsQuery = useQuery<{ demoOnly: boolean; accounts: Account[] }>({
    queryKey: ["/api/demo-experiments/accounts"],
    enabled: false,
  });
  const runsQuery = useQuery<{ demoOnly: boolean; runs: DemoRun[] }>({
    queryKey: ["/api/demo-experiments/runs"],
    refetchInterval: 10_000,
  });
  const tradesQuery = useQuery<{ trades: DemoTrade[] }>({
    queryKey: ["/api/demo-experiments/runs", selectedRunId, "trades"],
    queryFn: async () => {
      const response = await fetch(`/api/demo-experiments/runs/${selectedRunId}/trades?limit=100`, { credentials: "include" });
      if (!response.ok) throw new Error((await response.json()).error || "Unable to load experiment trades.");
      return response.json();
    },
    enabled: !!selectedRunId,
    refetchInterval: 10_000,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/demo-experiments/runs"] });
    if (selectedRunId) queryClient.invalidateQueries({ queryKey: ["/api/demo-experiments/runs", selectedRunId, "trades"] });
  };

  const assignMutation = useMutation({
    mutationFn: async () => apiRequest("POST", "/api/demo-experiments/runs", {
      profileId,
      accountId: Number(accountId),
    }),
    onSuccess: () => {
      toast({ title: "Demo profile assigned", description: "The runner remains stopped until you explicitly start it." });
      setAccountId("");
      refresh();
    },
    onError: (error: Error) => toast({ title: "Assignment blocked", description: error.message, variant: "destructive" }),
  });

  const actionMutation = useMutation({
    mutationFn: async ({ runId, action }: { runId: string; action: "start" | "pause" | "stop" }) =>
      apiRequest("POST", `/api/demo-experiments/runs/${runId}/${action}`),
    onSuccess: (_response, variables) => {
      const verb = variables.action === "pause" ? "paused" : `${variables.action}ed`;
      toast({ title: `Runner ${verb}`, description: "V16 has not been changed." });
      refresh();
    },
    onError: (error: Error) => toast({ title: "Runner action blocked", description: error.message, variant: "destructive" }),
  });

  const emergencyStopMutation = useMutation({
    mutationFn: async () => apiRequest("POST", "/api/demo-experiments/emergency-stop"),
    onSuccess: () => {
      toast({ title: "All active demo runners stopped", description: "Existing broker protective orders remain in place." });
      refresh();
    },
    onError: (error: Error) => toast({ title: "Emergency stop failed", description: error.message, variant: "destructive" }),
  });

  const profiles = profilesQuery.data?.profiles || [];
  const runs = runsQuery.data?.runs || [];
  const selectedRun = useMemo(() => runs.find((run) => run.id === selectedRunId) || null, [runs, selectedRunId]);
  const selectableAccounts = (accountsQuery.data?.accounts || []).filter((account) => account.selectable);
  const activeCount = runs.filter((run) => run.status === "running" || run.status === "starting").length;

  return (
    <div className="min-h-full bg-[#090d12] text-slate-100 px-5 py-6 lg:px-8 space-y-6">
      <section className="relative overflow-hidden rounded-2xl border border-amber-300/20 bg-gradient-to-br from-[#16120a] via-[#10161a] to-[#071016] p-6">
        <div className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-amber-400/10 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="mb-3 flex items-center gap-2 text-amber-300">
              <FlaskConical className="h-4 w-4" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.2em]">Controlled research surface</span>
            </div>
            <h1 className="text-3xl font-semibold tracking-tight text-white">FTMO Gold Demo Lab</h1>
            <p className="mt-2 text-sm leading-6 text-slate-300">
              Run versioned FTMO-inspired Gold proxies on separate demo accounts. Every position, decision, fill, and result is kept outside V16.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge className="border-amber-300/30 bg-amber-300/10 px-3 py-1.5 text-amber-200">DEMO RESULTS ONLY</Badge>
            <Badge className="border-cyan-300/25 bg-cyan-300/10 px-3 py-1.5 text-cyan-200">V16 ISOLATED</Badge>
            <Button
              size="sm"
              variant="outline"
              onClick={refresh}
              className="border-slate-600 bg-slate-950/40 text-slate-200 hover:bg-slate-800"
              data-testid="button-refresh-demo-experiments"
            >
              <RefreshCw className="mr-2 h-3.5 w-3.5" /> Refresh
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={!activeCount || emergencyStopMutation.isPending}
              onClick={() => emergencyStopMutation.mutate()}
              data-testid="button-demo-emergency-stop"
            >
              {emergencyStopMutation.isPending ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="mr-2 h-3.5 w-3.5" />}
              Stop all demo runners
            </Button>
          </div>
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.1fr_1.9fr]">
        <div className="rounded-xl border border-slate-800 bg-[#0d141c] p-5 shadow-2xl shadow-black/20">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-white">Assign a profile</h2>
              <p className="mt-1 text-xs text-slate-400">One dedicated demo account per runner. The V16 account is excluded.</p>
            </div>
            <Radio className="h-5 w-5 text-cyan-300" />
          </div>
          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-300">
              FTMO profile proxy
              <select
                value={profileId}
                onChange={(event) => setProfileId(event.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-[#080d12] px-3 py-2 text-sm text-white outline-none ring-0 transition focus:border-amber-300/60"
                data-testid="select-demo-profile"
              >
                <option value="">Choose a profile…</option>
                {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} · {profile.version}</option>)}
              </select>
            </label>
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">Separate cTrader demo account</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => accountsQuery.refetch()}
                  disabled={accountsQuery.isFetching}
                  className="h-7 px-2 text-xs text-cyan-300 hover:bg-cyan-300/10 hover:text-cyan-200"
                  data-testid="button-discover-demo-accounts"
                >
                  {accountsQuery.isFetching ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1.5 h-3 w-3" />}
                  Discover
                </Button>
              </div>
              <select
                value={accountId}
                onChange={(event) => setAccountId(event.target.value)}
                disabled={!accountsQuery.data}
                className="w-full rounded-md border border-slate-700 bg-[#080d12] px-3 py-2 text-sm text-white outline-none transition disabled:cursor-not-allowed disabled:opacity-50 focus:border-amber-300/60"
                data-testid="select-demo-account"
              >
                <option value="">{accountsQuery.data ? "Choose a separate demo account…" : "Discover accounts first…"}</option>
                {selectableAccounts.map((account) => <option key={account.accountId} value={account.accountId}>#{account.accountId}{account.traderLogin ? ` · ${account.traderLogin}` : ""} · demo host</option>)}
              </select>
            </div>
            {accountsQuery.data && selectableAccounts.length === 0 && (
              <p className="rounded-md border border-amber-300/20 bg-amber-300/5 p-2 text-xs leading-5 text-amber-200">
                No separate accounts are currently available through this authorization. Create or authorize separate cTrader demo accounts, then discover again.
              </p>
            )}
            <Button
              className="w-full bg-amber-300 text-slate-950 hover:bg-amber-200"
              disabled={!profileId || !accountId || assignMutation.isPending}
              onClick={() => assignMutation.mutate()}
              data-testid="button-assign-demo-runner"
            >
              {assignMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FlaskConical className="mr-2 h-4 w-4" />}
              Assign isolated demo runner
            </Button>
          </div>
        </div>

        <div className="rounded-xl border border-rose-400/20 bg-rose-400/[0.035] p-5">
          <div className="flex gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
            <div>
              <h2 className="font-semibold text-amber-100">How to read these results</h2>
              <p className="mt-1 text-sm leading-6 text-slate-300">
                Choon is the closest published strategy description. The remaining profiles are deterministic operational proxies because their published entries and exits are incomplete. Results tell us about the stated proxy version and its real demo execution—not a guarantee or a direct copy of the featured trader.
              </p>
              <div className="mt-3 grid gap-2 text-xs text-slate-400 sm:grid-cols-3">
                <div className="rounded-md border border-slate-700/70 bg-slate-950/30 p-2.5"><span className="font-semibold text-slate-200">Broker max</span><br />validated demo volume</div>
                <div className="rounded-md border border-slate-700/70 bg-slate-950/30 p-2.5"><span className="font-semibold text-slate-200">1% / 2%</span><br />daily / total auto-pause</div>
                <div className="rounded-md border border-slate-700/70 bg-slate-950/30 p-2.5"><span className="font-semibold text-slate-200">1 position</span><br />maximum per runner account</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-white">Experiment runners</h2>
            <p className="text-xs text-slate-400">{runs.length} assigned · {activeCount} active · data refreshes every 10 seconds</p>
          </div>
        </div>
        {runsQuery.isLoading ? (
          <div className="flex min-h-40 items-center justify-center rounded-xl border border-slate-800 bg-[#0d141c] text-slate-400"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading runners…</div>
        ) : runs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-[#0d141c] p-10 text-center">
            <FlaskConical className="mx-auto h-7 w-7 text-slate-500" />
            <p className="mt-3 text-sm font-medium text-slate-200">No demo runners assigned</p>
            <p className="mt-1 text-xs text-slate-500">Discover separate demo accounts, assign a profile, then start it deliberately.</p>
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {runs.map((run) => {
              const pnl = Number(run.realized_pnl || 0);
              const wins = Number(run.wins || 0);
              const losses = Number(run.losses || 0);
              const completed = wins + losses;
              const status = run.runtime?.status || run.status;
              return (
                <article key={run.id} className={`rounded-xl border bg-[#0d141c] p-5 transition ${selectedRunId === run.id ? "border-amber-300/60 shadow-lg shadow-amber-400/5" : "border-slate-800"}`} data-testid={`card-demo-runner-${run.id}`}>
                  <div className="flex gap-3 justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2"><StatusPill status={status} /><span className="text-[10px] uppercase tracking-widest text-slate-500">{run.profile_version}</span></div>
                      <h3 className="mt-2 truncate font-semibold text-white">{run.profile_name}</h3>
                      <p className="mt-1 font-mono text-xs text-cyan-200">Demo account #{run.account_id}</p>
                    </div>
                    <div className={`font-mono text-xl font-bold ${pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{money(pnl)}</div>
                  </div>
                  {run.pause_reason && <p className="mt-3 rounded-md border border-amber-300/15 bg-amber-300/[0.04] px-2.5 py-2 text-xs text-amber-200">Paused/faulted: {run.pause_reason}</p>}
                  <div className="mt-4 grid grid-cols-4 gap-2">
                    <div className="rounded-md bg-slate-950/50 p-2"><div className="text-[10px] uppercase text-slate-500">Trades</div><div className="mt-1 font-mono text-sm text-white">{run.trade_count}</div></div>
                    <div className="rounded-md bg-slate-950/50 p-2"><div className="text-[10px] uppercase text-slate-500">Open</div><div className="mt-1 font-mono text-sm text-white">{run.open_trade_count}</div></div>
                    <div className="rounded-md bg-slate-950/50 p-2"><div className="text-[10px] uppercase text-slate-500">Win rate</div><div className="mt-1 font-mono text-sm text-white">{completed ? `${((wins / completed) * 100).toFixed(0)}%` : "—"}</div></div>
                    <div className="rounded-md bg-slate-950/50 p-2"><div className="text-[10px] uppercase text-slate-500">Balance</div><div className="mt-1 truncate font-mono text-sm text-white">${Number(run.last_balance || run.initial_balance || 0).toFixed(0)}</div></div>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button size="sm" disabled={status === "running" || actionMutation.isPending} onClick={() => actionMutation.mutate({ runId: run.id, action: "start" })} className="bg-emerald-400/15 text-emerald-200 hover:bg-emerald-400/25"><Play className="mr-1.5 h-3.5 w-3.5" /> Start</Button>
                    <Button size="sm" variant="outline" disabled={status !== "running" || actionMutation.isPending} onClick={() => actionMutation.mutate({ runId: run.id, action: "pause" })} className="border-amber-300/30 bg-amber-300/5 text-amber-200 hover:bg-amber-300/10"><CirclePause className="mr-1.5 h-3.5 w-3.5" /> Pause</Button>
                    <Button size="sm" variant="outline" disabled={status === "stopped" || actionMutation.isPending} onClick={() => actionMutation.mutate({ runId: run.id, action: "stop" })} className="border-slate-700 bg-slate-950/30 text-slate-300 hover:bg-slate-800"><Square className="mr-1.5 h-3.5 w-3.5" /> Stop</Button>
                    <Button size="sm" variant="ghost" onClick={() => setSelectedRunId(run.id)} className="ml-auto text-cyan-200 hover:bg-cyan-300/10 hover:text-cyan-100">Inspect trades</Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {selectedRun && (
        <section className="rounded-xl border border-slate-800 bg-[#0d141c] p-5" data-testid="section-demo-trade-detail">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-white">{selectedRun.profile_name} · scoped trade history</h2>
              <p className="mt-1 text-xs text-slate-400">Account #{selectedRun.account_id} · only this runner’s broker position IDs appear here.</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setSelectedRunId(null)} className="text-slate-400 hover:text-white">Close</Button>
          </div>
          <div className="mb-4 rounded-lg border border-slate-800 bg-slate-950/30 p-3">
            <p className="text-[10px] uppercase tracking-widest text-slate-500">Frozen proxy assumptions</p>
            <ul className="mt-2 grid gap-1 text-xs leading-5 text-slate-300">
              {selectedRun.assumptions?.map((assumption, index) => <li key={index}>• {assumption}</li>)}
            </ul>
          </div>
          {tradesQuery.isLoading ? <div className="py-8 text-center text-sm text-slate-400"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading scoped trades…</div> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="px-2 py-2">Opened</th><th className="px-2 py-2">Side</th><th className="px-2 py-2">Position</th><th className="px-2 py-2">Entry / stop / target</th><th className="px-2 py-2">Volume</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">P&L</th></tr></thead>
                <tbody>
                  {(tradesQuery.data?.trades || []).map((trade) => (
                    <tr key={trade.id} className="border-b border-slate-900 text-slate-300"><td className="px-2 py-3 font-mono text-[11px] text-slate-400">{trade.opened_at ? new Date(trade.opened_at).toLocaleString() : "—"}</td><td className={`px-2 py-3 font-semibold uppercase ${trade.side === "buy" ? "text-emerald-300" : "text-rose-300"}`}>{trade.side}</td><td className="px-2 py-3 font-mono">{trade.position_id}</td><td className="px-2 py-3 font-mono">{Number(trade.entry_price || 0).toFixed(2)} / {Number(trade.stop_loss || 0).toFixed(2)} / {Number(trade.take_profit || 0).toFixed(2)}</td><td className="px-2 py-3 font-mono">{trade.volume ?? "—"}</td><td className="px-2 py-3"><StatusPill status={trade.status === "open" ? "running" : "stopped"} /></td><td className={`px-2 py-3 font-mono font-semibold ${Number(trade.pnl || 0) >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{trade.pnl == null ? "—" : money(trade.pnl)}</td></tr>
                  ))}
                  {!tradesQuery.data?.trades?.length && <tr><td colSpan={7} className="px-2 py-8 text-center text-slate-500">No broker-confirmed trades for this runner yet.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}