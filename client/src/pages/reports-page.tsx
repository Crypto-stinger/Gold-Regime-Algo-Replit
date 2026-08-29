import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Sunrise,
  Sunset,
  ChevronDown,
  RefreshCw,
  FileText,
  TrendingUp,
  TrendingDown,
  Minus,
  Target,
  CheckCircle2,
  AlertCircle,
  Users,
  Newspaper,
  Lightbulb,
  Clock,
  Gauge,
  Compass,
} from "lucide-react";

type MorningBriefing = {
  id: number;
  created_at: string;
  briefing_date: string | null;
  headline: string | null;
  briefing: any;
  markets: any[] | null;
  graded: boolean;
  accuracy_score: string | null;
  grade_notes: string | null;
};

type SituationReport = {
  id: number;
  created_at: string;
  report_type: string;
  session: string | null;
  price: string | null;
  bias: string | null;
  regime: string | null;
  confidence: string | null;
  predicted_range_low: string | null;
  predicted_range_high: string | null;
  key_levels: any;
  report: any;
  graded: boolean;
  graded_against_id: number | null;
  actual_high: string | null;
  actual_low: string | null;
  actual_close: string | null;
  accuracy_score: string | null;
  grade_notes: string | null;
};

const TYPE_LABELS: Record<string, string> = {
  london_open: "London Open",
  london_close: "London Close",
  ny_open: "New York Open",
  ny_close: "New York Close",
  on_demand: "On-Demand",
};

function biasIcon(bias?: string | null) {
  const b = (bias || "").toUpperCase();
  if (b === "BULLISH") return <TrendingUp className="w-3.5 h-3.5 text-green-500" />;
  if (b === "BEARISH") return <TrendingDown className="w-3.5 h-3.5 text-red-500" />;
  return <Minus className="w-3.5 h-3.5 text-muted-foreground" />;
}

function typeIcon(type: string) {
  if (type.endsWith("_open")) return <Sunrise className="w-4 h-4 text-amber-400" />;
  if (type.endsWith("_close")) return <Sunset className="w-4 h-4 text-orange-500" />;
  return <FileText className="w-4 h-4 text-primary" />;
}

function num(v: string | null | undefined): number | null {
  if (v == null) return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

function accuracyColor(score: number): string {
  if (score >= 70) return "text-green-500";
  if (score >= 40) return "text-amber-400";
  return "text-red-500";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatEventTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

function reliabilityLabel(weight: number): { text: string; cls: string } {
  if (weight >= 1.15) return { text: "strong", cls: "text-green-500" };
  if (weight >= 0.95) return { text: "average", cls: "text-amber-400" };
  return { text: "weak", cls: "text-red-500" };
}

function impactBadge(impact: string): string {
  const i = (impact || "").toLowerCase();
  if (i === "high") return "border-red-500/40 text-red-400";
  if (i === "medium") return "border-amber-500/40 text-amber-400";
  return "border-border text-muted-foreground";
}

function ageStr(hours: number): string {
  return hours < 24 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

function ReportCard({ r }: { r: SituationReport }) {
  const [open, setOpen] = useState(false);
  const price = num(r.price);
  const low = num(r.predicted_range_low);
  const high = num(r.predicted_range_high);
  const conf = num(r.confidence);
  const accuracy = num(r.accuracy_score);
  const report = r.report || {};
  const mo = report.marketOverview || {};
  const auto = report.automatedPlan || {};
  const manual = report.manualPlan || {};

  return (
    <Card data-testid={`card-report-${r.id}`} className="overflow-hidden">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <CardHeader className="cursor-pointer hover-elevate py-3" data-testid={`trigger-report-${r.id}`}>
            <div className="flex items-center gap-3 flex-wrap">
              {typeIcon(r.report_type)}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-sm" data-testid={`text-report-type-${r.id}`}>
                    {TYPE_LABELS[r.report_type] || r.report_type}
                  </span>
                  <span className="text-xs text-muted-foreground">{formatDate(r.created_at)}</span>
                </div>
                <div className="flex items-center gap-3 mt-1 flex-wrap">
                  {price != null && (
                    <span className="text-xs text-muted-foreground" data-testid={`text-report-price-${r.id}`}>
                      ${price.toFixed(2)}
                    </span>
                  )}
                  <span className="flex items-center gap-1 text-xs">
                    {biasIcon(r.bias)}
                    {(r.bias || "NEUTRAL").toUpperCase()}
                  </span>
                  {conf != null && (
                    <span className="flex items-center gap-1 text-xs font-medium text-primary" data-testid={`text-confidence-${r.id}`}>
                      <Gauge className="w-3.5 h-3.5" />{Math.round(conf * 10)}% confidence
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {accuracy != null ? (
                  <Badge variant="outline" className="gap-1" data-testid={`badge-accuracy-${r.id}`}>
                    {accuracy >= 50 ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
                    <span className={accuracyColor(accuracy)}>{accuracy}/100</span>
                  </Badge>
                ) : r.report_type.endsWith("_open") ? (
                  <Badge variant="secondary" className="text-[10px]">Awaiting close</Badge>
                ) : null}
                <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
              </div>
            </div>
          </CardHeader>
        </CollapsibleTrigger>

        <CollapsibleContent>
          <CardContent className="space-y-4 pt-0 text-sm">
            {/* News risk leads the briefing: today's headline events + Mon/Fri flags */}
            {report.newsRisk && (
              <div className="p-2 rounded-md bg-amber-500/10 border border-amber-500/20" data-testid={`news-risk-${r.id}`}>
                <div className="text-xs font-semibold mb-1 flex items-center gap-2">
                  News Risk
                  {report.newsRisk.mondayGapRisk && <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/20 text-amber-600 dark:text-amber-400">MONDAY GAP RISK</span>}
                  {report.newsRisk.fridayEventRisk && <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/20 text-amber-600 dark:text-amber-400">FRIDAY EVENT RISK</span>}
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{report.newsRisk.headline}</p>
                {Array.isArray(report.newsRisk.todaysEvents) && report.newsRisk.todaysEvents.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {report.newsRisk.todaysEvents.map((ev: any, i: number) => (
                      <li key={i} className="text-xs text-muted-foreground">
                        <span className={`border rounded px-1 text-[10px] ${impactBadge(ev.impact)}`}>{(ev.impact || "").toUpperCase()}</span> {ev.event} · {ev.time}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Headline: confidence + predicted range */}
            <div className="flex items-center gap-4 flex-wrap p-2 rounded-md bg-muted/40">
              {conf != null && (
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  <Gauge className="w-4 h-4 text-primary" />{Math.round(conf * 10)}% confidence
                </span>
              )}
              {(low != null || high != null) && (
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Target className="w-3.5 h-3.5 text-primary" />
                  Predicted range <strong className="text-foreground">${low?.toFixed(0) ?? "?"}–${high?.toFixed(0) ?? "?"}</strong>
                </span>
              )}
            </div>

            {report.summary && (
              <p className="text-xs text-muted-foreground leading-relaxed">{report.summary}</p>
            )}

            {/* Experts' opinions + their track record */}
            {Array.isArray(report.experts) && report.experts.length > 0 && (
              <div>
                <div className="text-xs font-semibold mb-2 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-primary" /> Experts' Opinions
                </div>
                <div className="space-y-2">
                  {report.experts.map((e: any, i: number) => {
                    const rel = reliabilityLabel(Number(e.weight) || 1);
                    return (
                      <div key={i} className="p-2 rounded-md bg-muted/40" data-testid={`expert-${r.id}-${i}`}>
                        <div className="flex items-center gap-2 flex-wrap">
                          {biasIcon(e.bias)}
                          <span className="text-xs font-medium">{e.source}</span>
                          <span className="text-[11px] text-muted-foreground">{(e.bias || "neutral").toUpperCase()}</span>
                          <span className={`text-[11px] ml-auto ${rel.cls}`}>
                            reliability {rel.text} ({(Number(e.weight) || 1).toFixed(2)}×{e.accuracyPct != null ? `, ${e.accuracyPct}% over ${e.gradedIdeas} calls` : ", no track record yet"})
                          </span>
                        </div>
                        {e.ideaTitle && (
                          <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                            “{e.ideaTitle}”{e.ideaAgeHours != null ? ` · ${ageStr(e.ideaAgeHours)}` : ""}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Today's market-moving news */}
            {((Array.isArray(report.todaysEvents) && report.todaysEvents.length > 0) || report.newsEvents?.tradingImplication) && (
              <div>
                <div className="text-xs font-semibold mb-2 flex items-center gap-1">
                  <Newspaper className="w-3.5 h-3.5 text-primary" /> Today's Market-Moving News
                </div>
                {Array.isArray(report.todaysEvents) && report.todaysEvents.length > 0 ? (
                  <div className="space-y-1 mb-2">
                    {report.todaysEvents.map((ev: any, i: number) => (
                      <div key={i} className="flex items-center gap-2 text-[11px]" data-testid={`news-${r.id}-${i}`}>
                        <Clock className="w-3 h-3 text-muted-foreground shrink-0" />
                        <span className="text-muted-foreground w-28 shrink-0">{formatEventTime(ev.time)}</span>
                        <span className="flex-1">{ev.event}{ev.country ? ` (${ev.country})` : ""}</span>
                        <Badge variant="outline" className={`text-[10px] ${impactBadge(ev.impact)}`}>{(ev.impact || "").toUpperCase()}</Badge>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground mb-2">No high-impact events scheduled in the next 24h.</p>
                )}
                {report.newsEvents?.tradingImplication && (
                  <p className="text-xs text-muted-foreground leading-relaxed">{report.newsEvents.tradingImplication}</p>
                )}
              </div>
            )}

            {/* The AI's plan for the day (swing-first human plan) */}
            {(manual.entryIdea || manual.bias) && (
              <div className="p-3 rounded-md border border-primary/30 bg-primary/5">
                <div className="text-xs font-semibold mb-1 flex items-center gap-1">
                  <Lightbulb className="w-3.5 h-3.5 text-primary" /> AI Plan for the Day · {manual.bias}
                </div>
                {manual.entryIdea && (
                  <p className="text-xs text-muted-foreground leading-relaxed mb-2">{manual.entryIdea}</p>
                )}
                {Array.isArray(manual.keyLevelsToWatch) && manual.keyLevelsToWatch.length > 0 && (
                  <div className="mb-2">
                    <div className="text-[11px] font-medium mb-0.5">Key levels to watch</div>
                    <ul className="list-disc list-inside text-[11px] text-muted-foreground">
                      {manual.keyLevelsToWatch.map((l: string, i: number) => <li key={i}>{l}</li>)}
                    </ul>
                  </div>
                )}
                <div className="grid sm:grid-cols-2 gap-1.5 text-[11px] text-muted-foreground">
                  {manual.bestTimeToTrade && <div><span className="font-medium text-foreground">Best time:</span> {manual.bestTimeToTrade}</div>}
                  {manual.riskManagement && <div><span className="font-medium text-foreground">Risk:</span> {manual.riskManagement}</div>}
                  {manual.alternativeScenario && <div className="sm:col-span-2"><span className="font-medium text-foreground">If it fails:</span> {manual.alternativeScenario}</div>}
                </div>
              </div>
            )}

            {/* What the automated bot is doing */}
            {auto.reasoning && (
              <div className="p-3 rounded-md border border-border bg-card">
                <div className="text-xs font-semibold mb-1">Automated Bot Plan · {auto.direction} ({auto.status})</div>
                <div className="grid grid-cols-3 gap-2 text-[11px] text-muted-foreground mb-1">
                  <span>Entry: {auto.entryZone}</span>
                  <span>SL: {auto.stopLoss}</span>
                  <span>TP: {auto.takeProfit}</span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{auto.reasoning}</p>
              </div>
            )}

            {/* Market context */}
            {mo.regimeReason && (
              <div>
                <div className="text-xs font-semibold mb-1">
                  Regime: {mo.regime} · {mo.volatility} volatility · {mo.trend}
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{mo.regimeReason}</p>
              </div>
            )}

            {report.asianMarkets?.goldImpact && (
              <div>
                <div className="text-xs font-semibold mb-1">Asian Session · {report.asianMarkets.sentiment}</div>
                <p className="text-xs text-muted-foreground leading-relaxed">{report.asianMarkets.goldImpact}</p>
              </div>
            )}

            {/* End-of-day reflection (only present once the close has graded the open) */}
            {r.grade_notes && (
              <div className="p-3 rounded-md border border-border bg-card">
                <div className="text-xs font-semibold mb-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-primary" /> End-of-Day Reflection
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed" data-testid={`text-grade-${r.id}`}>
                  {r.grade_notes}
                </p>
              </div>
            )}
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

function stanceBadge(stance?: string): string {
  const s = (stance || "").toLowerCase();
  if (s === "prime") return "border-green-500/40 text-green-500";
  if (s === "avoid") return "border-red-500/40 text-red-400";
  return "border-amber-500/40 text-amber-400";
}

function BriefingCard({ b }: { b: MorningBriefing }) {
  const [open, setOpen] = useState(false);
  const briefing = b.briefing || {};
  const rankings: any[] = Array.isArray(briefing.rankings) ? briefing.rankings : [];
  const failures: string[] = Array.isArray(briefing.scanFailures) ? briefing.scanFailures : [];
  const accuracy = b.accuracy_score != null ? Number(b.accuracy_score) : null;

  return (
    <Card data-testid={`card-briefing-${b.id}`} className="overflow-hidden">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <CardHeader className="cursor-pointer hover-elevate py-3" data-testid={`trigger-briefing-${b.id}`}>
            <div className="flex items-center gap-3 flex-wrap">
              <Compass className="w-4 h-4 text-sky-400" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-sm" data-testid={`text-briefing-title-${b.id}`}>Morning Briefing</span>
                  <span className="text-xs text-muted-foreground">{formatDate(b.created_at)}</span>
                  {b.briefing_date == null && <Badge variant="secondary" className="text-[10px]">On-Demand</Badge>}
                </div>
                {b.headline && (
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed" data-testid={`text-briefing-headline-${b.id}`}>{b.headline}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {accuracy != null ? (
                  <Badge variant="outline" className="gap-1" data-testid={`badge-briefing-accuracy-${b.id}`}>
                    {accuracy >= 50 ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
                    <span className={accuracyColor(accuracy)}>{accuracy}/100</span>
                  </Badge>
                ) : b.briefing_date != null ? (
                  <Badge variant="secondary" className="text-[10px]">Awaiting close</Badge>
                ) : null}
                <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
              </div>
            </div>
          </CardHeader>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="space-y-4 pt-0 text-sm">
            {briefing.summary && (
              <p className="text-xs text-muted-foreground leading-relaxed">{briefing.summary}</p>
            )}
            {rankings.length > 0 && (
              <div className="space-y-2" data-testid={`list-briefing-rankings-${b.id}`}>
                {rankings
                  .slice()
                  .sort((a, b2) => (Number(a.rank) || 99) - (Number(b2.rank) || 99))
                  .map((r: any, i: number) => (
                    <div key={i} className="p-2 rounded-md bg-muted/40" data-testid={`briefing-rank-${b.id}-${i}`}>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold w-5">#{r.rank ?? i + 1}</span>
                        <span className="text-xs font-medium">{r.market}</span>
                        <Badge variant="outline" className={`text-[10px] ${stanceBadge(r.stance)}`}>{(r.stance || "watch").toUpperCase()}</Badge>
                        {r.edgeScore != null && (
                          <span className="text-[11px] text-muted-foreground ml-auto">edge {Math.round(Number(r.edgeScore))}/100</span>
                        )}
                      </div>
                      {r.reasoning && (
                        <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">{r.reasoning}</p>
                      )}
                    </div>
                  ))}
              </div>
            )}
            {briefing.risks && (
              <div>
                <div className="text-xs font-semibold mb-1 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-400" /> What could change the picture
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{briefing.risks}</p>
              </div>
            )}
            {failures.length > 0 && (
              <p className="text-[11px] text-muted-foreground">Not scanned: {failures.join("; ")}</p>
            )}
            {b.grade_notes && (
              <div className="p-3 rounded-md border border-border bg-card" data-testid={`briefing-grade-${b.id}`}>
                <div className="text-xs font-semibold mb-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-primary" /> End-of-Day Verdict
                  {accuracy != null && (
                    <span className={`ml-auto font-normal ${accuracyColor(accuracy)}`}>{accuracy}/100</span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed" data-testid={`text-briefing-grade-notes-${b.id}`}>
                  {b.grade_notes}
                </p>
              </div>
            )}
            <p className="text-[10px] text-muted-foreground italic">
              Informational only — the morning briefing never places trades.
            </p>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

export default function ReportsPage() {
  const { toast } = useToast();
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const [from, setFrom] = useState(weekAgo);
  const [to, setTo] = useState(today);

  const fromISO = from ? new Date(from + "T00:00:00.000Z").toISOString() : undefined;
  const toISO = to ? new Date(to + "T23:59:59.999Z").toISOString() : undefined;

  const { data: reports = [], isLoading } = useQuery<SituationReport[]>({
    queryKey: ["/api/situation-reports", fromISO, toISO],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (fromISO) params.set("from", fromISO);
      if (toISO) params.set("to", toISO);
      const res = await fetch(`/api/situation-reports?${params.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load reports");
      return res.json();
    },
  });

  const { data: briefings = [] } = useQuery<MorningBriefing[]>({
    queryKey: ["/api/morning-briefings", fromISO, toISO],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (fromISO) params.set("from", fromISO);
      if (toISO) params.set("to", toISO);
      const res = await fetch(`/api/morning-briefings?${params.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load morning briefings");
      return res.json();
    },
  });

  const generateBriefing = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/morning-briefings/generate");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/morning-briefings"] });
      toast({ title: "Briefing generated", description: "A fresh morning briefing has been saved." });
    },
    onError: (err: any) => {
      toast({ title: "Could not generate briefing", description: err.message, variant: "destructive" });
    },
  });

  const generate = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/situation-reports/generate");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/situation-reports"] });
      toast({ title: "Report generated", description: "A fresh situation report has been saved." });
    },
    onError: (err: any) => {
      toast({ title: "Could not generate report", description: err.message, variant: "destructive" });
    },
  });

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-5xl mx-auto">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <FileText className="w-6 h-6 text-primary" /> Situation Reports
          </h1>
          <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
            Automated market reports at London &amp; New York open and close. Each close grades the
            morning's prediction against what actually happened, and the bot learns from it over time.
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button
            variant="outline"
            onClick={() => generateBriefing.mutate()}
            disabled={generateBriefing.isPending}
            data-testid="button-generate-briefing"
          >
            <Compass className={`w-4 h-4 mr-2 ${generateBriefing.isPending ? "animate-spin" : ""}`} />
            {generateBriefing.isPending ? "Scanning markets…" : "Run Morning Scan Now"}
          </Button>
          <Button
            onClick={() => generate.mutate()}
            disabled={generate.isPending}
            data-testid="button-generate-report"
          >
            <RefreshCw className={`w-4 h-4 mr-2 ${generate.isPending ? "animate-spin" : ""}`} />
            {generate.isPending ? "Generating…" : "Generate Report Now"}
          </Button>
        </div>
      </div>

      {briefings.length > 0 && (
        <div className="space-y-3" data-testid="list-briefings">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Compass className="w-4 h-4 text-sky-400" /> Morning Briefings
            <span className="text-xs font-normal text-muted-foreground">pre-market edge scan across the watchlist, weekdays 06:00 UTC</span>
          </h2>
          {briefings.map((b) => <BriefingCard key={b.id} b={b} />)}
        </div>
      )}

      <Card>
        <CardHeader className="py-3">
          <CardTitle className="text-sm">Filter by date</CardTitle>
        </CardHeader>
        <CardContent className="flex items-end gap-3 flex-wrap">
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">From</label>
            <Input
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
              className="w-auto"
              data-testid="input-from-date"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">To</label>
            <Input
              type="date"
              value={to}
              min={from}
              max={today}
              onChange={(e) => setTo(e.target.value)}
              className="w-auto"
              data-testid="input-to-date"
            />
          </div>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="text-center text-sm text-muted-foreground py-12" data-testid="text-loading">Loading reports…</div>
      ) : reports.length === 0 ? (
        <div className="text-center text-sm text-muted-foreground py-12" data-testid="text-empty">
          No reports in this range yet. Reports generate automatically at session open/close, or use
          "Generate Report Now".
        </div>
      ) : (
        <div className="space-y-3" data-testid="list-reports">
          {reports.map((r) => <ReportCard key={r.id} r={r} />)}
        </div>
      )}
    </div>
  );
}
