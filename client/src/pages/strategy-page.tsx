import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { TrendingUp, Activity, Target, BarChart3, Clock, ArrowUpRight, ArrowDownRight, Minus, Shield, Ban } from "lucide-react";

export default function StrategyPage() {
  return (
    <div className="flex flex-col h-full overflow-auto">
      <div className="p-6 border-b bg-background/80 backdrop-blur-sm sticky top-0 z-10">
        <h1 className="text-xl font-semibold" data-testid="heading-strategy">Strategy Documentation v2</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Gold Regime Playbook - Corrected 3-state regime engine with strict no-trade conditions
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
              The <strong className="text-foreground">Gold Regime Playbook v2</strong> trades XAUUSD using a strict 3-state regime classifier (Range / Trend / No-Trade). It uses H4 market structure for regime detection and H1 for execution, with liquidity-aware entries, rejection validation, and acceptance confirmation.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { label: "Symbol", value: "XAUUSD", sub: "Spot Gold / USD" },
                { label: "Regime TF", value: "H4", sub: "Structure & classification" },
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

        {/* 3-State Regime */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
                <Activity className="w-3.5 h-3.5 text-primary" />
              </div>
              <CardTitle className="text-base">3-State Regime Classifier</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="text-muted-foreground leading-relaxed">
              Each H1 bar is classified into exactly one of three states. The default is <strong className="text-foreground">no_trade</strong> when uncertain.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="border rounded-md p-3 space-y-1.5">
                <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-0 text-xs mb-1">Range</Badge>
                <ul className="text-xs text-muted-foreground space-y-1">
                  <li>H4 ATR flat or below expansion</li>
                  <li>H4 Bollinger width compressed</li>
                  <li>Price inside H4 range</li>
                  <li>NOT in midpoint zone</li>
                </ul>
              </div>
              <div className="border rounded-md p-3 space-y-1.5">
                <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-0 text-xs mb-1">Trend</Badge>
                <ul className="text-xs text-muted-foreground space-y-1">
                  <li>Price breaks H4 boundary</li>
                  <li>ATR expanding vs average</li>
                  <li>Not just a wick sweep</li>
                  <li>Acceptance on retest</li>
                </ul>
              </div>
              <div className="border rounded-md p-3 space-y-1.5">
                <Badge className="bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border-0 text-xs mb-1">No Trade</Badge>
                <ul className="text-xs text-muted-foreground space-y-1">
                  <li>Price in H4 midpoint zone</li>
                  <li>ATR abnormally high</li>
                  <li>Signal ambiguous</li>
                  <li>News blackout active</li>
                </ul>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Midpoint Filter */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
                <Ban className="w-3.5 h-3.5 text-primary" />
              </div>
              <CardTitle className="text-base">Midpoint No-Trade Filter</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="text-sm">
            <p className="text-muted-foreground leading-relaxed mb-3">
              Compute the recent H4 range high and low. The midpoint is the center of this range, surrounded by a configurable no-trade band (default 10% of range width on each side). No entries are taken while price is inside this band.
            </p>
            <div className="bg-muted/40 rounded-md p-3 font-mono text-xs space-y-1">
              <div>mid = (range_high + range_low) / 2</div>
              <div>band = range_width * midpoint_band_pct</div>
              <div>no_trade if: mid - band &lt;= price &lt;= mid + band</div>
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
            <div>
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-0 text-xs">Range Mode</Badge>
                <span className="text-xs text-muted-foreground">Rejection at Extremes</span>
              </div>
              <div className="space-y-2 pl-3 border-l-2 border-blue-400/40">
                <div className="flex items-start gap-2">
                  <ArrowUpRight className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-xs">Buy at Support</div>
                    <div className="text-xs text-muted-foreground">Price near H4 range low + bullish rejection candle (wick/body ratio validated) + daily bias not bearish</div>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <ArrowDownRight className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-xs">Sell at Resistance</div>
                    <div className="text-xs text-muted-foreground">Price near H4 range high + bearish rejection candle (wick/body ratio validated) + daily bias not bullish</div>
                  </div>
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-0 text-xs">Trend Mode</Badge>
                <span className="text-xs text-muted-foreground">Breakout Acceptance</span>
              </div>
              <div className="space-y-2 pl-3 border-l-2 border-amber-400/40">
                <div className="flex items-start gap-2">
                  <ArrowUpRight className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-xs">Long Breakout</div>
                    <div className="text-xs text-muted-foreground">Previous H1 close below range high, current closes above it, retest holds (low stays above range high minus buffer), daily bullish bias</div>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <ArrowDownRight className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-xs">Short Breakout</div>
                    <div className="text-xs text-muted-foreground">Previous H1 close above range low, current closes below it, retest fails (high stays below range low plus buffer), daily bearish bias</div>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Liquidity Logic */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
                <Shield className="w-3.5 h-3.5 text-primary" />
              </div>
              <CardTitle className="text-base">Liquidity Classification</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { name: "Rejection", desc: "Price tests a key level but closes back away from it. Valid for range entries.", color: "text-emerald-600 dark:text-emerald-400" },
                { name: "Acceptance", desc: "Price breaks the level, closes beyond it, and retest holds. Valid for trend entries.", color: "text-amber-600 dark:text-amber-400" },
                { name: "Fake Breakout", desc: "Price breaks level but quickly closes back inside. NOT a valid trend entry.", color: "text-red-600 dark:text-red-400" },
              ].map(({ name, desc, color }) => (
                <div key={name} className="bg-muted/40 rounded-md p-3">
                  <div className={`font-semibold text-xs mb-1 ${color}`}>{name}</div>
                  <div className="text-xs text-muted-foreground">{desc}</div>
                </div>
              ))}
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
                <div className="font-mono text-base text-primary">SL = 2.0 x H1 ATR(14)</div>
                <div className="text-xs text-muted-foreground">Dynamic, scales with volatility.</div>
              </div>
              <div className="bg-muted/40 rounded-md p-3 space-y-1">
                <div className="font-medium text-xs">Take Profit (Fixed R:R)</div>
                <div className="font-mono text-base text-primary">TP = Entry +/- (SL x 4)</div>
                <div className="text-xs text-muted-foreground">Default 4:1. Needs ~25%+ win rate to be profitable.</div>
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
                "Max 1 open position. Wait for full close before re-entering.",
                "Max 2 trades per day by default (configurable).",
                "Session filter: Only trade London + New York hours (configurable).",
                "Event blackout: No entries within configurable window around news events.",
                "No midpoint trades. If price is in the dead zone, wait for extremes.",
                "Do NOT move stop loss to breakeven. Trust ATR-based placement.",
                "Do NOT take partial profits. Full target or full stop.",
                "When uncertain about regime, classify as no_trade.",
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
