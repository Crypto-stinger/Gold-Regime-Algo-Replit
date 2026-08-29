import { Link } from "wouter";
import { AlertTriangle, ArrowRight, FlaskConical, ShieldCheck } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function BacktestPage() {
  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-6">
      <div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <FlaskConical className="h-4 w-4" />
          Retired research surface
        </div>
        <h1 className="mt-2 text-2xl font-bold" data-testid="heading-backtest">Legacy Backtest Lab</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The old backtesting UI has been stripped back because it is not reliable enough for prop-firm decisions.
        </p>
      </div>

      <Alert className="border-amber-500/40 bg-amber-500/5">
        <AlertTriangle className="h-4 w-4 text-amber-500" />
        <AlertTitle>Use demo evidence first</AlertTitle>
        <AlertDescription>
          Historical simulations remain useful for rough research, but the working validation path is now broker-backed demo trading under FTMO/Hola rule profiles.
        </AlertDescription>
      </Alert>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>What replaced this</CardTitle>
            <CardDescription>A cleaner workflow for proving whether the strategy deserves capital.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>Use the Agents page to see which systems are active, paused, manual, or broker-capable.</p>
            <p>Use Demo Lab for account-bound experiments where fills, costs, and prop-firm drawdown rules are visible.</p>
            <div className="flex flex-wrap gap-2 pt-2">
              <Button asChild>
                <Link href="/agents">
                  Open Agents
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/demo-experiments">
                  Open Demo Lab
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
              Remaining use
            </CardTitle>
            <CardDescription>The old server-side research code is still present for audit work.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>Backtest scripts can be inspected later to compare assumptions against real broker history.</p>
            <p>Promotion decisions should require out-of-sample demo trades, trade journaling, and risk-governor survival.</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

