import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  Brain,
  CalendarClock,
  CheckCircle2,
  DatabaseZap,
  Eye,
  GraduationCap,
  Radio,
  Shield,
  Siren,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

type AgentStatus = "active" | "available" | "armed" | "paused" | "manual" | "scheduled" | "needs_key" | "running";

type Agent = {
  id: string;
  name: string;
  status: AgentStatus;
  page: string;
  role: string;
  mode: string;
};

type AgentsStatus = {
  generatedAt: string;
  runtime: {
    nodeEnv: string;
    authMode: string;
    startupJobsEnabled: boolean;
    executionMode: string;
  };
  agents: Agent[];
  broker: {
    ctraderEnabled: boolean;
    ctraderAutoTrade: boolean;
    ctraderIsLive: boolean;
  };
  notes: string[];
};

const iconByAgent: Record<string, React.ElementType> = {
  "risk-governor": Shield,
  "strategy-runner": Eye,
  "ai-advisor": Brain,
  "ai-scout": Bot,
  "daily-review": CalendarClock,
  "learned-edge": GraduationCap,
  watchdog: Siren,
};

const statusTone: Record<AgentStatus, string> = {
  active: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  available: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  running: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  scheduled: "border-sky-500/40 text-sky-600 dark:text-sky-400",
  manual: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  paused: "border-muted-foreground/40 text-muted-foreground",
  needs_key: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  armed: "border-red-500/40 text-red-600 dark:text-red-400",
};

function AgentSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-56" />
      </CardHeader>
      <CardContent>
        <Skeleton className="h-16 w-full" />
      </CardContent>
    </Card>
  );
}

function RuntimeTile({ label, value, icon: Icon }: { label: string; value: string; icon: React.ElementType }) {
  return (
    <div className="rounded-md border bg-card px-4 py-3">
      <div className="flex items-center gap-2 text-xs uppercase text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <div className="mt-1 text-sm font-semibold">{value}</div>
    </div>
  );
}

function AgentCard({ agent }: { agent: Agent }) {
  const Icon = iconByAgent[agent.id] || Activity;

  return (
    <Card data-testid={`card-agent-${agent.id}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <CardTitle className="truncate text-base">{agent.name}</CardTitle>
              <CardDescription className="truncate">{agent.mode}</CardDescription>
            </div>
          </div>
          <Badge variant="outline" className={statusTone[agent.status]}>
            {agent.status.replace("_", " ")}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="min-h-12 text-sm text-muted-foreground">{agent.role}</p>
        <Button asChild variant="outline" size="sm" className="w-full">
          <Link href={agent.page}>
            Open
            <ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

export default function AgentsPage() {
  const { data, isLoading, error } = useQuery<AgentsStatus>({
    queryKey: ["/api/agents/status"],
    refetchInterval: 10_000,
  });

  const brokerArmed = data?.broker.ctraderAutoTrade || data?.broker.ctraderEnabled || data?.broker.ctraderIsLive;

  return (
    <div className="container mx-auto max-w-7xl space-y-6 p-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold" data-testid="heading-agents">Agents</h1>
          <p className="text-sm text-muted-foreground">AI, risk, review, learning, and system watchdog status.</p>
        </div>
        <Badge variant="outline" className={brokerArmed ? statusTone.armed : statusTone.paused}>
          {brokerArmed ? "Broker controls armed" : "Broker controls off"}
        </Badge>
      </div>

      <Alert className="border-amber-500/40 bg-amber-500/5">
        <AlertTriangle className="h-4 w-4 text-amber-500" />
        <AlertTitle>Demo-first operating mode</AlertTitle>
        <AlertDescription>
          Backtests are legacy research until live/demo parity is proven. Agent outputs should feed evidence, review, and risk controls before anything reaches broker execution.
        </AlertDescription>
      </Alert>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Agent status unavailable</AlertTitle>
          <AlertDescription>{error instanceof Error ? error.message : "Unable to load agent status."}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-3 md:grid-cols-4">
        <RuntimeTile label="Runtime" value={data?.runtime.nodeEnv || "loading"} icon={Activity} />
        <RuntimeTile label="Auth" value={data?.runtime.authMode || "loading"} icon={CheckCircle2} />
        <RuntimeTile label="Jobs" value={data?.runtime.startupJobsEnabled ? "scheduled" : "quiet local"} icon={CalendarClock} />
        <RuntimeTile label="Execution" value={data?.runtime.executionMode || "observe"} icon={Radio} />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {isLoading
          ? Array.from({ length: 6 }).map((_, index) => <AgentSkeleton key={index} />)
          : data?.agents.map((agent) => <AgentCard key={agent.id} agent={agent} />)}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <DatabaseZap className="h-4 w-4 text-primary" />
            Prop-Firm Build Priorities
          </CardTitle>
          <CardDescription>Current direction for replacing unreliable surfaces.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3">
          <div className="rounded-md border p-3">
            <div className="font-semibold">Broker Evidence</div>
            <p className="mt-1 text-sm text-muted-foreground">Trade history, fills, spread, slippage, and account-rule checks become the evidence base.</p>
          </div>
          <div className="rounded-md border p-3">
            <div className="font-semibold">Shadow Agents</div>
            <p className="mt-1 text-sm text-muted-foreground">Advisor and Scout can observe, propose, and journal without controlling execution.</p>
          </div>
          <div className="rounded-md border p-3">
            <div className="font-semibold">Rule Profiles</div>
            <p className="mt-1 text-sm text-muted-foreground">FTMO and Hola Prime constraints stay explicit before challenge-mode simulation.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

