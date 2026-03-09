import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  Brain, Sparkles, AlertTriangle, TrendingUp, Settings2,
  MessageSquare, Send, Loader2, RefreshCw, ChevronRight,
  Database, Download, CheckCircle2, XCircle,
} from "lucide-react";
import type { BacktestResult } from "@shared/schema";

type BacktestSummary = Omit<BacktestResult, "trades" | "equityCurve"> & { tradeCount: number };

type MarketStatus = {
  keys: { twelveData: boolean; finnhub: boolean };
  data: {
    xauusd: { h1: number; h4: number; daily: number; lastFetched: string | null };
    events: { count: number; lastFetched: string | null };
    asian: { indices: string[]; lastFetched: string | null };
  };
};

type ParameterSuggestion = {
  parameter: string;
  currentValue: string | number;
  suggestedValue: string | number;
  rationale: string;
  expectedImpact: string;
};

type AdvisorResponse = {
  marketAnalysis: string;
  patternObservations: string;
  parameterSuggestions: ParameterSuggestion[];
  riskWarnings: string[];
  overallAssessment: string;
};

export default function AdvisorPage() {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [chatInput, setChatInput] = useState("");
  const [analysis, setAnalysis] = useState<AdvisorResponse | null>(null);

  const { data: marketStatus } = useQuery<MarketStatus>({
    queryKey: ["/api/market/status"],
  });

  const { data: backtests } = useQuery<BacktestSummary[]>({ queryKey: ["/api/backtests"] });
  const latestBacktest = backtests?.[0];

  const hasCachedData = (marketStatus?.data.xauusd.h1 ?? 0) > 0;
  const hasBacktests = (backtests?.length ?? 0) > 0;

  const fetchAllMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/market/fetch-all");
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/market/status"] });
      if (data.success) {
        toast({ title: "Market data fetched", description: "Price data is now available for analysis." });
      } else {
        toast({ title: "Partial fetch", description: data.errors?.join("; ") || "Some data could not be fetched.", variant: "destructive" });
      }
    },
    onError: (err: Error) => {
      toast({ title: "Fetch failed", description: err.message, variant: "destructive" });
    },
  });

  const analyzeMutation = useMutation({
    mutationFn: async (userQuestion?: string) => {
      const res = await apiRequest("POST", "/api/ai/analyze", {
        backtestId: latestBacktest?.id,
        userQuestion,
      });
      return res.json() as Promise<AdvisorResponse>;
    },
    onSuccess: (data) => {
      setAnalysis(data);
    },
    onError: (err: Error) => {
      toast({
        title: "Analysis Failed",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const chatMutation = useMutation({
    mutationFn: async (message: string) => {
      const res = await apiRequest("POST", "/api/ai/chat", {
        message,
        context: { backtestId: latestBacktest?.id },
      });
      return res.json() as Promise<AdvisorResponse>;
    },
    onSuccess: (data) => {
      setAnalysis(data);
      setChatInput("");
    },
    onError: (err: Error) => {
      toast({
        title: "Chat Failed",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const handleAnalyze = () => {
    if (!hasCachedData) {
      toast({ title: "No data available", description: "Fetch market data first before running analysis.", variant: "destructive" });
      return;
    }
    analyzeMutation.mutate(undefined);
  };
  const handleChat = () => {
    if (!chatInput.trim()) return;
    if (!hasCachedData) {
      toast({ title: "No data available", description: "Fetch market data first before chatting with the advisor.", variant: "destructive" });
      return;
    }
    chatMutation.mutate(chatInput.trim());
  };

  const isLoading = analyzeMutation.isPending || chatMutation.isPending;

  return (
    <div className="flex flex-col h-full overflow-auto">
      <div className="p-6 border-b bg-background/80 backdrop-blur-sm sticky top-0 z-10">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl font-semibold flex items-center gap-2" data-testid="heading-advisor">
              <Brain className="w-5 h-5 text-primary" />
              AI Strategy Advisor
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              LLM-powered analysis of your backtest results and market context
            </p>
          </div>
          <Button
            onClick={handleAnalyze}
            disabled={isLoading || !hasCachedData}
            data-testid="button-run-analysis"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4 mr-1.5" />
            )}
            {isLoading ? "Analyzing..." : "Run Full Analysis"}
          </Button>
        </div>
      </div>

      <div className="p-6 space-y-5">
        {/* Data Readiness Banner */}
        <Card className={!hasCachedData ? "border-amber-500/50 bg-amber-500/5" : ""}>
          <CardContent className="py-3 px-5">
            <div className="space-y-2">
              <div className="flex items-center gap-3 flex-wrap text-sm">
                <div className="flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className="text-xs font-medium">Data Status:</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {hasCachedData ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-amber-500" />
                  )}
                  <span className="text-xs">
                    {hasCachedData
                      ? `${marketStatus!.data.xauusd.h1} H1 / ${marketStatus!.data.xauusd.h4} H4 / ${marketStatus!.data.xauusd.daily} Daily candles`
                      : "No market data loaded"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {hasBacktests ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-amber-500" />
                  )}
                  <span className="text-xs">
                    {hasBacktests ? `${backtests!.length} backtest(s)` : "No backtests run yet"}
                  </span>
                </div>
              </div>
              {!hasCachedData && (
                <div className="flex items-center gap-2 pt-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span className="text-xs text-amber-600 dark:text-amber-400">
                    Market data is required before the AI can provide meaningful analysis.
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs h-7 ml-auto"
                    onClick={() => fetchAllMutation.mutate()}
                    disabled={fetchAllMutation.isPending}
                    data-testid="button-fetch-data-advisor"
                  >
                    {fetchAllMutation.isPending ? (
                      <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3 mr-1" />
                    )}
                    Fetch Data Now
                  </Button>
                </div>
              )}
              {hasCachedData && !hasBacktests && (
                <div className="flex items-center gap-2 pt-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span className="text-xs text-amber-600 dark:text-amber-400">
                    Run a backtest first so the AI can analyze your strategy performance.
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs h-7 ml-auto"
                    onClick={() => navigate("/backtest")}
                    data-testid="button-go-backtest"
                  >
                    Go to Backtest
                  </Button>
                </div>
              )}
            </div>
            {hasCachedData && hasBacktests && latestBacktest && (
              <div className="flex items-center gap-3 flex-wrap text-sm mt-2 pt-2 border-t">
                <div className="flex items-center gap-1.5">
                  <Settings2 className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Latest Backtest:</span>
                </div>
                <Badge variant="outline" className="text-xs">
                  {latestBacktest.stats.totalTrades} trades
                </Badge>
                <Badge
                  variant="outline"
                  className={`text-xs ${latestBacktest.stats.netPnl >= 0 ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : "border-red-500/40 text-red-600 dark:text-red-400"}`}
                >
                  {latestBacktest.stats.netPnl >= 0 ? "+" : ""}${latestBacktest.stats.netPnl.toFixed(2)} P&L
                </Badge>
                <Badge variant="outline" className="text-xs">
                  {latestBacktest.stats.winRate}% win rate
                </Badge>
                <Badge variant="outline" className="text-xs">
                  {latestBacktest.dataSource} data
                </Badge>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Chat Input */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-primary" />
              <CardTitle className="text-base">Ask the Advisor</CardTitle>
            </div>
            <CardDescription className="text-xs">
              Ask about strategy parameters, market conditions, or trade patterns
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-2">
              <Textarea
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="e.g., Why is my win rate so low? Should I widen the midpoint band? What do Asian markets suggest for today?"
                className="min-h-[60px] resize-none text-sm"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleChat();
                  }
                }}
                data-testid="input-advisor-chat"
              />
              <Button
                onClick={handleChat}
                disabled={isLoading || !chatInput.trim() || !hasCachedData}
                size="icon"
                className="shrink-0 self-end"
                data-testid="button-send-chat"
              >
                {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </Button>
            </div>
            <div className="flex gap-2 mt-3 flex-wrap">
              {[
                "Why is my win rate low?",
                "Should I adjust ATR multiplier?",
                "Is 4:1 R:R optimal for gold?",
                "Analyze my losing streaks",
              ].map((q) => (
                <button
                  key={q}
                  onClick={() => {
                    setChatInput(q);
                    chatMutation.mutate(q);
                  }}
                  disabled={isLoading || !hasCachedData}
                  className="text-xs px-2.5 py-1 rounded-full border bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:opacity-50"
                  data-testid={`button-quick-${q.slice(0, 15).replace(/\s/g, "-").toLowerCase()}`}
                >
                  {q}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Loading State */}
        {isLoading && (
          <div className="space-y-4">
            <Card>
              <CardContent className="py-6">
                <div className="flex items-center gap-3">
                  <Loader2 className="w-5 h-5 animate-spin text-primary" />
                  <div>
                    <div className="text-sm font-medium">Analyzing your strategy...</div>
                    <div className="text-xs text-muted-foreground">The AI is reviewing your backtest results, market context, and trade patterns</div>
                  </div>
                </div>
              </CardContent>
            </Card>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Skeleton className="h-48" />
              <Skeleton className="h-48" />
            </div>
          </div>
        )}

        {/* Analysis Results */}
        {analysis && !isLoading && (
          <div className="space-y-4">
            {/* Overall Assessment */}
            <Card data-testid="card-overall-assessment">
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
                    <Brain className="w-3.5 h-3.5 text-primary" />
                  </div>
                  <CardTitle className="text-base">Overall Assessment</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground leading-relaxed" data-testid="text-overall-assessment">
                  {analysis.overallAssessment}
                </p>
              </CardContent>
            </Card>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Market Analysis */}
              <Card data-testid="card-market-analysis">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-md bg-emerald-500/10 flex items-center justify-center">
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    </div>
                    <CardTitle className="text-base">Market Analysis</CardTitle>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground leading-relaxed" data-testid="text-market-analysis">
                    {analysis.marketAnalysis}
                  </p>
                </CardContent>
              </Card>

              {/* Pattern Observations */}
              <Card data-testid="card-pattern-observations">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-md bg-blue-500/10 flex items-center justify-center">
                      <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    </div>
                    <CardTitle className="text-base">Pattern Observations</CardTitle>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground leading-relaxed" data-testid="text-pattern-observations">
                    {analysis.patternObservations}
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* Parameter Suggestions */}
            {analysis.parameterSuggestions.length > 0 && (
              <Card data-testid="card-parameter-suggestions">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-md bg-amber-500/10 flex items-center justify-center">
                      <Settings2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    </div>
                    <CardTitle className="text-base">Suggested Parameter Tweaks</CardTitle>
                  </div>
                  <CardDescription className="text-xs">
                    AI-recommended adjustments based on your backtest performance
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {analysis.parameterSuggestions.map((sug, i) => (
                      <div
                        key={i}
                        className="border rounded-lg p-3 space-y-2"
                        data-testid={`suggestion-${sug.parameter}`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium">{sug.parameter}</span>
                            <div className="flex items-center gap-1.5 text-xs">
                              <Badge variant="outline" className="font-mono">
                                {String(sug.currentValue)}
                              </Badge>
                              <ChevronRight className="w-3 h-3 text-muted-foreground" />
                              <Badge className="font-mono bg-primary/10 text-primary border-primary/20">
                                {String(sug.suggestedValue)}
                              </Badge>
                            </div>
                          </div>
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          <strong className="text-foreground/80">Why:</strong> {sug.rationale}
                        </p>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          <strong className="text-foreground/80">Expected:</strong> {sug.expectedImpact}
                        </p>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Risk Warnings */}
            {analysis.riskWarnings.length > 0 && (
              <Card data-testid="card-risk-warnings">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-md bg-red-500/10 flex items-center justify-center">
                      <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                    </div>
                    <CardTitle className="text-base">Risk Warnings</CardTitle>
                  </div>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    {analysis.riskWarnings.map((warning, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm" data-testid={`warning-${i}`}>
                        <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0 mt-0.5" />
                        <span className="text-muted-foreground leading-relaxed">{warning}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}

            {/* Re-analyze button */}
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                onClick={handleAnalyze}
                disabled={isLoading}
                data-testid="button-reanalyze"
              >
                <RefreshCw className="w-4 h-4 mr-1.5" />
                Re-analyze with Latest Data
              </Button>
            </div>
          </div>
        )}

        {/* Empty State */}
        {!analysis && !isLoading && (
          <div className="flex items-center justify-center py-16">
            <div className="text-center max-w-sm">
              <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
                <Brain className="w-8 h-8 text-primary" />
              </div>
              {!hasCachedData ? (
                <>
                  <h2 className="text-lg font-semibold mb-2">Data Required</h2>
                  <p className="text-sm text-muted-foreground mb-4">
                    The AI advisor needs market data to analyze. Fetch price data first, then run a backtest so the AI has something meaningful to work with.
                  </p>
                  <div className="flex gap-2 justify-center">
                    <Button
                      onClick={() => fetchAllMutation.mutate()}
                      disabled={fetchAllMutation.isPending}
                      data-testid="button-fetch-data-empty"
                    >
                      {fetchAllMutation.isPending ? (
                        <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4 mr-1.5" />
                      )}
                      Fetch Market Data
                    </Button>
                  </div>
                </>
              ) : !hasBacktests ? (
                <>
                  <h2 className="text-lg font-semibold mb-2">Run a Backtest First</h2>
                  <p className="text-sm text-muted-foreground mb-4">
                    Market data is loaded ({marketStatus!.data.xauusd.h1} candles). Run a backtest so the AI can analyze your strategy's real performance.
                  </p>
                  <Button onClick={() => navigate("/backtest")} data-testid="button-go-backtest-empty">
                    Go to Backtest
                  </Button>
                </>
              ) : (
                <>
                  <h2 className="text-lg font-semibold mb-2">Ready to Analyze</h2>
                  <p className="text-sm text-muted-foreground mb-6">
                    Click "Run Full Analysis" to get AI-powered insights on your strategy performance, or ask a specific question above.
                  </p>
                  <Button onClick={handleAnalyze} disabled={isLoading} data-testid="button-start-analysis">
                    <Sparkles className="w-4 h-4 mr-1.5" />
                    Run Full Analysis
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
