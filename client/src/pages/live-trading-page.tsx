import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import {
  Wifi, WifiOff, Play, Square, RefreshCw, TrendingUp, TrendingDown,
  AlertTriangle, CheckCircle, XCircle, Loader2, ArrowUpDown, Shield
} from "lucide-react";

interface TradeLog {
  timestamp: string;
  type: "signal" | "order" | "close" | "info" | "warning" | "error" | "regime";
  message: string;
  details?: any;
}

interface Position {
  positionId: number;
  symbolId: number;
  tradeSide: number;
  volume: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  unrealizedPnl: number;
  openTimestamp: number;
}

interface LiveStatus {
  connected: boolean;
  connection: {
    connected: boolean;
    authenticated: boolean;
    accountAuthed: boolean;
    positions: Position[];
    lastSpot: { bid: number; ask: number; timestamp: number } | null;
    symbolId: number;
  } | null;
  trader: {
    running: boolean;
    connected: boolean;
    regime: string;
    currentPrice: number;
    positions: Position[];
    dailyPnl: number;
    totalPnl: number;
    tradestoday: number;
    consecutiveLosses: number;
    logs: TradeLog[];
    params: Record<string, any>;
    lastUpdate: string;
  } | null;
}

export default function LiveTradingPage() {
  const { toast } = useToast();
  const logsEndRef = useRef<HTMLDivElement>(null);
  const [credentials, setCredentials] = useState({
    clientId: "",
    clientSecret: "",
    accessToken: "",
    accountId: "",
    isLive: false,
  });

  const { data: credStatus } = useQuery<{
    hasClientId: boolean;
    hasClientSecret: boolean;
    hasAccessToken: boolean;
    hasAccountId: boolean;
    allConfigured: boolean;
  }>({
    queryKey: ["/api/live-trading/credentials-status"],
  });

  const serverCredsReady = credStatus?.allConfigured || false;

  const { data: status, refetch: refetchStatus } = useQuery<LiveStatus>({
    queryKey: ["/api/live-trading/status"],
    refetchInterval: 3000,
  });

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [status?.trader?.logs?.length]);

  const connectMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/live-trading/connect", credentials);
      return res.json();
    },
    onSuccess: (data) => {
      toast({ title: "Connected to cTrader", description: `Account ${data.accountId} | Symbol ID: ${data.symbolId}` });
      queryClient.invalidateQueries({ queryKey: ["/api/live-trading/status"] });
    },
    onError: (err: Error) => {
      toast({ title: "Connection failed", description: err.message, variant: "destructive" });
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/live-trading/disconnect");
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Disconnected" });
      queryClient.invalidateQueries({ queryKey: ["/api/live-trading/status"] });
    },
  });

  const startMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/live-trading/start");
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Live trader started" });
      queryClient.invalidateQueries({ queryKey: ["/api/live-trading/status"] });
    },
    onError: (err: Error) => {
      toast({ title: "Start failed", description: err.message, variant: "destructive" });
    },
  });

  const stopMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/live-trading/stop");
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Live trader stopped" });
      queryClient.invalidateQueries({ queryKey: ["/api/live-trading/status"] });
    },
  });

  const isConnected = status?.connected || false;
  const isRunning = status?.trader?.running || false;
  const regime = status?.trader?.regime || "no_trade";
  const currentPrice = status?.trader?.currentPrice || status?.connection?.lastSpot?.bid || 0;
  const positions = status?.trader?.positions || status?.connection?.positions || [];
  const logs = status?.trader?.logs || [];
  const params = status?.trader?.params;

  const regimeColor = regime === "trend" ? "text-green-500" : regime === "range" ? "text-blue-500" : "text-muted-foreground";
  const regimeBg = regime === "trend" ? "bg-green-500/10 border-green-500/30" : regime === "range" ? "bg-blue-500/10 border-blue-500/30" : "bg-muted/50 border-border";

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-7xl mx-auto p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold" data-testid="text-page-title">Live Trading Engine</h1>
            <p className="text-sm text-muted-foreground">Cloud-based XAUUSD trading via cTrader Open API</p>
          </div>
          <div className="flex items-center gap-2">
            {isConnected ? (
              <Badge variant="outline" className="bg-green-500/10 border-green-500/30 text-green-500" data-testid="badge-connected">
                <Wifi className="w-3 h-3 mr-1" /> Connected
              </Badge>
            ) : (
              <Badge variant="outline" className="bg-muted/50 text-muted-foreground" data-testid="badge-disconnected">
                <WifiOff className="w-3 h-3 mr-1" /> Disconnected
              </Badge>
            )}
            {isRunning && (
              <Badge variant="outline" className="bg-amber-500/10 border-amber-500/30 text-amber-500 animate-pulse" data-testid="badge-running">
                <Play className="w-3 h-3 mr-1" /> Trading
              </Badge>
            )}
          </div>
        </div>

        {!isConnected && (
          <Card data-testid="card-credentials">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Shield className="w-4 h-4" /> cTrader API Connection
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {serverCredsReady ? (
                <>
                  <div className="flex items-center gap-2 p-3 rounded border bg-green-500/5 border-green-500/20">
                    <CheckCircle className="w-4 h-4 text-green-500 shrink-0" />
                    <span className="text-sm">API credentials configured from server secrets. Ready to connect.</span>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <div className="flex items-center gap-2">
                      <Switch
                        id="isLive"
                        data-testid="switch-is-live"
                        checked={credentials.isLive}
                        onCheckedChange={(v) => setCredentials({ ...credentials, isLive: v })}
                      />
                      <Label htmlFor="isLive" className={credentials.isLive ? "text-red-500 font-semibold" : ""}>
                        {credentials.isLive ? "LIVE Account (Real Money!)" : "Demo Account"}
                      </Label>
                    </div>
                    <Button
                      data-testid="button-connect"
                      onClick={() => connectMutation.mutate()}
                      disabled={connectMutation.isPending}
                    >
                      {connectMutation.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Wifi className="w-4 h-4 mr-1" />}
                      Connect
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">
                    Get credentials from <a href="https://openapi.ctrader.com" target="_blank" rel="noopener noreferrer" className="underline text-primary">openapi.ctrader.com</a>. Create an application, then generate an access token. Or add them as Replit Secrets: CTRADER_CLIENT_ID, CTRADER_CLIENT_SECRET, CTRADER_ACCESS_TOKEN, CTRADER_ACCOUNT_ID.
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="clientId">Client ID</Label>
                      <Input
                        id="clientId"
                        data-testid="input-client-id"
                        value={credentials.clientId}
                        onChange={(e) => setCredentials({ ...credentials, clientId: e.target.value })}
                        placeholder="Your client ID"
                      />
                    </div>
                    <div>
                      <Label htmlFor="clientSecret">Client Secret</Label>
                      <Input
                        id="clientSecret"
                        data-testid="input-client-secret"
                        type="password"
                        value={credentials.clientSecret}
                        onChange={(e) => setCredentials({ ...credentials, clientSecret: e.target.value })}
                        placeholder="Your client secret"
                      />
                    </div>
                    <div>
                      <Label htmlFor="accessToken">Access Token</Label>
                      <Input
                        id="accessToken"
                        data-testid="input-access-token"
                        type="password"
                        value={credentials.accessToken}
                        onChange={(e) => setCredentials({ ...credentials, accessToken: e.target.value })}
                        placeholder="OAuth2 access token"
                      />
                    </div>
                    <div>
                      <Label htmlFor="accountId">Account ID (ctid)</Label>
                      <Input
                        id="accountId"
                        data-testid="input-account-id"
                        value={credentials.accountId}
                        onChange={(e) => setCredentials({ ...credentials, accountId: e.target.value })}
                        placeholder="e.g. 12345678"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2">
                    <div className="flex items-center gap-2">
                      <Switch
                        id="isLive"
                        data-testid="switch-is-live"
                        checked={credentials.isLive}
                        onCheckedChange={(v) => setCredentials({ ...credentials, isLive: v })}
                      />
                      <Label htmlFor="isLive" className={credentials.isLive ? "text-red-500 font-semibold" : ""}>
                        {credentials.isLive ? "LIVE Account (Real Money!)" : "Demo Account"}
                      </Label>
                    </div>
                    <Button
                      data-testid="button-connect"
                      onClick={() => connectMutation.mutate()}
                      disabled={connectMutation.isPending || !credentials.clientId || !credentials.accessToken}
                    >
                      {connectMutation.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Wifi className="w-4 h-4 mr-1" />}
                      Connect
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}

        {isConnected && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card data-testid="card-regime">
              <CardContent className="pt-4 pb-3">
                <div className="text-xs text-muted-foreground mb-1">Current Regime</div>
                <div className={`text-lg font-bold uppercase ${regimeColor}`} data-testid="text-regime">
                  {regime}
                </div>
              </CardContent>
            </Card>
            <Card data-testid="card-price">
              <CardContent className="pt-4 pb-3">
                <div className="text-xs text-muted-foreground mb-1">XAUUSD Price</div>
                <div className="text-lg font-bold font-mono" data-testid="text-price">
                  {currentPrice > 0 ? `$${currentPrice.toFixed(2)}` : "—"}
                </div>
              </CardContent>
            </Card>
            <Card data-testid="card-daily-pnl">
              <CardContent className="pt-4 pb-3">
                <div className="text-xs text-muted-foreground mb-1">Daily P&L</div>
                <div className={`text-lg font-bold font-mono ${(status?.trader?.dailyPnl || 0) >= 0 ? "text-green-500" : "text-red-500"}`} data-testid="text-daily-pnl">
                  ${(status?.trader?.dailyPnl || 0).toFixed(2)}
                </div>
              </CardContent>
            </Card>
            <Card data-testid="card-total-pnl">
              <CardContent className="pt-4 pb-3">
                <div className="text-xs text-muted-foreground mb-1">Total P&L</div>
                <div className={`text-lg font-bold font-mono ${(status?.trader?.totalPnl || 0) >= 0 ? "text-green-500" : "text-red-500"}`} data-testid="text-total-pnl">
                  ${(status?.trader?.totalPnl || 0).toFixed(2)}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {isConnected && (
          <div className="flex gap-2">
            {!isRunning ? (
              <Button
                data-testid="button-start-trading"
                onClick={() => startMutation.mutate()}
                disabled={startMutation.isPending}
                className="bg-green-600 hover:bg-green-700 text-white"
              >
                {startMutation.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Play className="w-4 h-4 mr-1" />}
                Start Trading
              </Button>
            ) : (
              <Button
                data-testid="button-stop-trading"
                onClick={() => stopMutation.mutate()}
                disabled={stopMutation.isPending}
                variant="destructive"
              >
                {stopMutation.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Square className="w-4 h-4 mr-1" />}
                Stop Trading
              </Button>
            )}
            <Button
              data-testid="button-refresh"
              variant="outline"
              size="icon"
              onClick={() => refetchStatus()}
            >
              <RefreshCw className="w-4 h-4" />
            </Button>
            <Button
              data-testid="button-disconnect"
              variant="outline"
              onClick={() => disconnectMutation.mutate()}
              disabled={disconnectMutation.isPending}
            >
              <WifiOff className="w-4 h-4 mr-1" /> Disconnect
            </Button>
          </div>
        )}

        {isConnected && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 space-y-4">
              <Card data-testid="card-positions">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <ArrowUpDown className="w-4 h-4" /> Open Positions ({positions.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {positions.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-4 text-center">No open positions</p>
                  ) : (
                    <div className="space-y-2">
                      {positions.map((pos) => (
                        <div key={pos.positionId} className="flex items-center justify-between p-2 rounded border bg-muted/30" data-testid={`row-position-${pos.positionId}`}>
                          <div className="flex items-center gap-2">
                            {pos.tradeSide === 1 ? (
                              <Badge className="bg-green-500/20 text-green-500 border-green-500/30">BUY</Badge>
                            ) : (
                              <Badge className="bg-red-500/20 text-red-500 border-red-500/30">SELL</Badge>
                            )}
                            <span className="font-mono text-sm">Vol: {pos.volume}</span>
                            <span className="font-mono text-sm text-muted-foreground">@ {pos.entryPrice.toFixed(2)}</span>
                          </div>
                          <div className="flex items-center gap-3 text-xs">
                            {pos.stopLoss && <span className="text-red-400">SL: {pos.stopLoss.toFixed(2)}</span>}
                            {pos.takeProfit && <span className="text-green-400">TP: {pos.takeProfit.toFixed(2)}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card data-testid="card-trade-log">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Trade Log</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="h-64 overflow-y-auto font-mono text-xs space-y-0.5 bg-black/80 rounded p-2 text-green-400">
                    {logs.length === 0 ? (
                      <span className="text-muted-foreground">No logs yet. Start trading to see activity.</span>
                    ) : (
                      logs.map((log, i) => {
                        const color = log.type === "error" ? "text-red-400" : log.type === "warning" ? "text-amber-400" : log.type === "signal" ? "text-cyan-400" : log.type === "order" ? "text-yellow-300" : log.type === "regime" ? "text-purple-400" : log.type === "close" ? "text-pink-400" : "text-green-400";
                        const time = new Date(log.timestamp).toLocaleTimeString();
                        return (
                          <div key={i} className={color} data-testid={`log-entry-${i}`}>
                            <span className="text-muted-foreground">[{time}]</span>{" "}
                            <span className="opacity-60">[{log.type}]</span>{" "}
                            {log.message}
                          </div>
                        );
                      })
                    )}
                    <div ref={logsEndRef} />
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              <Card data-testid="card-stats">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Session Stats</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Trades Today</span>
                    <span className="font-mono">{status?.trader?.tradestoday || 0}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Consec. Losses</span>
                    <span className="font-mono">{status?.trader?.consecutiveLosses || 0}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Regime</span>
                    <span className={`font-mono uppercase ${regimeColor}`}>{regime}</span>
                  </div>
                  {status?.trader?.lastUpdate && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Last Update</span>
                      <span className="font-mono text-xs">{new Date(status.trader.lastUpdate).toLocaleTimeString()}</span>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card data-testid="card-locked-params">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Shield className="w-4 h-4 text-amber-500" /> Locked Parameters
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {params ? (
                    <div className="space-y-1 text-xs font-mono">
                      <div className="flex justify-between"><span className="text-muted-foreground">Expansion</span><span>{params.expansionThreshold}</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">Compression</span><span>{params.compressionThreshold}</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">ATR Stop</span><span>{params.atrStopMultiplier}x</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">Reward Ratio</span><span>{params.rewardRatio}:1</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">Risk/Trade</span><span>{params.riskPerTradePct}%</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">Max DD</span><span>{params.maxDrawdownPct}%</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">Max Daily Loss</span><span>{params.maxDailyLossPct}%</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">Session</span><span>{params.sessionMode}</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">Entry Window</span><span>{params.entryWindowBars} bars</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">Wick Ratio</span><span>{params.wickRatio}</span></div>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Start trading to see locked parameters</p>
                  )}
                </CardContent>
              </Card>

              <Card className={`border ${regimeBg}`} data-testid="card-regime-detail">
                <CardContent className="pt-4 pb-3">
                  <div className="text-center">
                    <div className="text-xs text-muted-foreground mb-1">Regime Classification</div>
                    <div className={`text-2xl font-bold uppercase ${regimeColor}`}>
                      {regime === "trend" && <TrendingUp className="w-6 h-6 inline mr-1" />}
                      {regime === "range" && <ArrowUpDown className="w-6 h-6 inline mr-1" />}
                      {regime === "no_trade" && <AlertTriangle className="w-6 h-6 inline mr-1" />}
                      {regime}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {regime === "trend" ? "Breakout trades active" : regime === "range" ? "Bounce trades active" : "Waiting for setup"}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
