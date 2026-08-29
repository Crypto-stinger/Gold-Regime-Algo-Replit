import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Eye, TrendingUp, TrendingDown, Minus, WifiOff, Clock } from "lucide-react";

type WatchlistMarket = {
  market: string;
  brokerSymbol: string | null;
  price: number | null;
  priceSource: "live" | "candle" | null;
  changePct: number | null;
  trend: "up" | "down" | "flat" | null;
  lastTickAt: string | null;
  digits: number;
};

type WatchlistPrices = {
  brokerConnected: boolean;
  stale: boolean;
  updatedAt: string | null;
  markets: WatchlistMarket[];
  note: string | null;
};

function TrendBadge({ trend }: { trend: WatchlistMarket["trend"] }) {
  if (trend === "up") return <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-label="uptrend" />;
  if (trend === "down") return <TrendingDown className="w-3.5 h-3.5 text-red-500 dark:text-red-400" aria-label="downtrend" />;
  if (trend === "flat") return <Minus className="w-3.5 h-3.5 text-muted-foreground" aria-label="ranging" />;
  return null;
}

export function WatchlistPanel() {
  const { data, isLoading } = useQuery<WatchlistPrices>({
    queryKey: ["/api/watchlist/prices"],
    refetchInterval: 5000,
  });

  const markets = data?.markets ?? [];

  return (
    <Card data-testid="panel-watchlist">
      <CardContent className="py-3 px-5">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 shrink-0">
            <Eye className="w-3.5 h-3.5 text-primary" />
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Watchlist</span>
          </div>

          {isLoading ? (
            <div className="flex items-center gap-4">
              {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-4 w-28" />)}
            </div>
          ) : markets.length === 0 ? (
            <span className="text-xs text-muted-foreground">No watchlist markets configured.</span>
          ) : (
            <div className="flex items-center gap-4 flex-wrap">
              {markets.map(m => (
                <div key={m.market} className="flex items-center gap-2" data-testid={`watchlist-market-${m.market}`}>
                  <span className="text-xs font-medium">{m.market}</span>
                  <TrendBadge trend={m.trend} />
                  <span className="text-xs font-mono" data-testid={`watchlist-price-${m.market}`}>
                    {m.price != null
                      ? m.price.toLocaleString(undefined, { minimumFractionDigits: m.digits, maximumFractionDigits: m.digits })
                      : "--"}
                  </span>
                  {m.changePct != null && (
                    <span className={`text-xs font-mono font-semibold ${m.changePct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
                      {m.changePct >= 0 ? "+" : ""}{m.changePct.toFixed(2)}%
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          <span className="text-xs text-muted-foreground ml-auto shrink-0 flex items-center gap-1.5" data-testid="watchlist-status">
            {data && !data.brokerConnected ? (
              <><WifiOff className="w-3 h-3" />{data.note ?? "Broker offline — prices may be stale"}</>
            ) : data?.stale ? (
              <><Clock className="w-3 h-3" />{data.note ?? "Prices may be stale"}</>
            ) : data?.updatedAt ? (
              <>live · day change vs prev. close</>
            ) : null}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
