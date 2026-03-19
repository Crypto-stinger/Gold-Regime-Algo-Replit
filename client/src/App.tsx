import { Switch, Route, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import DashboardPage from "@/pages/dashboard-page";
import BacktestPage from "@/pages/backtest-page";
import TradesPage from "@/pages/trades-page";
import AdvisorPage from "@/pages/advisor-page";
import StrategyPage from "@/pages/strategy-page";
import LiveTradingPage from "@/pages/live-trading-page";
import NotFound from "@/pages/not-found";

function Router() {
  return (
    <Switch>
      <Route path="/" component={DashboardPage} />
      <Route path="/backtest" component={BacktestPage} />
      <Route path="/trades" component={TradesPage} />
      <Route path="/advisor" component={AdvisorPage} />
      <Route path="/strategy" component={StrategyPage} />
      <Route path="/live-trading" component={LiveTradingPage} />
      <Route component={NotFound} />
    </Switch>
  );
}

function AppLayout() {
  const [location] = useLocation();
  const isLivePage = location === "/live-trading";

  const style = {
    "--sidebar-width": "15rem",
    "--sidebar-width-icon": "3.5rem",
  };

  return (
    <SidebarProvider style={style as React.CSSProperties}>
      <div className={`flex h-screen w-full ${isLivePage ? "lt-dark-shell" : ""}`}>
        <AppSidebar isLivePage={isLivePage} />
        <div className="flex flex-col flex-1 min-w-0">
          <header className={`flex items-center justify-between px-4 py-2 border-b shrink-0 ${
            isLivePage
              ? "bg-[#0a0e14] border-[#1a2030]"
              : "bg-background/95 backdrop-blur-sm"
          }`}>
            <SidebarTrigger data-testid="button-sidebar-toggle" className={isLivePage ? "text-[#8899aa] hover:text-white" : ""} />
            {!isLivePage && <ThemeToggle />}
          </header>
          <main className="flex-1 overflow-hidden">
            <Router />
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AppLayout />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
