import { Link, useLocation } from "wouter";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { BarChart3, FlaskConical, List, BookOpen, TrendingUp, Brain, Radio } from "lucide-react";

const navItems = [
  { title: "Dashboard", url: "/", icon: BarChart3 },
  { title: "Run Backtest", url: "/backtest", icon: FlaskConical },
  { title: "Trade Log", url: "/trades", icon: List },
  { title: "AI Advisor", url: "/advisor", icon: Brain },
  { title: "Strategy", url: "/strategy", icon: BookOpen },
  { title: "Live Trading", url: "/live-trading", icon: Radio },
];

export function AppSidebar({ isLivePage = false }: { isLivePage?: boolean }) {
  const [location] = useLocation();

  return (
    <Sidebar className={isLivePage ? "lt-sidebar-dark" : ""}>
      <SidebarHeader className="px-4 py-5">
        <div className="flex items-center gap-2.5">
          <div className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${isLivePage ? "bg-[#00e5ff]" : "bg-primary"}`}>
            <TrendingUp className={`w-4 h-4 ${isLivePage ? "text-black" : "text-primary-foreground"}`} />
          </div>
          <div>
            <div className={`font-semibold text-sm leading-tight ${isLivePage ? "text-white" : ""}`}>Gold Regime Lab</div>
            <div className={`text-xs leading-tight ${isLivePage ? "text-[#556677]" : "text-muted-foreground"}`}>XAUUSD Strategy</div>
          </div>
        </div>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel className={isLivePage ? "text-[#445566]" : ""}>Navigation</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => {
                const isActive = location === item.url || (item.url !== "/" && location.startsWith(item.url));
                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton asChild data-active={isActive} className={isLivePage ? "lt-sidebar-btn" : ""}>
                      <Link href={item.url}>
                        <item.icon className="w-4 h-4" />
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="px-4 py-3">
        <div className={`text-xs ${isLivePage ? "text-[#556677]" : "text-muted-foreground"}`}>
          <div className={`font-medium mb-0.5 ${isLivePage ? "text-[#8899aa]" : "text-foreground/70"}`}>Strategy Params</div>
          <div className="space-y-0.5">
            <div>Timeframe: H4 regime / H1 exec</div>
            <div>Default R:R = 4:1</div>
            <div>ATR period = 14</div>
          </div>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
