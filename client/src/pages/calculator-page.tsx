import { useState, useCallback, useEffect } from "react";
import { PageGuide } from "@/components/page-guide";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Calculator, Info, AlertTriangle, ChevronDown, Copy, Zap, BarChart3, Settings } from "lucide-react";
import { TradeChartCalculator } from "@/components/trade-chart-calculator";
import { PnLCurveChart } from "@/components/pnl-curve-chart";
import { apiRequest } from "@/lib/queryClient";
import { useQuery } from "@tanstack/react-query";

interface CalcResult {
  recommendedLots: number;
  dollarRisk: number;
  stopDistanceUSD: number;
  marginUsed: number;
  freeMarginPost: number | null;
  entryPrice: number;
  stopPrice: number;
  takeProfitPrice: number;
  rewardRatio: number;
  pipValue: number;
  tickValue: number;
  pricePrecision: number;
  lotStep: number;
  costAdjustedEntry: number;
  costAdjustedExit: number;
  breakevenPrice: number;
  rMultipleAtTP: number;
  plot: Array<{ price: number; pnl: number }>;
  warnings: string[];
  errors: string[];
  calcId: string;
  costs: { spread: number; slippage: number; commissionPerLot: number };
}

interface Preset {
  id: string;
  name: string;
  description: string;
  inputs: Partial<CalcInput>;
}

interface CalcInput {
  balance: number;
  riskPct: number;
  side: "buy" | "sell";
  entryPrice: number;
  stopPrice: number;
  rewardRatio: number;
  symbol: string;
  leverage: number;
  costs: { spread: number; slippage: number; commissionPerLot: number };
}

function defaultInput(): CalcInput {
  return {
    balance: 100000,
    riskPct: 0.5,
    side: "buy",
    entryPrice: 3000.0,
    stopPrice: 2975.0,
    rewardRatio: 3.0,
    symbol: "XAUUSD",
    leverage: 100,
    costs: { spread: 0.30, slippage: 0.10, commissionPerLot: 0.0 },
  };
}

export default function CalculatorPage() {
  const [input, setInput] = useState<CalcInput>(defaultInput());
  const [result, setResult] = useState<CalcResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [lastPlan, setLastPlan] = useState<any>(null);

  // Fetch presets from API
  const { data: presetsData } = useQuery({
    queryKey: ["/api/xau-calc/presets"],
    queryFn: () => apiRequest("GET", "/api/xau-calc/presets").then(r => r.json()),
  });

  const presets: Preset[] = presetsData?.presets || [];

  // Fetch live meta if connected
  const { data: liveMeta } = useQuery({
    queryKey: ["/api/xau-calc/meta"],
    queryFn: () => apiRequest("GET", "/api/xau-calc/meta").then(r => r.json()),
    refetchInterval: 30000,
  });

  // Auto-calc when inputs change (debounced)
  const runCalc = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest("POST", "/api/xau-calc", input);
      const data = await res.json();
      setResult(data);
    } catch (err: any) {
      console.error("Calc error:", err);
    } finally {
      setLoading(false);
    }
  }, [input]);

  useEffect(() => {
    const timer = setTimeout(runCalc, 300);
    return () => clearTimeout(timer);
  }, [runCalc]);

  const updateInput = (changes: Partial<CalcInput>) => {
    setInput((prev) => ({ ...prev, ...changes }));
  };

  const applyPreset = (preset: Preset) => {
    setInput((prev) => ({ ...prev, ...preset.inputs }));
    setShowPresets(false);
  };

  const copyCalcId = () => {
    if (result?.calcId) navigator.clipboard.writeText(result.calcId);
  };

  const isLong = input.side === "buy";

  return (
    <div className="space-y-6 p-4 max-w-7xl mx-auto">
      <PageGuide
        title="FTMO XAUUSD Calculator"
        summary="Precise lot-sizing and P&L calculator for XAUUSD prop-firm trading. Enriches with live cTrader metadata when connected. Every calculation is logged with a calcId for audit."
        steps={[
          { title: "Set your plan", description: "Enter balance, entry, stop, and risk%. Or pick a preset scenario." },
          { title: "Check the math", description: "Lots, dollar risk, margin, breakeven, and R-multiples update live." },
          { title: "Review P&L curve", description: "Visual curve shows profit/loss at every price level including costs." },
          { title: "Log calcId with trade", description: "Copy the calcId and paste into your trade note for line-by-line audit." },
        ]}
      />

      {/* Live Meta Banner */}
      {liveMeta?.connected && (
        <Card className="border-green-600/30 bg-green-500/5">
          <CardContent className="py-3 flex flex-wrap gap-4 text-sm">
            <span className="text-green-400 flex items-center gap-1">
              <Zap className="h-4 w-4" /> Live cTrader connected
            </span>
            {liveMeta.balance !== null && (
              <span className="text-muted-foreground">
                Balance: <strong className="text-foreground">${liveMeta.balance.toFixed(2)}</strong>
              </span>
            )}
            {liveMeta.bid !== null && liveMeta.ask !== null && (
              <span className="text-muted-foreground">
                Bid: <strong className="text-foreground">${liveMeta.bid.toFixed(2)}</strong>
                {" "}Ask: <strong className="text-foreground">${liveMeta.ask.toFixed(2)}</strong>
                {" "}Spread: <strong className="text-foreground">${liveMeta.spread?.toFixed(2)}</strong>
              </span>
            )}
            <span className="text-muted-foreground text-xs">
              Account: {liveMeta.accountId}
            </span>
          </CardContent>
        </Card>
      )}

      {/* Preset Selector */}
      <div className="relative">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowPresets(!showPresets)}
          className="gap-1"
          data-testid="calc-preset-toggle"
        >
          <ChevronDown className="h-3.5 w-3.5" />
          Scenario Presets
        </Button>
        {showPresets && (
          <Card className="absolute z-20 mt-1 w-full max-w-md border border-border shadow-lg">
            <CardContent className="py-3 space-y-2">
              {presets.map((p) => (
                <button
                  key={p.id}
                  onClick={() => applyPreset(p)}
                  className="w-full text-left px-3 py-2 rounded hover:bg-muted transition-colors"
                  data-testid={`calc-preset-${p.id}`}
                >
                  <div className="font-medium text-sm">{p.name}</div>
                  <div className="text-xs text-muted-foreground">{p.description}</div>
                </button>
              ))}
              {presets.length === 0 && (
                <div className="text-xs text-muted-foreground px-3">Loading presets...</div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <Tabs defaultValue="api" className="space-y-4">
        <TabsList>
          <TabsTrigger value="api" className="gap-1"><Calculator className="h-3.5 w-3.5" /> API Calculator</TabsTrigger>
          <TabsTrigger value="visual" className="gap-1"><BarChart3 className="h-3.5 w-3.5" /> Visual Chart</TabsTrigger>
        </TabsList>

        <TabsContent value="api" className="space-y-4">
          {/* Input Panel */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <Settings className="h-4 w-4" />
                Trade Parameters
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-2">
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Balance ($)</label>
                  <input
                    type="number"
                    value={input.balance}
                    onChange={(e) => updateInput({ balance: Number(e.target.value) })}
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-balance"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Risk %</label>
                  <input
                    type="number"
                    step={0.05}
                    value={input.riskPct}
                    onChange={(e) => updateInput({ riskPct: Number(e.target.value) })}
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-risk"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Side</label>
                  <select
                    value={input.side}
                    onChange={(e) => updateInput({ side: e.target.value as "buy" | "sell" })}
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-side"
                  >
                    <option value="buy">Buy (Long)</option>
                    <option value="sell">Sell (Short)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Entry ($)</label>
                  <input
                    type="number"
                    step={0.01}
                    value={input.entryPrice}
                    onChange={(e) => updateInput({ entryPrice: Number(e.target.value) })}
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-entry"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Stop ($)</label>
                  <input
                    type="number"
                    step={0.01}
                    value={input.stopPrice}
                    onChange={(e) => updateInput({ stopPrice: Number(e.target.value) })}
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-sl"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Reward Ratio</label>
                  <input
                    type="number"
                    step={0.1}
                    value={input.rewardRatio}
                    onChange={(e) => updateInput({ rewardRatio: Number(e.target.value) })}
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-rr"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Leverage</label>
                  <input
                    type="number"
                    value={input.leverage}
                    onChange={(e) => updateInput({ leverage: Number(e.target.value) })}
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-leverage"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Spread ($)</label>
                  <input
                    type="number"
                    step={0.01}
                    value={input.costs.spread}
                    onChange={(e) =>
                      updateInput({
                        costs: { ...input.costs, spread: Number(e.target.value) },
                      })
                    }
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-spread"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Slippage ($)</label>
                  <input
                    type="number"
                    step={0.01}
                    value={input.costs.slippage}
                    onChange={(e) =>
                      updateInput({
                        costs: { ...input.costs, slippage: Number(e.target.value) },
                      })
                    }
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-slippage"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Commission / lot ($)</label>
                  <input
                    type="number"
                    step={0.01}
                    value={input.costs.commissionPerLot}
                    onChange={(e) =>
                      updateInput({
                        costs: { ...input.costs, commissionPerLot: Number(e.target.value) },
                      })
                    }
                    className="w-full bg-muted border rounded px-2 py-1 text-sm"
                    data-testid="calc-commission"
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Result Panel */}
          {result && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Metrics */}
              <Card className={result.errors.length > 0 ? "border-red-600/50" : "border-green-600/50"}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm">Calculation Result</CardTitle>
                    {result.errors.length === 0 ? (
                      <Badge className="bg-green-500/20 text-green-400 border-green-500/30">PASS</Badge>
                    ) : (
                      <Badge className="bg-red-500/20 text-red-400 border-red-500/30">BLOCKED</Badge>
                    )}
                  </div>
                  {result.calcId && (
                    <div className="text-[10px] text-muted-foreground flex items-center gap-1 mt-1">
                      calcId: <code className="text-xs">{result.calcId}</code>
                      <Button variant="ghost" size="sm" className="h-5 px-1 py-0 text-[10px]" onClick={copyCalcId}>
                        <Copy className="h-3 w-3" />
                      </Button>
                    </div>
                  )}
                </CardHeader>
                <CardContent className="space-y-3">
                  {result.errors.length > 0 && (
                    <div className="space-y-1">
                      {result.errors.map((e, i) => (
                        <div key={i} className="text-xs text-red-400 flex items-start gap-1">
                          <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" /> {e}
                        </div>
                      ))}
                    </div>
                  )}

                  {result.warnings.length > 0 && (
                    <div className="space-y-1">
                      {result.warnings.map((w, i) => (
                        <div key={i} className="text-xs text-yellow-400 flex items-start gap-1">
                          <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" /> {w}
                        </div>
                      ))}
                    </div>
                  )}

                  {result.errors.length === 0 && (
                    <>
                      <div className="grid grid-cols-2 gap-2 text-sm">
                        <div className="space-y-1">
                          <div className="text-xs text-muted-foreground">Recommended Lots</div>
                          <div className="text-lg font-bold text-primary">{result.recommendedLots.toFixed(2)}</div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs text-muted-foreground">Dollar Risk</div>
                          <div className="text-lg font-bold text-red-400">${result.dollarRisk.toFixed(2)}</div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs text-muted-foreground">Stop Distance</div>
                          <div className="font-mono">${result.stopDistanceUSD.toFixed(2)}</div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs text-muted-foreground">Margin Used</div>
                          <div className="font-mono">${result.marginUsed.toFixed(2)}</div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs text-muted-foreground">Take Profit</div>
                          <div className="font-mono">${result.takeProfitPrice.toFixed(2)}</div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs text-muted-foreground">Reward Ratio</div>
                          <div className={`font-bold ${result.rewardRatio >= 3 ? "text-green-400" : "text-yellow-400"}`}>
                            {result.rewardRatio.toFixed(2)}:1
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs text-muted-foreground">Breakeven</div>
                          <div className="font-mono">${result.breakevenPrice.toFixed(2)}</div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs text-muted-foreground">R at TP</div>
                          <div className="font-mono">{result.rMultipleAtTP.toFixed(2)}R</div>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-border/50 space-y-1 text-xs text-muted-foreground">
                        <div className="flex justify-between">
                          <span>Cost-adjusted entry</span>
                          <span>${result.costAdjustedEntry.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Cost-adjusted exit</span>
                          <span>${result.costAdjustedExit.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Pip value (per lot)</span>
                          <span>${result.pipValue.toFixed(0)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Tick value</span>
                          <span>${result.tickValue.toFixed(2)}</span>
                        </div>
                        {result.freeMarginPost !== null && (
                          <div className="flex justify-between">
                            <span>Free margin post-trade</span>
                            <span className={result.freeMarginPost < 0 ? "text-red-400" : ""}>
                              ${result.freeMarginPost.toFixed(2)}
                            </span>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              {/* P&L Curve */}
              {result.errors.length === 0 && result.plot.length > 0 && (
                <PnLCurveChart
                  plot={result.plot}
                  entryPrice={result.entryPrice}
                  stopPrice={result.stopPrice}
                  takeProfitPrice={result.takeProfitPrice}
                  breakevenPrice={result.breakevenPrice}
                  dollarRisk={result.dollarRisk}
                />
              )}
            </div>
          )}

          {loading && (
            <div className="flex items-center justify-center py-8 text-muted-foreground text-sm">
              Calculating...
            </div>
          )}
        </TabsContent>

        <TabsContent value="visual" className="space-y-4">
          <TradeChartCalculator
            initialPlan={{ entry: input.entryPrice, sl: input.stopPrice, tp1: result?.takeProfitPrice ?? input.entryPrice - (input.entryPrice - input.stopPrice) * (input.rewardRatio || 3), tp2: (result?.takeProfitPrice ?? input.entryPrice) - 10, balance: input.balance, riskPct: input.riskPct }}
            onPlanChange={(plan, metrics) => setLastPlan({ plan, metrics })}
          />
        </TabsContent>
      </Tabs>

      {/* How It Works Reference */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Info className="h-4 w-4" />
            How the Math Works
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p><strong>1. Risk Amount</strong> = Balance × Risk% = $100,000 × 0.5% = <strong>$500</strong></p>
          <p><strong>2. Raw Lots</strong> = Risk Amount ÷ (Stop Distance × Contract Size) = $500 ÷ ($25 × 100) = <strong>0.20 lots</strong></p>
          <p><strong>3. Floored Lots</strong> = floor(0.20 to 0.01 step) = <strong>0.20 lots</strong> (always rounds DOWN for safety)</p>
          <p><strong>4. Dollar Risk</strong> = 0.20 × 100 oz × $25 = <strong>$500</strong></p>
          <p><strong>5. Margin</strong> = (Entry × Contract Size × Lots) ÷ Leverage = ($3000 × 100 × 0.20) ÷ 100 = <strong>$600</strong></p>
          <p><strong>6. TP</strong> = Entry ± (Reward Ratio × Stop Distance) = $3000 + (3 × $25) = <strong>$3075</strong></p>
          <p><strong>7. Breakeven</strong> includes half-spread on entry + exit, slippage, and commission</p>
          <p className="pt-2 text-xs text-yellow-500 flex items-start gap-1">
            <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
            Lots are always floored DOWN to the nearest lotStep to stay UNDER risk. Costs are applied as half-spread against entry and exit.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
