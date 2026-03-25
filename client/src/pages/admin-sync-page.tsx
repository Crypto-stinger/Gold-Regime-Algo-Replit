import { useState, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Download, Upload, Database, RefreshCw, CheckCircle2, AlertCircle, Trash2 } from "lucide-react";

type DataCounts = {
  backtests: number;
  strategies: number;
  journal: number;
  candles: Record<string, number>;
};

type ImportResult = {
  success: boolean;
  imported: { backtests: number; strategies: number; journal: number };
};

export default function AdminSyncPage() {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const countsQuery = useQuery<DataCounts>({
    queryKey: ["/api/admin/counts"],
    refetchInterval: false,
  });

  const exportMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/admin/export?includeCandles=true");
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `gold-regime-lab-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    },
    onSuccess: () => {
      toast({ title: "Export complete", description: "Data bundle downloaded successfully." });
    },
    onError: (err: Error) => {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    },
  });

  const importMutation = useMutation({
    mutationFn: async (file: File) => {
      const text = await file.text();
      const data = JSON.parse(text);
      const res = await apiRequest("POST", "/api/admin/import", {
        backtests: data.backtests,
        strategies: data.strategies,
        journal: data.journal,
      });
      return await res.json() as ImportResult;
    },
    onSuccess: (result) => {
      setImportResult(result);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/counts"] });
      toast({
        title: "Import complete",
        description: `Imported ${result.imported.backtests} backtests, ${result.imported.strategies} strategies, ${result.imported.journal} journal entries.`,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    },
  });

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      importMutation.mutate(file);
      e.target.value = "";
    }
  };

  const clearBacktestsMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("DELETE", "/api/admin/backtests");
      return await res.json() as { success: boolean; deleted: number };
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/counts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/backtests"] });
      queryClient.invalidateQueries({ queryKey: ["/api/backtests/leaderboard"] });
      toast({ title: "Backtests cleared", description: `Deleted ${result.deleted} backtest records.` });
    },
    onError: (err: Error) => {
      toast({ title: "Clear failed", description: err.message, variant: "destructive" });
    },
  });

  const counts = countsQuery.data;
  const totalCandles = counts ? Object.values(counts.candles).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-admin-title">Data Sync</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Export data from this environment and import into another (e.g., dev to production).
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="w-5 h-5" />
            Current Data Counts
          </CardTitle>
          <CardDescription>Records in this environment's database</CardDescription>
        </CardHeader>
        <CardContent>
          {countsQuery.isLoading ? (
            <div className="text-sm text-muted-foreground" data-testid="text-counts-loading">Loading counts...</div>
          ) : counts ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4" data-testid="section-data-counts">
              <CountCard label="Backtests" value={counts.backtests} testId="text-count-backtests" />
              <CountCard label="Strategies" value={counts.strategies} testId="text-count-strategies" />
              <CountCard label="Journal Entries" value={counts.journal} testId="text-count-journal" />
              <CountCard label="Total Candles" value={totalCandles} testId="text-count-candles" />
            </div>
          ) : (
            <div className="text-sm text-destructive" data-testid="text-counts-error">Failed to load counts</div>
          )}

          {counts && Object.keys(counts.candles).length > 0 && (
            <div className="mt-4 pt-4 border-t">
              <div className="text-sm font-medium mb-2">Candle Breakdown</div>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                {Object.entries(counts.candles).map(([tf, count]) => (
                  <div key={tf} className="text-xs bg-muted rounded px-2 py-1.5" data-testid={`text-candle-${tf}`}>
                    <span className="font-medium">{tf}:</span> {count.toLocaleString()}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["/api/admin/counts"] })}
              data-testid="button-refresh-counts"
            >
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              Refresh
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Trash2 className="w-5 h-5 text-destructive" />
            Clear Old Backtests
          </CardTitle>
          <CardDescription>
            Delete all backtest results from this database. Use this to clear old runs with outdated parameters, then run a fresh backtest.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            variant="destructive"
            onClick={() => {
              if (window.confirm(`Are you sure you want to delete all ${counts?.backtests ?? 0} backtests? This cannot be undone.`)) {
                clearBacktestsMutation.mutate();
              }
            }}
            disabled={clearBacktestsMutation.isPending || !counts?.backtests}
            data-testid="button-clear-backtests"
          >
            <Trash2 className="w-4 h-4 mr-2" />
            {clearBacktestsMutation.isPending ? "Clearing..." : `Clear All Backtests (${counts?.backtests ?? 0})`}
          </Button>
        </CardContent>
      </Card>

      <div className="grid md:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Download className="w-5 h-5" />
              Export Data
            </CardTitle>
            <CardDescription>
              Download all backtests, strategies, and journal entries as a JSON file.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              onClick={() => exportMutation.mutate()}
              disabled={exportMutation.isPending}
              data-testid="button-export-data"
            >
              <Download className="w-4 h-4 mr-2" />
              {exportMutation.isPending ? "Exporting..." : "Export Data Bundle"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Upload className="w-5 h-5" />
              Import Data
            </CardTitle>
            <CardDescription>
              Upload a previously exported JSON bundle to upsert records into this database.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <input
              type="file"
              accept=".json"
              ref={fileInputRef}
              onChange={handleFileSelect}
              className="hidden"
              data-testid="input-import-file"
            />
            <Button
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={importMutation.isPending}
              data-testid="button-import-data"
            >
              <Upload className="w-4 h-4 mr-2" />
              {importMutation.isPending ? "Importing..." : "Choose File & Import"}
            </Button>

            {importResult && (
              <div className="flex items-start gap-2 p-3 rounded-md bg-green-500/10 border border-green-500/20" data-testid="section-import-result">
                <CheckCircle2 className="w-4 h-4 text-green-500 mt-0.5 shrink-0" />
                <div className="text-sm">
                  <div className="font-medium text-green-700 dark:text-green-400">Import successful</div>
                  <div className="text-muted-foreground">
                    {importResult.imported.backtests} backtests, {importResult.imported.strategies} strategies, {importResult.imported.journal} journal entries
                  </div>
                </div>
              </div>
            )}

            {importMutation.isError && (
              <div className="flex items-start gap-2 p-3 rounded-md bg-destructive/10 border border-destructive/20" data-testid="section-import-error">
                <AlertCircle className="w-4 h-4 text-destructive mt-0.5 shrink-0" />
                <div className="text-sm text-destructive">
                  Import failed: {(importMutation.error as Error).message}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function CountCard({ label, value, testId }: { label: string; value: number; testId: string }) {
  return (
    <div className="rounded-lg border p-3 text-center">
      <div className="text-2xl font-bold" data-testid={testId}>{value.toLocaleString()}</div>
      <div className="text-xs text-muted-foreground mt-0.5">{label}</div>
    </div>
  );
}
