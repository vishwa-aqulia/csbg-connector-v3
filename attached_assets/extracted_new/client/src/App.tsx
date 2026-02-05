import { Switch, Route, useLocation } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { Toaster } from "@/components/ui/toaster";
import { Layout } from "@/components/Layout";
import Connections from "@/pages/Connections";
import Logs from "@/pages/Logs";
import Settings from "@/pages/Settings";
import TwoWayTest from "@/pages/TwoWayTest";
import ApiGapReport from "@/pages/ApiGapReport";
import NotFound from "@/pages/not-found";
import Setup from "@/pages/Setup";
import { useEffect } from "react";
import { isFirstRunComplete } from "@/lib/firstRun";

function Router() {
  const [location, setLocation] = useLocation();

  useEffect(() => {
    if (isFirstRunComplete()) return;
    // Only auto-redirect when landing on the main pipelines view.
    // Allow navigating to /settings during first-run to configure Commusoft + BigQuery.
    if (location === "/" || location === "/connections") setLocation("/setup");
  }, [location, setLocation]);

  return (
    <Layout>
      <Switch>
        <Route path="/setup" component={Setup} />
        <Route path="/" component={Connections} />
        <Route path="/connections" component={Connections} />
        <Route path="/logs" component={Logs} />
        <Route path="/two-way-test" component={TwoWayTest} />
        <Route path="/api-gap-report" component={ApiGapReport} />
        <Route path="/settings" component={Settings} />
        <Route component={NotFound} />
      </Switch>
    </Layout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Toaster />
      <Router />
    </QueryClientProvider>
  );
}

export default App;
