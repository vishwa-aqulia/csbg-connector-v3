import React from "react";
import { Link, useLocation } from "wouter";
import { Cable, FileText, Settings, Activity, Database, ArrowLeftRight, AlertTriangle } from "lucide-react";
import logo from "@/assets/keystone-logo.png";
import { BIGQUERY_DATASET_ID, BIGQUERY_PROJECT_ID } from "@/lib/bigqueryConfig";

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const [location] = useLocation();

  const navItems = [
    { href: "/", label: "Pipelines", icon: Cable },
    { href: "/logs", label: "Activity Logs", icon: FileText },
    { href: "/two-way-test", label: "2 Way Test", icon: ArrowLeftRight },
    { href: "/api-gap-report", label: "API Gap Report", icon: AlertTriangle },
    { href: "/settings", label: "Settings", icon: Settings },
  ];

  const pageTitle = location === "/setup" ? "Setup" : (navItems.find((i) => i.href === location)?.label || "Keystone Connector");

  return (
    <div className="min-h-screen bg-background flex font-sans">
      {/* Sidebar */}
      <aside className="w-64 border-r border-border bg-card hidden md:flex flex-col">
        <div className="h-16 flex items-center px-6 border-b border-border gap-3">
          <img src={logo} alt="Keystone Logo" className="w-8 h-8 object-contain" />
          <span className="font-display font-bold text-lg tracking-tight">Keystone Connector</span>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const isActive = location === item.href || (item.href !== "/" && location.startsWith(item.href));
            const Icon = item.icon;
            return (
              <Link key={item.href} href={item.href}>
                <span
                  className={`flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                    isActive
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <Icon size={18} />
                  {item.label}
                </span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-border">
          <div className="bg-muted/50 rounded-lg p-3 text-xs text-muted-foreground">
            <div className="flex items-center gap-2 mb-2 font-medium text-foreground">
              <Activity size={14} className="text-green-500" />
              Status
            </div>
            <p>See Pipelines for run history and next run.</p>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0">
        <header className="h-16 border-b border-border bg-card/50 backdrop-blur-sm px-6 flex items-center justify-between sticky top-0 z-10">
          <h1 className="font-display font-semibold text-xl">
            {pageTitle}
          </h1>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground bg-muted px-3 py-1.5 rounded-full">
               <Database size={14} />
               <span className="font-mono">
                 {BIGQUERY_PROJECT_ID}.{BIGQUERY_DATASET_ID}
               </span>
            </div>
          </div>
        </header>

        <div className="flex-1 p-6 md:p-8 overflow-y-auto">
          <div className="max-w-6xl mx-auto space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
