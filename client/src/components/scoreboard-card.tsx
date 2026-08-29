import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Trophy, Flame, Star, TrendingUp, TrendingDown, Minus } from "lucide-react";

type ScoreComponent = { label: string; points: number; max: number; detail: string };
type PerformanceScore = {
  score: number;
  grade: string;
  stars: number;
  label: string;
  streak: number;
  streakType: "win" | "loss" | "none";
  trend: number;
  message: string;
  warmingUp: boolean;
  stats: {
    closedTrades: number;
    winRate: number;
    netPnl: number;
    returnPct: number;
    maxDrawdownPct: number;
    greenDays: number;
    tradingDays: number;
  };
  components: ScoreComponent[];
};

function gradeColor(grade: string): string {
  switch (grade) {
    case "A": return "text-emerald-500 dark:text-emerald-400";
    case "B": return "text-lime-500 dark:text-lime-400";
    case "C": return "text-amber-500 dark:text-amber-400";
    case "D": return "text-orange-500 dark:text-orange-400";
    default: return "text-red-500 dark:text-red-400";
  }
}

export function ScoreboardCard() {
  const { data, isLoading } = useQuery<PerformanceScore>({
    queryKey: ["/api/performance-score"],
    refetchInterval: 60000,
  });

  return (
    <Card data-testid="card-scoreboard" className="overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Trophy className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              Bot Report Card
            </CardTitle>
            <CardDescription>How well the bot is grading itself</CardDescription>
          </div>
          {!isLoading && data && (
            <div className="flex items-center gap-0.5" data-testid="scoreboard-stars">
              {Array.from({ length: 5 }).map((_, i) => (
                <Star
                  key={i}
                  className={`h-4 w-4 ${i < data.stars ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"}`}
                />
              ))}
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : !data ? (
          <div className="text-sm text-muted-foreground" data-testid="text-scoreboard-empty">Score unavailable.</div>
        ) : (
          <>
            <div className="flex items-end gap-4">
              <div>
                <div className="flex items-baseline gap-2">
                  <span className={`text-5xl font-bold leading-none ${gradeColor(data.grade)}`} data-testid="text-score-value">
                    {data.score}
                  </span>
                  <span className="text-lg text-muted-foreground">/100</span>
                </div>
                <div className="mt-1 text-sm">
                  <span className={`font-semibold ${gradeColor(data.grade)}`} data-testid="text-score-grade">Grade {data.grade}</span>
                  <span className="text-muted-foreground"> · {data.label}</span>
                </div>
              </div>
              <div className="ml-auto flex flex-col items-end gap-1.5">
                {data.streakType === "win" && data.streak > 0 && (
                  <div className="flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-sm font-medium text-amber-600 dark:text-amber-400" data-testid="badge-streak">
                    <Flame className="h-4 w-4" />
                    {data.streak}-day win streak
                  </div>
                )}
                {data.streakType === "loss" && data.streak > 0 && (
                  <div className="flex items-center gap-1.5 rounded-full bg-red-500/10 px-2.5 py-1 text-sm font-medium text-red-500 dark:text-red-400" data-testid="badge-streak">
                    {data.streak}-day losing streak
                  </div>
                )}
                <div className="flex items-center gap-1 text-xs text-muted-foreground" data-testid="text-score-trend">
                  {data.trend > 0 ? <TrendingUp className="h-3.5 w-3.5 text-emerald-500" /> : data.trend < 0 ? <TrendingDown className="h-3.5 w-3.5 text-red-500" /> : <Minus className="h-3.5 w-3.5" />}
                  {data.trend > 0 ? `+${data.trend}` : data.trend} vs before today
                </div>
              </div>
            </div>

            <p className="text-sm text-muted-foreground" data-testid="text-score-message">{data.message}</p>

            <div className="space-y-2.5">
              {data.components.map((c) => (
                <div key={c.label} data-testid={`component-${c.label.toLowerCase().replace(/\s/g, "-")}`}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-medium">{c.label}</span>
                    <span className="text-muted-foreground">{c.detail} · {c.points}/{c.max}</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-400"
                      style={{ width: `${c.max > 0 ? (c.points / c.max) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
              <span data-testid="text-score-trades">{data.stats.closedTrades} closed trades</span>
              <span data-testid="text-score-winrate">{data.stats.winRate}% win rate</span>
              <span data-testid="text-score-return" className={data.stats.returnPct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}>
                {data.stats.returnPct >= 0 ? "+" : ""}{data.stats.returnPct}% return
              </span>
              <span data-testid="text-score-dd">{data.stats.maxDrawdownPct}% max DD</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
