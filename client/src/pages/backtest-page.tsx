import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { parseCSV, readFileAsText } from "@/lib/csv-parser";
import { backtestConfigSchema, type BacktestConfig, type BacktestResult, type Candle } from "@shared/schema";
import { Progress } from "@/components/ui/progress";
import { format, parse } from "date-fns";
import {
  FlaskConical, Loader2, TrendingUp, Target, AlertCircle, Upload,
  FileCheck, CheckCircle2, Shield, RefreshCw, Globe, Newspaper, BarChart3,
  Wifi, WifiOff, Database, CalendarDays, HardDrive, Zap, Brain,
  Sparkles, Play, X,
} from "lucide-react";

type MarketStatus = {
  keys: { twelveData: boolean; finnhub: boolean };
  data: {
    xauusd: { m1: number; m15: number; h1: number; h4: number; daily: number; lastFetched: string | null };
    events: { count: number; lastFetched: string | null };
    asian: { indices: string[]; lastFetched: string | null };
  };
};

type DbPriceStatus = {
  m1: { count: number; range: { from: string; to: string } | null };
  m15: { count: number; range: { from: string; to: string } | null };
  h1: { count: number; range: { from: string; to: string } | null };
  h4: { count: number; range: { from: string; to: string } | null };
  daily: { count: number; range: { from: string; to: string } | null };
};

type AutoTuneIteration = {
  iteration: number;
  config: BacktestConfig;
  stats: {
    totalTrades: number;
    winRate: number;
    returnPct: number;
    maxDrawdownPct: number;
    profitFactor: number;
    returnDDRatio: number;
  };
  changes: string[];
  backtestId: string;
};

type AutoTuneProgress = {
  running: boolean;
  currentIteration: number;
  maxIterations: number;
  iterations: AutoTuneIteration[];
  status: string;
};

type AutoTuneResult = {
  iterations: AutoTuneIteration[];
  bestIteration: number;
  bestReturnDDRatio: number;
  bestConfig: BacktestConfig;
  status: string;
  message: string;
};

type DataMode = "auto" | "csv";

export default function BacktestPage() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [dataMode, setDataMode] = useState<DataMode>("auto");
  const [h1Data, setH1Data] = useState<Candle[] | null>(null);
  const [h4Data, setH4Data] = useState<Candle[] | null>(null);
  const [dailyData, setDailyData] = useState<Candle[] | null>(null);
  const [autoTuneMaxIter, setAutoTuneMaxIter] = useState(10);
  const [autoTuneTargetReturn, setAutoTuneTargetReturn] = useState(100);
  const [autoTuneMaxDD, setAutoTuneMaxDD] = useState(25);
  const [autoTunePolling, setAutoTunePolling] = useState(false);
  const [autoTuneResult, setAutoTuneResult] = useState<AutoTuneResult | null>(null);

  const { data: marketStatus, refetch: refetchStatus } = useQuery<MarketStatus>({
    queryKey: ["/api/market/status"],
  });

  const { data: dbPriceStatus, refetch: refetchDbStatus } = useQuery<DbPriceStatus>({
    queryKey: ["/api/market/db-status"],
  });

  const { data: autoTuneStatus, refetch: refetchAutoTuneStatus } = useQuery<AutoTuneProgress>({
    queryKey: ["/api/ai/auto-tune/status"],
    refetchInterval: autoTunePolling ? 1500 : false,
  });

  useEffect(() => {
    if (autoTuneStatus?.running && !autoTunePolling) {
      setAutoTunePolling(true);
    }
    if (autoTunePolling && autoTuneStatus && !autoTuneStatus.running && autoTuneStatus.iterations && autoTuneStatus.iterations.length > 0) {
      setAutoTunePolling(false);
      queryClient.invalidateQueries({ queryKey: ["/api/backtests"] });
      toast({ title: "Auto-Tune complete", description: `${autoTuneStatus.iterations.length} iterations finished. Best Return/DD: ${Math.max(...autoTuneStatus.iterations.map(i => i.stats.returnDDRatio))}` });
    }
  }, [autoTunePolling, autoTuneStatus, queryClient, toast]);

  const form = useForm<BacktestConfig>({
    resolver: zodResolver(backtestConfigSchema),
    defaultValues: {
      strategyMode: "regime",
      startingBalance: 3000,
      lotSize: 1,
      atrPeriod: 14,
      atrStopMultiplier: 2.75,
      rewardRatio: 4,
      rsiPeriod: 14,
      rsiOverbought: 70,
      rsiOversold: 30,
      rsiRewardRatio: 0,
      maxDailyLossUSD: 500,
      compressionThreshold: 0.022,
      expansionThreshold: 1.15,
      rangeWidthBars: 7,
      midpointBandPct: 0.10,
      retestBuffer: 12.0,
      minRangeATR: 1.5,
      maxTrendATRRatio: 5.0,
      wickRatio: 0.5,
      executionTimeframe: "1h" as const,
      sessionMode: "London+NewYork",
      entryWindowBars: 0,
      maxTradesPerDay: 8,
      newsBeforeMin: 30,
      newsAfterMin: 30,
      startDate: localStorage.getItem("backtestStartDate") || "2026-01-01",
      endDate: localStorage.getItem("backtestEndDate") || new Date().toISOString().slice(0, 10),
      gapFilterEnabled: true,
      gapThresholdAtr: 0.5,
      gapCooldownBars: 2,
      sessionORBEnabled: true,
      trailingStopEnabled: false,
      trailingStopTriggerR: 1.0,
      riskPerTradePct: 1.5,
      leverage: 10,
      maxDrawdownPct: 25,
      maxDailyLossPct: 2.0,
      maxConsecutiveLosses: 2,
      postLossCooldownBars: 2,
      reduceSizeAfterLoss: true,
      reducedRiskPerTradePct: 0.50,
      atrRiskScaleEnabled: true,
      atrRiskScaleThreshold: 1.25,
      atrRiskScaleFactor: 0.5,
      secondTradeRiskFactor: 0.75,
      spreadPoints: 0.30,
      slippagePoints: 0.10,
      commissionPerLot: 0,
    },
  });

  const [aiSettingsApplied, setAiSettingsApplied] = useState(false);

  useEffect(() => {
    fetch("/api/locked-params")
      .then(r => r.ok ? r.json() : null)
      .then(params => {
        if (params) {
          const mapped: Partial<BacktestConfig> = {};
          const keys = [
            'startingBalance', 'lotSize', 'atrPeriod', 'atrStopMultiplier', 'rewardRatio',
            'compressionThreshold', 'expansionThreshold', 'rangeWidthBars', 'midpointBandPct',
            'retestBuffer', 'minRangeATR', 'maxTrendATRRatio', 'wickRatio', 'sessionMode', 'entryWindowBars', 'maxTradesPerDay',
            'newsBeforeMin', 'newsAfterMin', 'gapFilterEnabled', 'gapThresholdAtr', 'gapCooldownBars',
            'sessionORBEnabled', 'trailingStopEnabled', 'trailingStopTriggerR', 'riskPerTradePct',
            'leverage', 'maxDrawdownPct', 'maxDailyLossPct', 'maxConsecutiveLosses', 'postLossCooldownBars',
            'reduceSizeAfterLoss', 'reducedRiskPerTradePct', 'atrRiskScaleEnabled', 'atrRiskScaleThreshold',
            'atrRiskScaleFactor', 'secondTradeRiskFactor', 'spreadPoints', 'slippagePoints', 'commissionPerLot',
          ];
          for (const k of keys) {
            if (params[k] !== undefined) (mapped as any)[k] = params[k];
          }
          form.reset({ ...form.getValues(), ...mapped });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem("advisorSuggestedConfig");
    if (stored) {
      try {
        const suggested = JSON.parse(stored);
        const currentValues = form.getValues();
        const merged = { ...currentValues };
        const hasDates = suggested.startDate && suggested.endDate;
        const skipKeys = hasDates ? new Set<string>() : new Set(["startDate", "endDate"]);
        for (const [key, value] of Object.entries(suggested)) {
          if (key in merged && value !== undefined && value !== null && !skipKeys.has(key)) {
            (merged as any)[key] = value;
          }
        }
        form.reset(merged);
        setAiSettingsApplied(true);
      } catch {}
      localStorage.removeItem("advisorSuggestedConfig");
    }
  }, []);

  const fetchAllMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/market/fetch-all-timeframes");
      return res.json();
    },
    onSuccess: (data) => {
      refetchStatus();
      refetchDbStatus();
      if (data.success) {
        const r = data.results ?? {};
        const skippedMsg = data.skipped?.length ? ` (${data.skipped.join(", ")} already fresh)` : "";
        toast({ title: "Data updated", description: `M1: ${r.m1??0} | M15: ${r.m15??0} | H1: ${r.h1??0} | H4: ${r.h4??0} | Daily: ${r.daily??0} candles${skippedMsg}` });
      } else {
        const errMsg = data.errors?.join("; ") ?? "Partial failure";
        toast({ title: "Partial data fetch", description: `Some timeframes loaded. Errors: ${errMsg}`, variant: "destructive" });
      }
    },
    onError: (err: Error) => {
      toast({ title: "Fetch failed", description: err.message, variant: "destructive" });
    },
  });

  const loadFromDbMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/market/load-from-db");
      return res.json();
    },
    onSuccess: (data) => {
      refetchStatus();
      refetchDbStatus();
      toast({ title: "Data loaded from database", description: `M1: ${data.m1??0} | M15: ${data.m15??0} | H1: ${data.h1} | H4: ${data.h4} | Daily: ${data.daily} candles loaded` });
    },
    onError: (err: Error) => {
      toast({ title: "Load from DB failed", description: err.message, variant: "destructive" });
    },
  });

  const autoTuneMutation = useMutation({
    mutationFn: async () => {
      const config = form.getValues();
      setAutoTuneResult(null);
      setAutoTunePolling(true);
      const res = await apiRequest("POST", "/api/ai/auto-tune", {
        config,
        maxIterations: autoTuneMaxIter,
        targetReturnPct: autoTuneTargetReturn,
        maxAllowedDD: autoTuneMaxDD,
      });
      return res.json() as Promise<AutoTuneResult>;
    },
    onSuccess: (data: AutoTuneResult) => {
      setAutoTunePolling(false);
      setAutoTuneResult(data);
      queryClient.invalidateQueries({ queryKey: ["/api/backtests"] });
      queryClient.invalidateQueries({ queryKey: ["/api/ai/auto-tune/status"] });
      if (data.status === "error") {
        toast({ title: "Auto-Tune error", description: data.message, variant: "destructive" });
      } else if (data.iterations.length > 0) {
        const bestRDR = Math.max(...data.iterations.map(i => i.stats.returnDDRatio));
        toast({ title: "Auto-Tune complete", description: `${data.iterations.length} iterations. Best Return/DD: ${bestRDR.toFixed(2)}` });
      } else {
        toast({ title: "Auto-Tune finished", description: data.message });
      }
    },
    onError: (err: Error) => {
      setAutoTunePolling(false);
      toast({ title: "Auto-Tune failed", description: err.message, variant: "destructive" });
    },
  });

  const fetchAsianMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/market/fetch-asian");
      return res.json();
    },
    onSuccess: (data) => {
      refetchStatus();
      if (data.success) {
        const count = data.indices?.length ?? 0;
        toast({ title: "Asian markets fetched", description: `${count} indices loaded` });
      }
    },
    onError: (err: Error) => {
      toast({ title: "Asian fetch failed", description: err.message, variant: "destructive" });
    },
  });

  const handleFileUpload = async (
    file: File,
    setter: (data: Candle[]) => void,
    label: string
  ) => {
    try {
      const text = await readFileAsText(file);
      const candles = parseCSV(text);
      if (candles.length === 0) {
        toast({ title: `Invalid ${label}`, description: "No valid candles parsed", variant: "destructive" });
        return;
      }
      setter(candles);
      toast({ title: `${label} loaded`, description: `${candles.length} candles parsed` });
    } catch (err: any) {
      toast({ title: `Error loading ${label}`, description: err.message, variant: "destructive" });
    }
  };

  const backtestMutation = useMutation<BacktestResult, Error, BacktestConfig>({
    mutationFn: async (config) => {
      const payload: any = { config };

      if (dataMode === "auto") {
        payload.useAutoData = true;
      } else if (dataMode === "csv" && h1Data && h4Data && dailyData) {
        payload.data = { h1: h1Data, h4: h4Data, daily: dailyData };
      }

      const res = await apiRequest("POST", "/api/backtest", payload);
      return res.json();
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/backtests"] });
      queryClient.invalidateQueries({ queryKey: ["/api/backtests/leaderboard"] });
      queryClient.setQueryData(["/api/backtest", result.id], result);
      toast({
        title: "Backtest complete",
        description: `${result.stats.totalTrades} trades (${result.stats.rangeTrades} range, ${result.stats.trendTrades} trend) — ${result.stats.winRate}% win rate`,
      });
      navigate("/");
    },
    onError: (err) => {
      toast({ title: "Backtest failed", description: err.message, variant: "destructive" });
    },
  });

  const onSubmit = (config: BacktestConfig) => {
    if (dataMode === "csv" && (!h1Data || !h4Data || !dailyData)) {
      toast({ title: "Missing data", description: "Upload H1, H4, and Daily CSV files", variant: "destructive" });
      return;
    }
    if (config.startDate) localStorage.setItem("backtestStartDate", config.startDate);
    else localStorage.removeItem("backtestStartDate");
    if (config.endDate) localStorage.setItem("backtestEndDate", config.endDate);
    else localStorage.removeItem("backtestEndDate");
    backtestMutation.mutate(config);
  };

  const values = form.watch();
  const hasKeys = marketStatus?.keys;
  const hasCachedData = (marketStatus?.data.xauusd.h1 ?? 0) > 0;
  const csvReady = h1Data && h4Data && dailyData;

  const canRunBacktest =
    dataMode === "auto" ||
    (dataMode === "csv" && csvReady);

  return (
    <div className="flex flex-col h-full overflow-auto">
      <div className="p-6 border-b bg-background/80 backdrop-blur-sm sticky top-0 z-10">
        <h1 className="text-xl font-semibold" data-testid="heading-backtest">Configure Backtest v3</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          XAUUSD backtesting lab — regime classifier or RSI bot strategy with live data, risk controls, and AI optimization
        </p>
      </div>

      {aiSettingsApplied && (
        <div className="mx-6 mt-4 p-4 rounded-lg border-2 border-primary bg-primary/5 flex items-center gap-4" data-testid="ai-settings-banner">
          <div className="flex items-center gap-2 flex-1">
            <Sparkles className="w-5 h-5 text-primary shrink-0" />
            <div>
              <p className="text-sm font-semibold text-primary">AI-Optimized Settings Applied</p>
              <p className="text-xs text-muted-foreground">Parameters pre-filled from AI advisor. Review and click Run Backtest below.</p>
            </div>
          </div>
          <Button
            size="sm"
            className="h-9 px-4 font-semibold"
            onClick={() => { form.handleSubmit(onSubmit)(); setAiSettingsApplied(false); }}
            disabled={backtestMutation.isPending}
            data-testid="button-run-ai-backtest"
          >
            {backtestMutation.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Play className="w-4 h-4 mr-1" />}
            Run Backtest Now
          </Button>
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setAiSettingsApplied(false)} data-testid="button-dismiss-ai-banner">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">

              {/* Data Source */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Database className="w-4 h-4 text-primary" />
                    Data Source
                  </CardTitle>
                  <CardDescription className="text-xs">Choose how to load XAUUSD market data</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Mode Selector */}
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { mode: "auto" as DataMode, label: "Live Fetch", icon: Globe, desc: "Twelve Data API" },
                      { mode: "csv" as DataMode, label: "CSV Upload", icon: Upload, desc: "Manual files" },
                    ]).map(({ mode, label, icon: Icon, desc }) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setDataMode(mode)}
                        className={`rounded-md border p-3 text-left transition-colors ${
                          dataMode === mode
                            ? "border-primary bg-primary/5"
                            : "border-border hover:border-primary/40"
                        }`}
                        data-testid={`button-mode-${mode}`}
                      >
                        <Icon className={`w-4 h-4 mb-1.5 ${dataMode === mode ? "text-primary" : "text-muted-foreground"}`} />
                        <div className="text-xs font-medium">{label}</div>
                        <div className="text-xs text-muted-foreground">{desc}</div>
                      </button>
                    ))}
                  </div>

                  {/* Auto Fetch Mode */}
                  {dataMode === "auto" && (
                    <div className="space-y-3">
                      {/* API Key Status */}
                      <div className="flex items-center gap-3 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          {hasKeys?.twelveData ? (
                            <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <WifiOff className="w-3.5 h-3.5 text-red-500" />
                          )}
                          <span className="text-xs">Twelve Data</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {hasKeys?.finnhub ? (
                            <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <WifiOff className="w-3.5 h-3.5 text-red-500" />
                          )}
                          <span className="text-xs">Finnhub</span>
                        </div>
                        <Badge variant="outline" className={`text-xs ml-auto ${hasCachedData ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : "border-amber-500/40 text-amber-600 dark:text-amber-400"}`}>
                          {hasCachedData ? (
                            <><CheckCircle2 className="w-3 h-3 mr-1" />Data Ready</>
                          ) : (
                            <><Loader2 className="w-3 h-3 mr-1 animate-spin" />Auto-loading...</>
                          )}
                        </Badge>
                      </div>

                      <div className="flex items-start gap-2 p-2.5 rounded-md bg-muted/40">
                        <CheckCircle2 className="w-3.5 h-3.5 text-primary mt-0.5 shrink-0" />
                        <p className="text-xs text-muted-foreground">Data loads automatically from the database and refreshes stale timeframes before each backtest. Only new candles are fetched from the API.</p>
                      </div>

                      {/* Manual refresh button */}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="w-full"
                        onClick={() => fetchAllMutation.mutate()}
                        disabled={fetchAllMutation.isPending || !hasKeys?.twelveData}
                        data-testid="button-fetch-data"
                      >
                        {fetchAllMutation.isPending ? (
                          <><Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" />Updating...</>
                        ) : (
                          <><RefreshCw className="w-3.5 h-3.5 mr-2" />Manual Refresh</>
                        )}
                      </Button>

                      {/* Data Status — In Memory */}
                      {hasCachedData && (
                        <div className="grid grid-cols-5 gap-1.5 text-xs">
                          {[
                            { key: "m1", label: "1min", val: marketStatus?.data.xauusd.m1 },
                            { key: "m15", label: "15min", val: marketStatus?.data.xauusd.m15 },
                            { key: "h1", label: "H1", val: marketStatus?.data.xauusd.h1 },
                            { key: "h4", label: "H4", val: marketStatus?.data.xauusd.h4 },
                            { key: "daily", label: "Daily", val: marketStatus?.data.xauusd.daily },
                          ].map(({ key, label, val }) => (
                            <div key={key} className="bg-muted/40 rounded-md p-1.5">
                              <div className="text-muted-foreground text-[10px]">{label}</div>
                              <div className="font-semibold text-sm" data-testid={`text-${key}-count`}>{(val ?? 0).toLocaleString()}</div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Price Database Status */}
                      {(dbPriceStatus?.h1.count || dbPriceStatus?.h4.count || dbPriceStatus?.daily.count || dbPriceStatus?.m15.count || dbPriceStatus?.m1.count) ? (
                        <div className="border rounded-md p-3 space-y-2">
                          <div className="flex items-center gap-2 text-xs font-medium">
                            <HardDrive className="w-3.5 h-3.5 text-primary" />
                            Price Database (persisted — survives restarts)
                          </div>
                          <div className="grid grid-cols-5 gap-1.5 text-xs">
                            {(["m1", "m15", "h1", "h4", "daily"] as const).map((tf) => {
                              const d = dbPriceStatus?.[tf];
                              const label = tf === "m1" ? "1min" : tf === "m15" ? "15min" : tf;
                              return (
                                <div key={tf} className="bg-primary/5 rounded-md p-1.5" data-testid={`text-db-${tf}`}>
                                  <div className="text-muted-foreground uppercase text-[10px]">{label}</div>
                                  <div className="font-semibold text-sm">{(d?.count ?? 0).toLocaleString()}</div>
                                  {d?.range && (
                                    <div className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                                      {d.range.from.substring(0, 10)}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          {!hasCachedData && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="w-full"
                              onClick={() => loadFromDbMutation.mutate()}
                              disabled={loadFromDbMutation.isPending}
                              data-testid="button-load-from-db"
                            >
                              {loadFromDbMutation.isPending ? (
                                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Loading...</>
                              ) : (
                                <><HardDrive className="w-4 h-4 mr-2" />Load from Database</>
                              )}
                            </Button>
                          )}
                        </div>
                      ) : !hasCachedData ? (
                        <div className="flex items-center gap-2 p-2 rounded-md bg-muted/30 text-xs text-muted-foreground">
                          <HardDrive className="w-3.5 h-3.5" />
                          No price data stored yet. Fetch data to start building your database.
                        </div>
                      ) : null}

                      {(marketStatus?.data.events.count ?? 0) > 0 && (
                        <div className="flex items-center gap-2 text-xs">
                          <Newspaper className="w-3.5 h-3.5 text-primary" />
                          <span>{marketStatus?.data.events.count} economic events loaded for blackout filter</span>
                        </div>
                      )}

                      {!hasKeys?.twelveData && !hasKeys?.finnhub && (
                        <div className="flex items-start gap-2 p-3 rounded-md bg-amber-50/40 dark:bg-amber-900/10 border border-amber-500/20">
                          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                          <div className="text-xs text-amber-700 dark:text-amber-300">
                            <div className="font-medium mb-0.5">API keys required</div>
                            Add TWELVE_DATA_API_KEY and FINNHUB_API_KEY in your Secrets tab to enable live data fetching.
                            Sign up free at <span className="font-mono">twelvedata.com</span> and <span className="font-mono">finnhub.io</span>.
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* CSV Upload Mode */}
                  {dataMode === "csv" && (
                    <div className="space-y-3">
                      <p className="text-xs text-muted-foreground">
                        CSV format: timestamp, open, high, low, close
                      </p>
                      {[
                        { label: "H1 Data", data: h1Data, setter: setH1Data },
                        { label: "H4 Data", data: h4Data, setter: setH4Data },
                        { label: "Daily Data", data: dailyData, setter: setDailyData },
                      ].map(({ label, data, setter }) => (
                        <div key={label} className="flex items-center gap-3">
                          <Label className="text-xs w-20 shrink-0">{label} *</Label>
                          <Input
                            type="file"
                            accept=".csv"
                            className="text-xs"
                            data-testid={`input-upload-${label.toLowerCase().replace(/\s/g, "-")}`}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleFileUpload(f, setter, label);
                            }}
                          />
                          {data && (
                            <Badge variant="outline" className="text-xs shrink-0 border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                              <FileCheck className="w-3 h-3 mr-1" />
                              {data.length}
                            </Badge>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                </CardContent>
              </Card>

              {/* Date Range */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <CalendarDays className="w-4 h-4 text-primary" />
                    Date Range
                  </CardTitle>
                  <CardDescription className="text-xs">Optional — leave blank to use all available data</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 gap-4">
                    <FormField control={form.control} name="startDate" render={({ field }) => (
                      <FormItem className="flex flex-col">
                        <FormLabel>Start Date</FormLabel>
                        <Popover>
                          <PopoverTrigger asChild>
                            <FormControl>
                              <Button
                                variant="outline"
                                className={`w-full justify-start text-left font-normal ${!field.value ? "text-muted-foreground" : ""}`}
                                data-testid="input-start-date"
                              >
                                <CalendarDays className="mr-2 h-4 w-4" />
                                {field.value ? (() => { try { const d = parse(field.value, "yyyy-MM-dd", new Date()); return isNaN(d.getTime()) ? "Pick start date" : format(d, "MMM d, yyyy"); } catch { return "Pick start date"; } })() : "Pick start date"}
                              </Button>
                            </FormControl>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0" align="start">
                            <Calendar
                              mode="single"
                              captionLayout="dropdown-buttons"
                              fromYear={2020}
                              toYear={new Date().getFullYear()}
                              selected={field.value ? (() => { try { const d = parse(field.value, "yyyy-MM-dd", new Date()); return isNaN(d.getTime()) ? undefined : d; } catch { return undefined; } })() : undefined}
                              onSelect={(date) => field.onChange(date ? format(date, "yyyy-MM-dd") : undefined)}
                              initialFocus
                            />
                            {field.value && (
                              <div className="p-2 pt-0 border-t">
                                <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => field.onChange(undefined)}>
                                  Clear date
                                </Button>
                              </div>
                            )}
                          </PopoverContent>
                        </Popover>
                        <FormMessage />
                      </FormItem>
                    )} />
                    <FormField control={form.control} name="endDate" render={({ field }) => (
                      <FormItem className="flex flex-col">
                        <FormLabel>End Date</FormLabel>
                        <Popover>
                          <PopoverTrigger asChild>
                            <FormControl>
                              <Button
                                variant="outline"
                                className={`w-full justify-start text-left font-normal ${!field.value ? "text-muted-foreground" : ""}`}
                                data-testid="input-end-date"
                              >
                                <CalendarDays className="mr-2 h-4 w-4" />
                                {field.value ? (() => { try { const d = parse(field.value, "yyyy-MM-dd", new Date()); return isNaN(d.getTime()) ? "Pick end date" : format(d, "MMM d, yyyy"); } catch { return "Pick end date"; } })() : "Pick end date"}
                              </Button>
                            </FormControl>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0" align="start">
                            <Calendar
                              mode="single"
                              captionLayout="dropdown-buttons"
                              fromYear={2020}
                              toYear={new Date().getFullYear()}
                              selected={field.value ? (() => { try { const d = parse(field.value, "yyyy-MM-dd", new Date()); return isNaN(d.getTime()) ? undefined : d; } catch { return undefined; } })() : undefined}
                              onSelect={(date) => field.onChange(date ? format(date, "yyyy-MM-dd") : undefined)}
                              initialFocus
                            />
                            {field.value && (
                              <div className="p-2 pt-0 border-t">
                                <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => field.onChange(undefined)}>
                                  Clear date
                                </Button>
                              </div>
                            )}
                          </PopoverContent>
                        </Popover>
                        <FormMessage />
                      </FormItem>
                    )} />
                  </div>
                </CardContent>
              </Card>

              {/* Strategy Mode */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Brain className="w-4 h-4 text-primary" />
                    Strategy Mode
                  </CardTitle>
                  <CardDescription className="text-xs">Select which trading strategy engine to backtest</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <FormField control={form.control} name="strategyMode" render={({ field }) => (
                    <FormItem>
                      <div className="grid grid-cols-2 gap-3">
                        {([
                          { value: "regime" as const, label: "Regime Classifier", desc: "3-state range/trend/no-trade with S/R rejection signals" },
                          { value: "rsi_bot" as const, label: "RSI cTrader Bot", desc: "RSI oversold/overbought entries with ATR stop loss" },
                        ]).map(({ value, label, desc }) => (
                          <div
                            key={value}
                            role="button"
                            tabIndex={0}
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); form.setValue("strategyMode", value, { shouldValidate: true, shouldDirty: true, shouldTouch: true }); }}
                            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); form.setValue("strategyMode", value, { shouldValidate: true, shouldDirty: true, shouldTouch: true }); }}}
                            className={`rounded-md border p-3 text-left transition-colors cursor-pointer select-none ${
                              field.value === value
                                ? "border-primary bg-primary/5 ring-1 ring-primary"
                                : "border-border hover:border-primary/40"
                            }`}
                            data-testid={`button-strategy-${value}`}
                          >
                            <div className="text-xs font-medium">{label}</div>
                            <div className="text-xs text-muted-foreground mt-0.5">{desc}</div>
                          </div>
                        ))}
                      </div>
                      <FormMessage />
                    </FormItem>
                  )} />

                  {values.strategyMode === "rsi_bot" && (
                    <div className="space-y-4 pt-2 border-t">
                      <div className="grid grid-cols-3 gap-4">
                        <FormField control={form.control} name="rsiPeriod" render={({ field }) => (
                          <FormItem>
                            <div className="flex items-center justify-between">
                              <FormLabel className="text-xs">RSI Period</FormLabel>
                              <span className="text-xs font-semibold text-primary">{values.rsiPeriod}</span>
                            </div>
                            <FormControl>
                              <Slider min={5} max={50} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-rsi-period" />
                            </FormControl>
                          </FormItem>
                        )} />
                        <FormField control={form.control} name="rsiOversold" render={({ field }) => (
                          <FormItem>
                            <div className="flex items-center justify-between">
                              <FormLabel className="text-xs">Oversold</FormLabel>
                              <span className="text-xs font-semibold text-green-500">&lt;{values.rsiOversold}</span>
                            </div>
                            <FormControl>
                              <Slider min={10} max={45} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-rsi-oversold" />
                            </FormControl>
                          </FormItem>
                        )} />
                        <FormField control={form.control} name="rsiOverbought" render={({ field }) => (
                          <FormItem>
                            <div className="flex items-center justify-between">
                              <FormLabel className="text-xs">Overbought</FormLabel>
                              <span className="text-xs font-semibold text-red-500">&gt;{values.rsiOverbought}</span>
                            </div>
                            <FormControl>
                              <Slider min={55} max={90} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-rsi-overbought" />
                            </FormControl>
                          </FormItem>
                        )} />
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <FormField control={form.control} name="rsiRewardRatio" render={({ field }) => (
                          <FormItem>
                            <div className="flex items-center justify-between">
                              <FormLabel className="text-xs">Take Profit R:R</FormLabel>
                              <span className="text-xs font-semibold text-primary">{values.rsiRewardRatio === 0 ? "RSI exit" : `${values.rsiRewardRatio}:1`}</span>
                            </div>
                            <FormControl>
                              <Slider min={0} max={10} step={0.5} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-rsi-reward-ratio" />
                            </FormControl>
                            <FormDescription className="text-xs">0 = close on opposite RSI signal (matches cTrader bot)</FormDescription>
                          </FormItem>
                        )} />
                        <FormField control={form.control} name="maxDailyLossUSD" render={({ field }) => (
                          <FormItem>
                            <div className="flex items-center justify-between">
                              <FormLabel className="text-xs">Max Daily Loss (USD)</FormLabel>
                              <span className="text-xs font-semibold text-red-500">${values.maxDailyLossUSD}</span>
                            </div>
                            <FormControl>
                              <Slider min={50} max={5000} step={50} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-max-daily-loss-usd" />
                            </FormControl>
                          </FormItem>
                        )} />
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Capital & Risk */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-primary" />
                    Capital & Risk
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  <FormField control={form.control} name="startingBalance" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>Starting Balance</FormLabel>
                        <span className="text-sm font-semibold text-primary">${values.startingBalance?.toLocaleString()}</span>
                      </div>
                      <FormControl>
                        <Slider min={500} max={100000} step={500} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-starting-balance" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="lotSize" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>Lot Size / Oz-equivalent</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.lotSize}</span>
                      </div>
                      <FormControl>
                        <Slider min={0.01} max={10} step={0.01} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-lot-size" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />

                  {values.strategyMode !== "rsi_bot" && (
                    <FormField control={form.control} name="rewardRatio" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>Reward : Risk Ratio</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.rewardRatio}:1</span>
                        </div>
                        <FormControl>
                          <Slider min={1} max={10} step={0.5} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-reward-ratio" />
                        </FormControl>
                        <FormDescription className="text-xs">Playbook default is 4:1</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )} />
                  )}

                  <div className="grid grid-cols-2 gap-4">
                    <FormField control={form.control} name="maxTradesPerDay" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>Max Trades/Day</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.maxTradesPerDay}</span>
                        </div>
                        <FormControl>
                          <Slider min={1} max={5} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-max-trades" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )} />

                    <FormField control={form.control} name="executionTimeframe" render={({ field }) => (
                      <FormItem>
                        <FormLabel>Execution Timeframe</FormLabel>
                        <Select value={field.value} onValueChange={field.onChange}>
                          <FormControl>
                            <SelectTrigger data-testid="select-execution-timeframe">
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="1h">H1 — Hourly (default)</SelectItem>
                            <SelectItem value="15min">M15 — 15 Minute</SelectItem>
                            <SelectItem value="1min">M1 — 1 Minute</SelectItem>
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">Lower TF = more precise entries. H4 always used for regime detection.</p>
                        <FormMessage />
                      </FormItem>
                    )} />

                    <FormField control={form.control} name="sessionMode" render={({ field }) => (
                      <FormItem>
                        <FormLabel>Session Filter</FormLabel>
                        <Select value={field.value} onValueChange={field.onChange}>
                          <FormControl>
                            <SelectTrigger data-testid="select-session-mode">
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="Asian">Asian Only (00-07 UTC)</SelectItem>
                            <SelectItem value="Asian+London">Asian + London (00-16 UTC)</SelectItem>
                            <SelectItem value="London">London Only (07-16 UTC)</SelectItem>
                            <SelectItem value="NewYork">New York Only (12-21 UTC)</SelectItem>
                            <SelectItem value="London+NewYork">London + New York (07-21 UTC)</SelectItem>
                            <SelectItem value="Asian+London+NewYork">All Major Sessions (00-21 UTC)</SelectItem>
                            <SelectItem value="All">All Sessions (24h)</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )} />

                    <FormField control={form.control} name="entryWindowBars" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>Entry Window (hours after open)</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.entryWindowBars === 0 ? 'Off' : `${values.entryWindowBars}h`}</span>
                        </div>
                        <FormControl>
                          <Slider min={0} max={6} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-entry-window" />
                        </FormControl>
                        <p className="text-xs text-muted-foreground">Only trade in the first N hours after session opens (0 = no limit)</p>
                        <FormMessage />
                      </FormItem>
                    )} />
                  </div>
                </CardContent>
              </Card>

              {/* ATR & Regime — regime mode only */}
              {values.strategyMode !== "rsi_bot" && <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Target className="w-4 h-4 text-primary" />
                    ATR & Regime Detection
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  <FormField control={form.control} name="atrPeriod" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>ATR Period</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.atrPeriod}</span>
                      </div>
                      <FormControl>
                        <Slider min={5} max={50} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-atr-period" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="atrStopMultiplier" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>ATR Stop Multiplier</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.atrStopMultiplier}x</span>
                      </div>
                      <FormControl>
                        <Slider min={0.5} max={4} step={0.1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-atr-multiplier" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="expansionThreshold" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>ATR Expansion Threshold</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.expansionThreshold}x</span>
                      </div>
                      <FormControl>
                        <Slider min={1.05} max={2} step={0.05} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-expansion-threshold" />
                      </FormControl>
                      <FormDescription className="text-xs">ATR vs avg — above this = trend regime</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="compressionThreshold" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>BB Compression Threshold</FormLabel>
                        <span className="text-sm font-semibold text-primary">{(values.compressionThreshold * 100).toFixed(1)}%</span>
                      </div>
                      <FormControl>
                        <Slider min={0.005} max={0.05} step={0.001} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-compression" />
                      </FormControl>
                      <FormDescription className="text-xs">Normalized BB width below this = compressed</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )} />
                </CardContent>
              </Card>}

              {/* Midpoint & Entry Validation — regime mode only */}
              {values.strategyMode !== "rsi_bot" && <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Shield className="w-4 h-4 text-primary" />
                    Midpoint & Entry Filters
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  <FormField control={form.control} name="midpointBandPct" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>Midpoint No-Trade Band</FormLabel>
                        <span className="text-sm font-semibold text-primary">{(values.midpointBandPct * 100).toFixed(0)}%</span>
                      </div>
                      <FormControl>
                        <Slider min={0.05} max={0.40} step={0.01} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-midpoint-band" />
                      </FormControl>
                      <FormDescription className="text-xs">% of range around midpoint where no trades taken</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="wickRatio" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>Wick/Body Rejection Ratio</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.wickRatio}x</span>
                      </div>
                      <FormControl>
                        <Slider min={0.3} max={5} step={0.1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-wick-ratio" />
                      </FormControl>
                      <FormDescription className="text-xs">Min wick-to-body ratio for valid rejection candle</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="retestBuffer" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>Retest Buffer (points)</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.retestBuffer}</span>
                      </div>
                      <FormControl>
                        <Slider min={0.5} max={50} step={0.5} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-retest-buffer" />
                      </FormControl>
                      <FormDescription className="text-xs">Buffer for near-level detection and acceptance</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="minRangeATR" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>Min Range Width (x ATR)</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.minRangeATR}x</span>
                      </div>
                      <FormControl>
                        <Slider min={0} max={10} step={0.5} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-min-range-atr" />
                      </FormControl>
                      <FormDescription className="text-xs">Skip ranges narrower than this multiple of H1 ATR</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="maxTrendATRRatio" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>Max Trend ATR Ratio</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.maxTrendATRRatio}x</span>
                      </div>
                      <FormControl>
                        <Slider min={1} max={20} step={0.5} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-max-trend-atr" />
                      </FormControl>
                      <FormDescription className="text-xs">Block trend entries when H4 ATR exceeds this multiple of average</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="rangeWidthBars" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>H4 Range Lookback Bars</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.rangeWidthBars}</span>
                      </div>
                      <FormControl>
                        <Slider min={5} max={30} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-range-width" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                </CardContent>
              </Card>}

              {/* News Blackout — regime mode only */}
              {values.strategyMode !== "rsi_bot" && <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-primary" />
                    News Event Blackout
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-4">
                  <FormField control={form.control} name="newsBeforeMin" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>Before Event (min)</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.newsBeforeMin}</span>
                      </div>
                      <FormControl>
                        <Slider min={0} max={180} step={15} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-news-before" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                  <FormField control={form.control} name="newsAfterMin" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel>After Event (min)</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.newsAfterMin}</span>
                      </div>
                      <FormControl>
                        <Slider min={0} max={180} step={15} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-news-after" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                </CardContent>
              </Card>}

              {/* Open Candle Analysis — regime mode only */}
              {values.strategyMode !== "rsi_bot" && <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-primary" />
                    Open Candle Analysis
                  </CardTitle>
                  <CardDescription className="text-xs">Gap detection and session opening range filters</CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <FormField control={form.control} name="gapFilterEnabled" render={({ field }) => (
                    <FormItem className="flex items-center justify-between rounded-md border p-3">
                      <div>
                        <FormLabel className="text-sm font-medium">Gap Filter</FormLabel>
                        <FormDescription className="text-xs">Skip entries after large open-vs-previous-close gaps</FormDescription>
                      </div>
                      <FormControl>
                        <input
                          type="checkbox"
                          checked={field.value}
                          onChange={(e) => field.onChange(e.target.checked)}
                          className="h-4 w-4 rounded border-gray-300 accent-primary"
                          data-testid="checkbox-gap-filter"
                        />
                      </FormControl>
                    </FormItem>
                  )} />

                  {values.gapFilterEnabled && (
                    <div className="grid grid-cols-2 gap-4 pl-2 border-l-2 border-primary/20">
                      <FormField control={form.control} name="gapThresholdAtr" render={({ field }) => (
                        <FormItem>
                          <div className="flex items-center justify-between">
                            <FormLabel>Gap Threshold (ATR x)</FormLabel>
                            <span className="text-sm font-semibold text-primary">{values.gapThresholdAtr}x</span>
                          </div>
                          <FormControl>
                            <Slider min={0.1} max={2} step={0.1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-gap-threshold" />
                          </FormControl>
                          <FormDescription className="text-xs">Gap size relative to ATR to trigger filter</FormDescription>
                          <FormMessage />
                        </FormItem>
                      )} />
                      <FormField control={form.control} name="gapCooldownBars" render={({ field }) => (
                        <FormItem>
                          <div className="flex items-center justify-between">
                            <FormLabel>Cooldown Bars</FormLabel>
                            <span className="text-sm font-semibold text-primary">{values.gapCooldownBars}</span>
                          </div>
                          <FormControl>
                            <Slider min={1} max={8} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-gap-cooldown" />
                          </FormControl>
                          <FormDescription className="text-xs">H1 bars to wait after a gap before trading</FormDescription>
                          <FormMessage />
                        </FormItem>
                      )} />
                    </div>
                  )}

                  <FormField control={form.control} name="sessionORBEnabled" render={({ field }) => (
                    <FormItem className="flex items-center justify-between rounded-md border p-3">
                      <div>
                        <FormLabel className="text-sm font-medium">Session Opening Range Bias</FormLabel>
                        <FormDescription className="text-xs">Only take trades aligned with the first candle direction of the session</FormDescription>
                      </div>
                      <FormControl>
                        <input
                          type="checkbox"
                          checked={field.value}
                          onChange={(e) => field.onChange(e.target.checked)}
                          className="h-4 w-4 rounded border-gray-300 accent-primary"
                          data-testid="checkbox-session-orb"
                        />
                      </FormControl>
                    </FormItem>
                  )} />
                </CardContent>
              </Card>}

              {/* Risk Controls */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Shield className="w-4 h-4 text-primary" />
                    Risk Controls
                  </CardTitle>
                  <CardDescription className="text-xs">Position sizing, drawdown limits, and loss management</CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">

                  <FormField control={form.control} name="trailingStopEnabled" render={({ field }) => (
                    <FormItem className="flex items-center justify-between rounded-md border p-3">
                      <div>
                        <FormLabel className="text-sm font-medium">Trailing Stop to Breakeven</FormLabel>
                        <FormDescription className="text-xs">Move stop to entry when trade reaches trigger R in profit</FormDescription>
                      </div>
                      <FormControl>
                        <input
                          type="checkbox"
                          checked={field.value}
                          onChange={(e) => field.onChange(e.target.checked)}
                          className="h-4 w-4 rounded border-gray-300 accent-primary"
                          data-testid="checkbox-trailing-stop"
                        />
                      </FormControl>
                    </FormItem>
                  )} />

                  {values.trailingStopEnabled && (
                    <FormField control={form.control} name="trailingStopTriggerR" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel className="text-sm">Trailing Trigger (R)</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.trailingStopTriggerR}R</span>
                        </div>
                        <FormControl>
                          <Slider min={0.5} max={5} step={0.25} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-trailing-trigger" />
                        </FormControl>
                        <FormDescription className="text-xs">Move stop to breakeven when unrealized profit reaches this R-multiple</FormDescription>
                      </FormItem>
                    )} />
                  )}

                  <FormField control={form.control} name="riskPerTradePct" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel className="text-sm">Risk Per Trade</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.riskPerTradePct}%</span>
                      </div>
                      <FormControl>
                        <Slider min={0.5} max={5} step={0.25} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-risk-per-trade" />
                      </FormControl>
                      <FormDescription className="text-xs">% of current balance risked per trade (position sizing)</FormDescription>
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="leverage" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel className="text-sm">Leverage</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.leverage}x</span>
                      </div>
                      <FormControl>
                        <Slider min={1} max={100} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-leverage" />
                      </FormControl>
                      <FormDescription className="text-xs">Multiplies position size (e.g., 10x turns 1.5% risk into 15% effective exposure)</FormDescription>
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="maxDrawdownPct" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel className="text-sm">Max Drawdown Circuit Breaker</FormLabel>
                        <span className="text-sm font-semibold text-destructive">{values.maxDrawdownPct}%</span>
                      </div>
                      <FormControl>
                        <Slider min={5} max={100} step={5} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-max-drawdown" />
                      </FormControl>
                      <FormDescription className="text-xs">Stop opening new trades when drawdown from peak exceeds this %</FormDescription>
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="maxDailyLossPct" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel className="text-sm">Max Daily Loss</FormLabel>
                        <span className="text-sm font-semibold text-destructive">{values.maxDailyLossPct}%</span>
                      </div>
                      <FormControl>
                        <Slider min={0.5} max={10} step={0.5} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-max-daily-loss" />
                      </FormControl>
                      <FormDescription className="text-xs">Stop trading for the day when realized loss reaches this % of starting balance</FormDescription>
                    </FormItem>
                  )} />

                  <div className="grid grid-cols-2 gap-3">
                    <FormField control={form.control} name="maxConsecutiveLosses" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel className="text-sm">Max Consec Losses</FormLabel>
                          <span className="text-sm font-semibold text-destructive">{values.maxConsecutiveLosses}</span>
                        </div>
                        <FormControl>
                          <Slider min={1} max={10} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-max-consec-losses" />
                        </FormControl>
                      </FormItem>
                    )} />

                    <FormField control={form.control} name="postLossCooldownBars" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel className="text-sm">Cooldown Bars</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.postLossCooldownBars}</span>
                        </div>
                        <FormControl>
                          <Slider min={0} max={10} step={1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-cooldown-bars" />
                        </FormControl>
                      </FormItem>
                    )} />
                  </div>
                  <FormDescription className="text-xs -mt-2">Pause entries for N bars after hitting consecutive loss limit</FormDescription>

                  <FormField control={form.control} name="reduceSizeAfterLoss" render={({ field }) => (
                    <FormItem className="flex items-center justify-between rounded-md border p-3">
                      <div>
                        <FormLabel className="text-sm font-medium">Reduce Size After Loss</FormLabel>
                        <FormDescription className="text-xs">Use reduced risk % on the trade following a loss</FormDescription>
                      </div>
                      <FormControl>
                        <input type="checkbox" checked={field.value} onChange={(e) => field.onChange(e.target.checked)} className="h-4 w-4 rounded border-gray-300 accent-primary" data-testid="checkbox-reduce-size" />
                      </FormControl>
                    </FormItem>
                  )} />

                  {values.reduceSizeAfterLoss && (
                    <FormField control={form.control} name="reducedRiskPerTradePct" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel className="text-sm">Reduced Risk %</FormLabel>
                          <span className="text-sm font-semibold text-amber-600">{values.reducedRiskPerTradePct}%</span>
                        </div>
                        <FormControl>
                          <Slider min={0.1} max={5} step={0.1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-reduced-risk" />
                        </FormControl>
                        <FormDescription className="text-xs">Risk % used on the first trade after a loss</FormDescription>
                      </FormItem>
                    )} />
                  )}

                  <FormField control={form.control} name="secondTradeRiskFactor" render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center justify-between">
                        <FormLabel className="text-sm">2nd Trade Risk Factor</FormLabel>
                        <span className="text-sm font-semibold text-primary">{values.secondTradeRiskFactor}x</span>
                      </div>
                      <FormControl>
                        <Slider min={0.1} max={1} step={0.05} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-second-trade-factor" />
                      </FormControl>
                      <FormDescription className="text-xs">Multiply risk by this on 2nd+ trade of the day</FormDescription>
                    </FormItem>
                  )} />

                  <FormField control={form.control} name="atrRiskScaleEnabled" render={({ field }) => (
                    <FormItem className="flex items-center justify-between rounded-md border p-3">
                      <div>
                        <FormLabel className="text-sm font-medium">ATR Risk Scaling</FormLabel>
                        <FormDescription className="text-xs">Reduce risk when ATR is elevated above threshold</FormDescription>
                      </div>
                      <FormControl>
                        <input type="checkbox" checked={field.value} onChange={(e) => field.onChange(e.target.checked)} className="h-4 w-4 rounded border-gray-300 accent-primary" data-testid="checkbox-atr-risk-scale" />
                      </FormControl>
                    </FormItem>
                  )} />

                  {values.atrRiskScaleEnabled && (
                    <div className="grid grid-cols-2 gap-3">
                      <FormField control={form.control} name="atrRiskScaleThreshold" render={({ field }) => (
                        <FormItem>
                          <div className="flex items-center justify-between">
                            <FormLabel className="text-sm">ATR Threshold</FormLabel>
                            <span className="text-sm font-semibold text-primary">{values.atrRiskScaleThreshold}x</span>
                          </div>
                          <FormControl>
                            <Slider min={1.05} max={3} step={0.05} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-atr-threshold" />
                          </FormControl>
                        </FormItem>
                      )} />

                      <FormField control={form.control} name="atrRiskScaleFactor" render={({ field }) => (
                        <FormItem>
                          <div className="flex items-center justify-between">
                            <FormLabel className="text-sm">Scale Factor</FormLabel>
                            <span className="text-sm font-semibold text-primary">{values.atrRiskScaleFactor}x</span>
                          </div>
                          <FormControl>
                            <Slider min={0.1} max={1} step={0.05} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-atr-scale-factor" />
                          </FormControl>
                        </FormItem>
                      )} />
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Target className="w-4 h-4" />
                    Trading Costs (cTrader Realism)
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-3 gap-3">
                    <FormField control={form.control} name="spreadPoints" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel className="text-sm">Spread</FormLabel>
                          <span className="text-sm font-semibold text-primary">${values.spreadPoints?.toFixed(2) ?? '0.30'}</span>
                        </div>
                        <FormControl>
                          <Slider min={0} max={5} step={0.05} value={[field.value ?? 0.3]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-spread" />
                        </FormControl>
                        <FormDescription className="text-xs">Bid/Ask spread in points</FormDescription>
                      </FormItem>
                    )} />

                    <FormField control={form.control} name="slippagePoints" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel className="text-sm">Slippage</FormLabel>
                          <span className="text-sm font-semibold text-primary">${values.slippagePoints?.toFixed(2) ?? '0.10'}</span>
                        </div>
                        <FormControl>
                          <Slider min={0} max={5} step={0.05} value={[field.value ?? 0.1]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-slippage" />
                        </FormControl>
                        <FormDescription className="text-xs">Execution slippage in points</FormDescription>
                      </FormItem>
                    )} />

                    <FormField control={form.control} name="commissionPerLot" render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel className="text-sm">Commission</FormLabel>
                          <span className="text-sm font-semibold text-primary">${values.commissionPerLot?.toFixed(0) ?? '0'}</span>
                        </div>
                        <FormControl>
                          <Slider min={0} max={50} step={1} value={[field.value ?? 0]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-commission" />
                        </FormControl>
                        <FormDescription className="text-xs">Per-lot commission ($)</FormDescription>
                      </FormItem>
                    )} />
                  </div>
                </CardContent>
              </Card>

              <Button
                type="submit"
                className="w-full"
                disabled={backtestMutation.isPending || !canRunBacktest}
                data-testid="button-submit-backtest"
                size="lg"
              >
                {backtestMutation.isPending ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Running Simulation...</>
                ) : (
                  <><FlaskConical className="w-4 h-4 mr-2" />Run Backtest{dataMode === "auto" ? " (Live Data)" : " (CSV Data)"}</>
                )}
              </Button>
            </form>
          </Form>
        </div>

        {/* Sidebar */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">
                {values.strategyMode === "rsi_bot" ? "RSI Bot Strategy Rules" : "v3 Regime Strategy Rules"}
              </CardTitle>
              <CardDescription className="text-xs">
                {values.strategyMode === "rsi_bot" ? "cTrader RSI Bot" : "Gold Regime Playbook"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {(values.strategyMode === "rsi_bot" ? [
                { icon: CheckCircle2, title: "RSI Oversold BUY", desc: `Enter long when RSI(${values.rsiPeriod}) < ${values.rsiOversold}` },
                { icon: CheckCircle2, title: "RSI Overbought SELL", desc: `Enter short when RSI(${values.rsiPeriod}) > ${values.rsiOverbought}` },
                { icon: Target, title: "ATR Stop Loss", desc: `Previous bar low/high ± ${values.atrStopMultiplier}x ATR` },
                { icon: Shield, title: "Take Profit", desc: values.rsiRewardRatio === 0 ? "Close on opposite RSI signal" : `${values.rsiRewardRatio}:1 reward ratio` },
                { icon: CheckCircle2, title: "Daily Loss Limit", desc: `$${values.maxDailyLossUSD} max daily loss` },
                { icon: Globe, title: "Session Filter", desc: "Configurable session hours" },
                { icon: CheckCircle2, title: "One Position", desc: "Only one open trade at a time" },
              ] : [
                { icon: CheckCircle2, title: "3-State Regime", desc: "Range / Trend / No-Trade classification" },
                { icon: Shield, title: "Midpoint Filter", desc: "No trades in H4 midpoint dead zone" },
                { icon: CheckCircle2, title: "Rejection Validation", desc: "Wick/body ratio required for range entries" },
                { icon: CheckCircle2, title: "Acceptance Confirmation", desc: "Breakout must hold on retest for trend" },
                { icon: Globe, title: "Session Filter", desc: "London + New York hours only" },
                { icon: Newspaper, title: "Event Blackout", desc: "Live economic calendar from Finnhub" },
                { icon: CheckCircle2, title: "Max 2 Trades/Day", desc: "Prevents overtrading" },
              ]).map(({ icon: Icon, title, desc }) => (
                <div key={title} className="flex items-start gap-2">
                  <Icon className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                  <div>
                    <div className="font-medium text-xs">{title}</div>
                    <div className="text-muted-foreground text-xs">{desc}</div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Brain className="w-4 h-4 text-primary" />
                AI Auto-Tune
              </CardTitle>
              <CardDescription className="text-xs">Let AI optimize parameters automatically</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Max Iterations</span>
                  <Input
                    type="number"
                    min={2}
                    max={25}
                    value={autoTuneMaxIter}
                    onChange={(e) => setAutoTuneMaxIter(parseInt(e.target.value) || 10)}
                    className="w-16 h-7 text-xs text-right"
                    data-testid="input-autotune-iterations"
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Target Return %</span>
                  <Input
                    type="number"
                    min={10}
                    max={500}
                    value={autoTuneTargetReturn}
                    onChange={(e) => setAutoTuneTargetReturn(parseInt(e.target.value) || 100)}
                    className="w-16 h-7 text-xs text-right"
                    data-testid="input-autotune-target"
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Max Drawdown %</span>
                  <Input
                    type="number"
                    min={5}
                    max={50}
                    value={autoTuneMaxDD}
                    onChange={(e) => setAutoTuneMaxDD(parseInt(e.target.value) || 25)}
                    className="w-16 h-7 text-xs text-right"
                    data-testid="input-autotune-maxdd"
                  />
                </div>
              </div>

              <Button
                type="button"
                className="w-full"
                onClick={() => autoTuneMutation.mutate()}
                disabled={autoTuneMutation.isPending || !hasCachedData}
                data-testid="button-autotune-start"
              >
                {autoTuneMutation.isPending ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Running ({autoTuneMaxIter} iterations)...</>
                ) : (
                  <><Zap className="w-4 h-4 mr-2" />Start Auto-Tune</>
                )}
              </Button>

              {!hasCachedData && (
                <p className="text-[10px] text-muted-foreground">Fetch or load market data first</p>
              )}

              {autoTuneMutation.isPending && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground pt-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>AI is optimizing... this may take 30-60 seconds</span>
                </div>
              )}

              {(() => {
                const displayIterations = autoTuneResult?.iterations ?? autoTuneStatus?.iterations ?? [];
                const displayStatus = autoTuneResult?.message ?? autoTuneStatus?.status ?? "";
                const isRunning = autoTuneStatus?.running ?? false;
                if (displayIterations.length === 0) return null;
                return (
                  <div className="space-y-2 pt-2 border-t">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">{displayStatus}</span>
                      {isRunning && autoTuneStatus && (
                        <Badge variant="outline" className="text-[10px]">
                          {autoTuneStatus.currentIteration}/{autoTuneStatus.maxIterations}
                        </Badge>
                      )}
                    </div>
                    {isRunning && autoTuneStatus && (
                      <Progress
                        value={(autoTuneStatus.currentIteration / autoTuneStatus.maxIterations) * 100}
                        className="h-1.5"
                        data-testid="progress-autotune"
                      />
                    )}
                    <div className="max-h-48 overflow-y-auto space-y-1">
                      {displayIterations.map((iter) => {
                        const bestRDR = Math.max(...displayIterations.map(i => i.stats.returnDDRatio));
                        const isBest = iter.stats.returnDDRatio === bestRDR;
                        return (
                          <div
                            key={iter.iteration}
                            className={`text-[10px] p-1.5 rounded ${isBest ? "bg-emerald-500/10 border border-emerald-500/30" : "bg-muted/30"}`}
                            data-testid={`text-autotune-iter-${iter.iteration}`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-medium">
                                #{iter.iteration} {isBest && "★"}
                              </span>
                              <span className="font-mono">
                                {iter.stats.returnPct}% / {iter.stats.maxDrawdownPct}% DD
                              </span>
                            </div>
                            <div className="text-muted-foreground">
                              {iter.stats.totalTrades}t {iter.stats.winRate}%WR PF{iter.stats.profitFactor} R/DD:{iter.stats.returnDDRatio}
                            </div>
                            {iter.changes.length > 0 && iter.iteration > 0 && (
                              <div className="text-muted-foreground mt-0.5 truncate" title={iter.changes.join("; ")}>
                                {iter.changes[0]}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {!isRunning && !autoTuneMutation.isPending && displayIterations.length > 1 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="w-full"
                        onClick={() => {
                          const best = displayIterations.reduce((a, b) =>
                            a.stats.returnDDRatio > b.stats.returnDDRatio ? a : b
                          );
                          const { startDate, endDate, ...bestParams } = best.config as any;
                          form.reset({ ...form.getValues(), ...bestParams });
                          toast({ title: "Best config applied", description: `Iteration #${best.iteration} — ${best.stats.returnPct}% return, ${best.stats.maxDrawdownPct}% DD` });
                        }}
                        data-testid="button-apply-best-config"
                      >
                        <Target className="w-4 h-4 mr-2" />
                        Apply Best Config
                      </Button>
                    )}
                  </div>
                );
              })()}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Current Config</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2 text-xs">
                {[
                  ["Balance", `$${values.startingBalance?.toLocaleString()}`],
                  ["Lot Size", `${values.lotSize}`],
                  ["R:R ratio", `${values.rewardRatio}:1`],
                  ["ATR period", `${values.atrPeriod}`],
                  ["ATR SL mult", `${values.atrStopMultiplier}x`],
                  ["Expansion", `${values.expansionThreshold}x`],
                  ["Midpoint band", `${(values.midpointBandPct * 100).toFixed(0)}%`],
                  ["Wick ratio", `${values.wickRatio}x`],
                  ["Exec TF", `${values.executionTimeframe ?? "1h"}`],
                  ["Session", `${values.sessionMode}`],
                  ["Max/day", `${values.maxTradesPerDay}`],
                  ["Risk/trade", `${values.riskPerTradePct}%`],
                  ["Leverage", `${values.leverage}x`],
                  ["Max DD", `${values.maxDrawdownPct}%`],
                  ["Daily loss cap", `${values.maxDailyLossPct}%`],
                  ["Consec loss limit", `${values.maxConsecutiveLosses}`],
                  ["2nd trade factor", `${values.secondTradeRiskFactor}x`],
                  ["Spread", `$${values.spreadPoints?.toFixed(2) ?? '0.30'}`],
                  ["Slippage", `$${values.slippagePoints?.toFixed(2) ?? '0.10'}`],
                  ["Commission/lot", `$${values.commissionPerLot ?? 0}`],
                  ["Data source", dataMode === "auto" ? "Live API" : "CSV Upload"],
                ].map(([label, val]) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">{label}</span>
                    <span className="font-mono font-medium">{val}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
