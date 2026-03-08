import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { TrendingUp, Activity, Target, BarChart3, Clock, ArrowUpRight, ArrowDownRight, Minus } from "lucide-react";

export default function StrategyPage() {
  return (
    <div className="flex flex-col h-full overflow-auto">
      <div className="p-6 border-b bg-background/80 backdrop-blur-sm sticky top-0 z-10">
        <h1 className="text-xl font-semibold" data-testid="heading-strategy">Strategy Documentation</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Gold Regime Playbook — XAUUSD systematic trading rules
        </p>
      </div>

      <div className="p-6 space-y-5 max-w-4xl">
        {/* Overview */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
                <TrendingUp className="w-3.5 h-3.5 text-primary" />
              </div>
              <CardTitle className="text-base">Strategy Overview</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="text-muted-foreground leading-relaxed">
              The <strong className="text-foreground">Gold Regime Playbook</strong> is a systematic approach to trading XAUUSD (Spot Gold) using a dual-timeframe methodology. The core insight is that gold alternates between <em>trending</em> (directional, high volatility) and <em>ranging</em> (mean-reverting, low volatility) regimes — and different tactics are required for each.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { label: "Symbol", value: "XAUUSD", sub: "Spot Gold / USD" },
                { label: "Primary TF", value: "H4", sub: "Regime detection" },
                { label: "Execution TF", value: "H1", sub: "Entry & management" },
              ].map(({ label, value, sub }) => (
                <div key={label} className="bg-muted/40 rounded-md p-3">
                  <div className="text-xs text-muted-foreground mb-0.5">{label}</div>
                  <div className="font-semibold">{value}</div>
                  <div className="text-xs text-muted-foreground">{sub}</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Regime Detection */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
                <Activity className="w-3.5 h-3.5 text-primary" />
              </div>
              <CardTitle className="text-base">Regime Detection (H4)</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="text-muted-foreground leading-relaxed">
              On the H4 chart, calculate the <strong className="text-foreground">14-period ATR</strong> and compare it to a 20-period rolling average of that ATR. This gives a normalised volatility signal:
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="border rounded-md p-3 space-y-1.5">
                <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-0 text-xs mb-1">
                  Trend Regime
                </Badge>
                <p className="text-xs text-muted-foreground">
                  Current ATR &gt; Rolling Avg ATR × <strong className="text-foreground">1.20</strong>
                </p>
                <p className="text-xs text-muted-foreground">High volatility. Market is directional. Follow the momentum.</p>
              </div>
              <div className="border rounded-md p-3 space-y-1.5">
                <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-0 text-xs mb-1">
                  Range Regime
                </Badge>
                <p className="text-xs text-muted-foreground">
                  Current ATR ≤ Rolling Avg ATR × <strong className="text-foreground">1.20</strong>
                </p>
                <p className="text-xs text-muted-foreground">Low volatility. Market is oscillating. Fade the extremes.</p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Entry Rules */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
                <Target className="w-3.5 h-3.5 text-primary" />
              </div>
              <CardTitle className="text-base">Entry Rules (H1 Execution)</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {/* Trend */}
            <div>
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-0 text-xs">Trend Mode</Badge>
                <span className="text-xs text-muted-foreground">Breakout Strategy</span>
              </div>
              <div className="space-y-2 pl-3 border-l-2 border-amber-400/40">
                <div className="flex items-start gap-2">
                  <ArrowUpRight className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-xs">Long Entry</div>
                    <div className="text-xs text-muted-foreground">H1 close above previous H1 high AND candle is bullish (close &gt; open)</div>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <ArrowDownRight className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-xs">Short Entry</div>
                    <div className="text-xs text-muted-foreground">H1 close below previous H1 low AND candle is bearish (close &lt; open)</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Range */}
            <div>
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-0 text-xs">Range Mode</Badge>
                <span className="text-xs text-muted-foreground">Mean-Reversion Strategy</span>
              </div>
              <div className="space-y-2 pl-3 border-l-2 border-blue-400/40">
                <div className="flex items-start gap-2">
                  <ArrowUpRight className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-xs">Buy at Range Bottom</div>
                    <div className="text-xs text-muted-foreground">Price closes in the lower 25% of the 20-bar range AND forms a bullish candle</div>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <ArrowDownRight className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-xs">Sell at Range Top</div>
                    <div className="text-xs text-muted-foreground">Price closes in the upper 25% of the 20-bar range AND forms a bearish candle</div>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Stop & Target */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
                <BarChart3 className="w-3.5 h-3.5 text-primary" />
              </div>
              <CardTitle className="text-base">Stop Loss & Take Profit</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-muted/40 rounded-md p-3 space-y-1">
                <div className="font-medium text-xs">Stop Loss (ATR-based)</div>
                <div className="font-mono text-base text-primary">SL = 1.5 × H1 ATR(14)</div>
                <div className="text-xs text-muted-foreground">Placed beyond entry in the loss direction. Scales with volatility to avoid premature exits.</div>
              </div>
              <div className="bg-muted/40 rounded-md p-3 space-y-1">
                <div className="font-medium text-xs">Take Profit (Fixed R:R)</div>
                <div className="font-mono text-base text-primary">TP = Entry ± (SL × 4)</div>
                <div className="text-xs text-muted-foreground">Default 4:1 reward-to-risk. At 35% win rate, this produces a positive expectancy.</div>
              </div>
            </div>

            {/* Expectancy table */}
            <div>
              <div className="text-xs font-medium mb-2">Minimum Win Rate for Profitability</div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border">
                  <thead>
                    <tr className="bg-muted/60">
                      <th className="text-left p-2 font-medium">R:R Ratio</th>
                      <th className="text-right p-2 font-medium">Min Win Rate</th>
                      <th className="text-right p-2 font-medium">At 40% Win Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      { rr: "2:1", min: "33.3%", at40: "+$0.20 / $1 risk" },
                      { rr: "3:1", min: "25.0%", at40: "+$0.60 / $1 risk" },
                      { rr: "4:1", min: "20.0%", at40: "+$1.00 / $1 risk" },
                      { rr: "5:1", min: "16.7%", at40: "+$1.40 / $1 risk" },
                    ].map(({ rr, min, at40 }) => (
                      <tr key={rr} className={`border-t ${rr === "4:1" ? "bg-primary/5 font-semibold" : ""}`}>
                        <td className="p-2 font-mono">{rr}</td>
                        <td className="p-2 text-right">{min}</td>
                        <td className="p-2 text-right text-emerald-600 dark:text-emerald-400">{at40}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Trade Management */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
                <Clock className="w-3.5 h-3.5 text-primary" />
              </div>
              <CardTitle className="text-base">Trade Management Rules</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {[
                "Only one position open at a time — wait for full close before re-entering",
                "4-hour cooldown after any closed trade to allow regime re-assessment",
                "Do NOT move stop loss to breakeven — trust the ATR-based placement",
                "Do NOT take partial profits — let the full target run for clean R:R accounting",
                "If regime flips while in a trade, hold to original SL/TP (regime already locked in at entry)",
                "Risk no more than 1–2% of capital per trade",
              ].map((rule, i) => (
                <li key={i} className="flex items-start gap-2">
                  <Minus className="w-3.5 h-3.5 text-primary mt-0.5 shrink-0" />
                  <span className="text-muted-foreground leading-relaxed">{rule}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
