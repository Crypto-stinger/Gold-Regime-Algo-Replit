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
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { backtestConfigSchema, type BacktestConfig, type BacktestResult } from "@shared/schema";
import { FlaskConical, Loader2, TrendingUp, BarChart3, Target, AlertCircle, CheckCircle2 } from "lucide-react";

export default function BacktestPage() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const form = useForm<BacktestConfig>({
    resolver: zodResolver(backtestConfigSchema),
    defaultValues: {
      startingBalance: 1500,
      rewardRatio: 4,
      atrPeriod: 14,
      atrMultiplier: 1.5,
      regimeThreshold: 1.2,
      riskPercent: 1,
      fromDate: "2023-01-01",
      toDate: "2024-12-31",
    },
  });

  const mutation = useMutation<BacktestResult, Error, BacktestConfig>({
    mutationFn: async (config) => {
      const res = await apiRequest("POST", "/api/backtest", config);
      return res.json();
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/backtests"] });
      queryClient.setQueryData(["/api/backtest", result.id], result);
      toast({
        title: "Backtest complete",
        description: `${result.stats.totalTrades} trades — ${result.stats.winRate}% win rate`,
      });
      navigate("/");
    },
    onError: (err) => {
      toast({ title: "Backtest failed", description: err.message, variant: "destructive" });
    },
  });

  const onSubmit = (config: BacktestConfig) => mutation.mutate(config);

  const values = form.watch();

  return (
    <div className="flex flex-col h-full overflow-auto">
      <div className="p-6 border-b bg-background/80 backdrop-blur-sm sticky top-0 z-10">
        <h1 className="text-xl font-semibold" data-testid="heading-backtest">Configure Backtest</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Set strategy parameters and run a historical simulation on XAUUSD
        </p>
      </div>

      <div className="p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Config Form */}
        <div className="lg:col-span-2">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
              {/* Date Range */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-primary" />
                    Date Range
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="fromDate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>From Date</FormLabel>
                        <FormControl>
                          <Input type="date" {...field} data-testid="input-from-date" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="toDate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>To Date</FormLabel>
                        <FormControl>
                          <Input type="date" {...field} data-testid="input-to-date" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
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
                  <FormField
                    control={form.control}
                    name="startingBalance"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>Starting Balance</FormLabel>
                          <span className="text-sm font-semibold text-primary">${values.startingBalance?.toLocaleString()}</span>
                        </div>
                        <FormControl>
                          <Slider
                            min={500}
                            max={100000}
                            step={500}
                            value={[field.value]}
                            onValueChange={([v]) => field.onChange(v)}
                            data-testid="slider-starting-balance"
                          />
                        </FormControl>
                        <FormDescription>Initial account capital in USD</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="riskPercent"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>Risk Per Trade</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.riskPercent}%</span>
                        </div>
                        <FormControl>
                          <Slider
                            min={0.1}
                            max={5}
                            step={0.1}
                            value={[field.value]}
                            onValueChange={([v]) => field.onChange(v)}
                            data-testid="slider-risk-percent"
                          />
                        </FormControl>
                        <FormDescription>Percentage of balance risked per trade</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="rewardRatio"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>Reward : Risk Ratio</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.rewardRatio}:1</span>
                        </div>
                        <FormControl>
                          <Slider
                            min={1}
                            max={10}
                            step={0.5}
                            value={[field.value]}
                            onValueChange={([v]) => field.onChange(v)}
                            data-testid="slider-reward-ratio"
                          />
                        </FormControl>
                        <FormDescription>Playbook default is 4:1</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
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
                  <FormField
                    control={form.control}
                    name="atrPeriod"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>ATR Period</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.atrPeriod}</span>
                        </div>
                        <FormControl>
                          <Slider
                            min={5}
                            max={50}
                            step={1}
                            value={[field.value]}
                            onValueChange={([v]) => field.onChange(v)}
                            data-testid="slider-atr-period"
                          />
                        </FormControl>
                        <FormDescription>H4 ATR period for regime & H1 for stop sizing</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="atrMultiplier"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>ATR Stop Multiplier</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.atrMultiplier}×</span>
                        </div>
                        <FormControl>
                          <Slider
                            min={0.5}
                            max={4}
                            step={0.1}
                            value={[field.value]}
                            onValueChange={([v]) => field.onChange(v)}
                            data-testid="slider-atr-multiplier"
                          />
                        </FormControl>
                        <FormDescription>Stop loss = ATR × multiplier</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="regimeThreshold"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel>Regime Threshold</FormLabel>
                          <span className="text-sm font-semibold text-primary">{values.regimeThreshold}×</span>
                        </div>
                        <FormControl>
                          <Slider
                            min={1.05}
                            max={1.8}
                            step={0.05}
                            value={[field.value]}
                            onValueChange={([v]) => field.onChange(v)}
                            data-testid="slider-regime-threshold"
                          />
                        </FormControl>
                        <FormDescription>ATR vs avg ATR — above this = trend regime</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </CardContent>
              </Card>

              <Button
                type="submit"
                className="w-full"
                disabled={mutation.isPending}
                data-testid="button-submit-backtest"
                size="lg"
              >
                {mutation.isPending ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Running Simulation…
                  </>
                ) : (
                  <>
                    <FlaskConical className="w-4 h-4 mr-2" />
                    Run Backtest
                  </>
                )}
              </Button>
            </form>
          </Form>
        </div>

        {/* Summary Sidebar */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Strategy Summary</CardTitle>
              <CardDescription className="text-xs">Gold Regime Playbook v1</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-xs">H4 Regime Detection</div>
                  <div className="text-muted-foreground text-xs">ATR-based trend vs range classification</div>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-xs">H1 Execution</div>
                  <div className="text-muted-foreground text-xs">Breakouts in trend, mean-reversion in range</div>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-xs">ATR Stop Logic</div>
                  <div className="text-muted-foreground text-xs">Dynamic stops scaled to volatility</div>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-xs">4:1 Reward Ratio</div>
                  <div className="text-muted-foreground text-xs">High R:R for positive expectancy</div>
                </div>
              </div>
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
                  ["Risk/trade", `${values.riskPercent}%`],
                  ["R:R ratio", `${values.rewardRatio}:1`],
                  ["ATR period", `${values.atrPeriod}`],
                  ["ATR SL mult", `${values.atrMultiplier}×`],
                  ["Regime thr.", `${values.regimeThreshold}×`],
                  ["Period", `${values.fromDate} → ${values.toDate}`],
                ].map(([label, val]) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">{label}</span>
                    <span className="font-mono font-medium">{val}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="border-amber-500/20 bg-amber-50/40 dark:bg-amber-900/10">
            <CardContent className="pt-4 pb-4">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  Simulated data is generated to match gold's statistical properties. Results are for research purposes only — not financial advice.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
