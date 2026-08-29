import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Trash2, AlertTriangle } from "lucide-react";

export function ResetTradingDataDialog({ className }: { className?: string }) {
  const { toast } = useToast();
  const [confirmText, setConfirmText] = useState("");
  const [open, setOpen] = useState(false);

  const resetMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/live-trading/reset-counters");
      return await res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/live-trading/status"] });
      queryClient.invalidateQueries({ queryKey: ["/api/performance-score"] });
      queryClient.invalidateQueries({ queryKey: ["/api/live-trades"] });
      queryClient.invalidateQueries({ queryKey: ["/api/trade-decisions"] });
      const d = data?.deleted ?? {};
      setOpen(false);
      setConfirmText("");
      toast({
        title: "Trading data reset",
        description: `Cleared ${d.liveTrades ?? 0} live trades and ${d.tradePlans ?? 0} trade plans. AI decisions, overrides, backtests and AI learning kept.`,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Reset failed", description: err.message, variant: "destructive" });
    },
  });

  return (
    <AlertDialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setConfirmText(""); }}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="destructive" size="sm" className={className ?? "w-full"} data-testid="button-reset-trading-data">
          <Trash2 className="w-4 h-4 mr-1.5" />
          Reset Trading Data
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-red-500" />
            Reset all trading data?
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3">
              <span className="block">
                This gives your bot a clean slate. <strong>It cannot be undone.</strong>
              </span>
              <span className="block">
                <span className="font-medium text-red-500">Permanently deleted:</span>
              </span>
              <ul className="list-disc pl-5 space-y-0.5 text-sm">
                <li>All recorded live trades and their profit/loss history</li>
                <li>All trade plans</li>
                <li>Daily counters (trades today, consecutive losses, running P&amp;L)</li>
              </ul>
              <span className="block">
                <span className="font-medium text-emerald-500">Kept safe:</span> your AI trade decisions &amp; reasoning, AI overrides, backtests, saved strategies, current parameter settings, and the AI's long-term learning.
              </span>
              <span className="block">
                Type <strong>RESET</strong> below to confirm.
              </span>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Input
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          placeholder="Type RESET to confirm"
          className="h-9"
          data-testid="input-reset-confirm"
        />
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="button-reset-cancel">Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => { e.preventDefault(); resetMutation.mutate(); }}
            disabled={confirmText !== "RESET" || resetMutation.isPending}
            className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
            data-testid="button-reset-confirm"
          >
            {resetMutation.isPending ? "Resetting..." : "Reset Everything"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
