import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { parseCSV, readFileAsText } from "@/lib/csv-parser";
import { backtestConfigSchema, type BacktestConfig, type BacktestResult, type Candle } from "@shared/schema";
import { FlaskConical, Loader2, TrendingUp, BarChart3, Target, AlertCircle, Upload, FileCheck, CheckCircle2, Shield } from "lucide-react";

export default function BacktestPage() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [useRealData, setUseRealData] = useState(false);
  const [h1Data, setH1Data] = useState<Candle[] | null>(null);
  const [h4Data, setH4Data] = useState<Candle[] | null>(null);
  const [dailyData, setDailyData] = useState<Candle[] | null>(null);
  const [eventsData, setEventsData] = useState<{ timestamp: string }[] | null>(null);
  const [h1Name, setH1Name] = useState("");
  const [h4Name, setH4Name] = useState("");
  const [dailyName, setDailyName] = useState("");
  const [eventsName, setEventsName] = useState("");

  const form = useForm<BacktestConfig>({
    resolver: zodResolver(backtestConfigSchema),
    defaultValues: {
      startingBalance: 1500,
      lotSize: 1,
      atrPeriod: 14,
      atrStopMultiplier: 2.0,
      rewardRatio: 4.0,
      compressionThreshold: 0.012,
      expansionThreshold: 1.2,
      rangeWidthBars: 12,
      midpointBandPct: 0.15,
      retestBuffer: 2.0,
      wickRatio: 1.2,
      sessionMode: "London+NewYork",
      maxTradesPerDay: 1,
      newsBeforeMin: 60,
      newsAfterMin: 60,
    },
  });

  const handleFileUpload = async (
    file: File,
    setter: (data: Candle[]) => void,
    nameSetter: (name: string) => void,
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
      nameSetter(file.name);
      toast({ title: `${label} loaded`, description: `${candles.length} candles parsed` });
    } catch (err: any) {
      toast({ title: `Error loading ${label}`, description: err.message, variant: "destructive" });
    }
  };

  const handleEventsUpload = async (file: File) => {
    try {
      const text = await readFileAsText(file);
      const lines = text.trim().split("\n");
      const events: { timestamp: string }[] = [];
      for (let i = 1; i < lines.length; i++) {
        const ts = lines[i].split(",")[0]?.trim();
        if (ts) {
          const d = new Date(ts);
          if (!isNaN(d.getTime())) events.push({ timestamp: d.toISOString() });
        }
      }
      setEventsData(events);
      setEventsName(file.name);
      toast({ title: "Events loaded", description: `${events.length} events parsed` });
    } catch (err: any) {
      toast({ title: "Error loading events", description: err.message, variant: "destructive" });
    }
  };

  const mutation = useMutation<BacktestResult, Error, BacktestConfig>({
    mutationFn: async (config) => {
      const payload: any = { config };
      if (useRealData && h1Data && h4Data && dailyData) {
        payload.data = {
          h1: h1Data,
          h4: h4Data,
          daily: dailyData,
          events: eventsData ?? undefined,
        };
      }
      const res = await apiRequest("POST", "/api/backtest", payload);
      return res.json();
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/backtests"] });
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
    if (useRealData && (!h1Data || !h4Data || !dailyData)) {
      toast({ title: "Missing data", description: "Upload H1, H4, and Daily CSV files", variant: "destructive" });
      return;
    }
    mutation.mutate(config);
  };

  const values = form.watch();
  const realDataReady = h1Data && h4Data && dailyData;

  return (
    <div className="flex flex-col h-full overflow-auto">
      <div className="p-6 border-b bg-background/80 backdrop-blur-sm sticky top-0 z-10">
        <h1 className="text-xl font-semibold" data-testid="heading-backtest">Configure Backtest v2</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Regime-based XAUUSD strategy with midpoint filter, rejection validation, and acceptance confirmation
        </p>
      </div>

      <div className="p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">

              {/* Data Source */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Upload className="w-4 h-4 text-primary" />
                    Data Source
                  </CardTitle>
                  <CardDescription className="text-xs">Upload real OHLC data or use synthetic for testing</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center gap-3">
                    <Switch
                      checked={useRealData}
                      onCheckedChange={setUseRealData}
                      data-testid="switch-use-real-data"
                    />
                    <Label className="text-sm">
                      {useRealData ? "Using uploaded real data" : "Using synthetic data (for UI testing only)"}
                    </Label>
                    {useRealData && (
                      <Badge variant="outline" className="text-xs border-emerald-500/40 text-emerald-600 dark:text-emerald-400 ml-auto">
                        Real Data Mode
                      </Badge>
                    )}
                  </div>

                  {useRealData && (
                    <div className="space-y-3">
                      <p className="text-xs text-muted-foreground">
                        CSV format: timestamp, open, high, low, close (optional volume)
                      </p>

                      {[
                        { label: "H1 Data", data: h1Data, name: h1Name, setter: setH1Data, nameSetter: setH1Name, required: true },
                        { label: "H4 Data", data: h4Data, name: h4Name, setter: setH4Data, nameSetter: setH4Name, required: true },
                        { label: "Daily Data", data: dailyData, name: dailyName, setter: setDailyData, nameSetter: setDailyName, required: true },
                      ].map(({ label, data, name, setter, nameSetter, required }) => (
                        <div key={label} className="flex items-center gap-3">
                          <Label className="text-xs w-20 shrink-0">{label}{required && " *"}</Label>
                          <Input
                            type="file"
                            accept=".csv"
                            className="text-xs"
                            data-testid={`input-upload-${label.toLowerCase().replace(/\s/g, "-")}`}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleFileUpload(f, setter, nameSetter, label);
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

                      <div className="flex items-center gap-3">
                        <Label className="text-xs w-20 shrink-0">Events</Label>
                        <Input
                          type="file"
                          accept=".csv,.json"
                          className="text-xs"
                          data-testid="input-upload-events"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleEventsUpload(f);
                          }}
                        />
                        {eventsData && (
                          <Badge variant="outline" className="text-xs shrink-0 border-amber-500/40 text-amber-600 dark:text-amber-400">
                            <FileCheck className="w-3 h-3 mr-1" />
                            {eventsData.length} events
                          </Badge>
                        )}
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
                            <SelectItem value="London+NewYork">London + New York</SelectItem>
                            <SelectItem value="London">London Only</SelectItem>
                            <SelectItem value="NewYork">New York Only</SelectItem>
                            <SelectItem value="All">All Sessions</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )} />
                  </div>
                </CardContent>
              </Card>

              {/* ATR & Regime */}
              <Card>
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
              </Card>

              {/* Midpoint & Entry Validation */}
              <Card>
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
                        <Slider min={0.5} max={4} step={0.1} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-wick-ratio" />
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
                        <Slider min={0.5} max={10} step={0.5} value={[field.value]} onValueChange={([v]) => field.onChange(v)} data-testid="slider-retest-buffer" />
                      </FormControl>
                      <FormDescription className="text-xs">Buffer for near-level detection and acceptance</FormDescription>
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
              </Card>

              {/* News Blackout */}
              <Card>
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
              </Card>

              <Button
                type="submit"
                className="w-full"
                disabled={mutation.isPending || (useRealData && !realDataReady)}
                data-testid="button-submit-backtest"
                size="lg"
              >
                {mutation.isPending ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Running Simulation...</>
                ) : (
                  <><FlaskConical className="w-4 h-4 mr-2" />Run Backtest</>
                )}
              </Button>
            </form>
          </Form>
        </div>

        {/* Sidebar */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">v2 Strategy Rules</CardTitle>
              <CardDescription className="text-xs">Gold Regime Playbook</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {[
                { icon: CheckCircle2, title: "3-State Regime", desc: "Range / Trend / No-Trade classification" },
                { icon: Shield, title: "Midpoint Filter", desc: "No trades in H4 midpoint dead zone" },
                { icon: CheckCircle2, title: "Rejection Validation", desc: "Wick/body ratio required for range entries" },
                { icon: CheckCircle2, title: "Acceptance Confirmation", desc: "Breakout must hold on retest for trend" },
                { icon: CheckCircle2, title: "Session Filter", desc: "London + New York hours only" },
                { icon: AlertCircle, title: "Event Blackout", desc: "Suppress entries around news events" },
                { icon: CheckCircle2, title: "Max 1 Trade/Day", desc: "Prevents overtrading" },
              ].map(({ icon: Icon, title, desc }) => (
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
                  ["Session", `${values.sessionMode}`],
                  ["Max/day", `${values.maxTradesPerDay}`],
                  ["Data source", useRealData ? "Real CSV" : "Synthetic"],
                ].map(([label, val]) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">{label}</span>
                    <span className="font-mono font-medium">{val}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {useRealData && !realDataReady && (
            <Card className="border-amber-500/20 bg-amber-50/40 dark:bg-amber-900/10">
              <CardContent className="pt-4 pb-4">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Upload H1, H4, and Daily CSV files to enable the backtest button.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
