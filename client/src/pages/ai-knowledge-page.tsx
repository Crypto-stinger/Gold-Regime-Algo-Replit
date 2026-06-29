import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { Brain, RefreshCw, GraduationCap, Newspaper, LineChart, Clock, Undo2, ChevronDown, ChevronUp } from "lucide-react";

type LearnedKnowledge = {
  id: number;
  content: string;
  summary: string | null;
  ideaCount: number;
  outcomeCount: number;
  createdAt: string;
};

function formatWhen(d: string): string {
  return new Date(d).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AIKnowledgePage() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ latest: LearnedKnowledge | null; history: LearnedKnowledge[] }>({
    queryKey: ["/api/ai/learned-knowledge"],
  });

  const distill = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/ai/learned-knowledge/distill");
      return res.json();
    },
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/ai/learned-knowledge"] });
      const skipped = result?.result?.skipped;
      toast({
        title: skipped ? "Nothing new to learn yet" : "Learned edge updated",
        description: skipped
          ? `The AI kept its current knowledge (${skipped}).`
          : "The AI re-studied the latest pro ideas and its own results.",
      });
    },
    onError: (err: any) => {
      toast({ title: "Could not update", description: err.message || "Distillation failed", variant: "destructive" });
    },
  });

  const restore = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("POST", "/api/ai/learned-knowledge/restore", { id });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/ai/learned-knowledge"] });
      toast({
        title: "Version restored",
        description: "This earlier learned edge is now the current version.",
      });
    },
    onError: (err: any) => {
      toast({ title: "Could not restore", description: err.message || "Restore failed", variant: "destructive" });
    },
  });

  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const toggleExpanded = (id: number) =>
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  const latest = data?.latest;
  const history = (data?.history || []).filter((h) => h.id !== latest?.id);

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
            <GraduationCap className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-semibold leading-tight" data-testid="text-page-title">AI Learned Edge</h1>
            <p className="text-sm text-muted-foreground mt-1 max-w-xl">
              What the bot has taught itself by studying professional gold analysts and grading its own live results.
              This evolves over time and sharpens every AI answer — it never overrides your hard limits or locked strategy.
            </p>
          </div>
        </div>
        <Button
          onClick={() => distill.mutate()}
          disabled={distill.isPending}
          data-testid="button-distill"
          className="shrink-0"
        >
          <RefreshCw className={`w-4 h-4 mr-2 ${distill.isPending ? "animate-spin" : ""}`} />
          {distill.isPending ? "Studying…" : "Study now"}
        </Button>
      </div>

      {isLoading ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground" data-testid="status-loading">
            Loading learned knowledge…
          </CardContent>
        </Card>
      ) : !latest ? (
        <Card>
          <CardContent className="py-12 text-center space-y-2" data-testid="status-empty">
            <Brain className="w-8 h-8 mx-auto text-muted-foreground" />
            <p className="font-medium">Nothing learned yet</p>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              The AI will distill its first learned edge automatically once professional ideas and graded
              results are available. You can also trigger it now with “Study now”.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card data-testid="card-latest-knowledge">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <Badge variant="default" data-testid="badge-current">Current</Badge>
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {formatWhen(latest.createdAt)}
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1" data-testid="text-idea-count">
                  <Newspaper className="w-3 h-3" /> {latest.ideaCount} pro ideas
                </span>
                <span className="flex items-center gap-1" data-testid="text-outcome-count">
                  <LineChart className="w-3 h-3" /> {latest.outcomeCount} graded results
                </span>
              </div>
            </div>
            {latest.summary && (
              <p className="text-sm text-muted-foreground mt-2" data-testid="text-summary">{latest.summary}</p>
            )}
          </CardHeader>
          <CardContent>
            <pre className="whitespace-pre-wrap break-words text-sm leading-relaxed font-sans" data-testid="text-knowledge-content">
              {latest.content}
            </pre>
          </CardContent>
        </Card>
      )}

      {history.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Earlier versions</h2>
          {history.map((h) => (
            <Card key={h.id} data-testid={`card-history-${h.id}`}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Clock className="w-3 h-3" /> {formatWhen(h.createdAt)}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">
                      {h.ideaCount} ideas · {h.outcomeCount} results
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => toggleExpanded(h.id)}
                      data-testid={`button-toggle-content-${h.id}`}
                      aria-expanded={!!expanded[h.id]}
                    >
                      {expanded[h.id] ? (
                        <>
                          <ChevronUp className="w-3 h-3 mr-1.5" />
                          Hide full text
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3 h-3 mr-1.5" />
                          Read full text
                        </>
                      )}
                    </Button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={restore.isPending}
                          data-testid={`button-restore-${h.id}`}
                        >
                          <Undo2 className="w-3 h-3 mr-1.5" />
                          Restore this version
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent data-testid={`dialog-restore-${h.id}`}>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Restore this learned edge?</AlertDialogTitle>
                          <AlertDialogDescription>
                            This will replace the AI's current learned edge with the version from{" "}
                            <span className="font-medium text-foreground">{formatWhen(h.createdAt)}</span>
                            {h.summary ? <> — “{h.summary}”</> : null}. The learned edge shapes every AI
                            answer, so it will change what the bot believes. You can switch back at any time.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel data-testid={`button-cancel-restore-${h.id}`}>
                            Cancel
                          </AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => restore.mutate(h.id)}
                            data-testid={`button-confirm-restore-${h.id}`}
                          >
                            Restore this version
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </div>
                {h.summary && <p className="text-sm text-muted-foreground mt-1">{h.summary}</p>}
              </CardHeader>
              {expanded[h.id] && (
                <CardContent>
                  <pre
                    className="whitespace-pre-wrap break-words text-sm leading-relaxed font-sans max-h-96 overflow-y-auto"
                    data-testid={`text-history-content-${h.id}`}
                  >
                    {h.content}
                  </pre>
                </CardContent>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
