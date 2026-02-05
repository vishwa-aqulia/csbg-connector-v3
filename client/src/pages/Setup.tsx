import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { CheckCircle, Circle, ExternalLink, Loader2, RefreshCw, XCircle } from "lucide-react";
import { BIGQUERY_DATASET_ID, BIGQUERY_PROJECT_ID } from "@/lib/bigqueryConfig";
import { resetFirstRun, markFirstRunComplete } from "@/lib/firstRun";

type StepStatus = "pending" | "ok" | "bad";

function StepIcon({ status }: { status: StepStatus }) {
  if (status === "ok") return <CheckCircle className="h-5 w-5 text-emerald-600" />;
  if (status === "bad") return <XCircle className="h-5 w-5 text-rose-600" />;
  return <Circle className="h-5 w-5 text-slate-400" />;
}

export default function Setup() {
  const [, setLocation] = useLocation();

  const [loading, setLoading] = useState(false);
  const [secrets, setSecrets] = useState<{
    hasCommusoftAuth: boolean;
    hasBigQueryServiceAccountJson: boolean;
  } | null>(null);
  const [testCommusoft, setTestCommusoft] = useState<{
    status: "idle" | "testing" | "success" | "error";
    message?: string;
  }>({ status: "idle" });

  const commusoftAuthStep: StepStatus = useMemo(() => {
    if (!secrets) return "pending";
    return secrets.hasCommusoftAuth ? "ok" : "bad";
  }, [secrets]);

  const bqStep: StepStatus = useMemo(() => {
    if (!secrets) return "pending";
    return secrets.hasBigQueryServiceAccountJson ? "ok" : "bad";
  }, [secrets]);

  const loadStatus = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/settings");
      const data = await res.json();
      const sec = data?.secrets || {};
      setSecrets({
        hasCommusoftAuth: Boolean(sec.hasCommusoftAuth),
        hasBigQueryServiceAccountJson: Boolean(sec.hasBigQueryServiceAccountJson),
      });
    } catch (e) {
      setSecrets({
        hasCommusoftAuth: false,
        hasBigQueryServiceAccountJson: false,
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const runCommusoftTest = async () => {
    setTestCommusoft({ status: "testing" });
    try {
      const res = await fetch("/api/test-commusoft", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        const msg = data?.error || "Commusoft test failed. Check Base URL, auth mode and token secrets.";
        setTestCommusoft({ status: "error", message: msg });
        return;
      }
      setTestCommusoft({
        status: "success",
        message: `Connected. Endpoint: ${data.endpointUsed || "Users"}`,
      });
    } catch (e: any) {
      setTestCommusoft({ status: "error", message: e?.message || "Commusoft test failed." });
    }
  };

  const handleComplete = () => {
    markFirstRunComplete();
    setLocation("/");
  };

  const handleReset = () => {
    resetFirstRun();
    setSecrets(null);
    setTestCommusoft({ status: "idle" });
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="secondary">First run</Badge>
            <Badge variant="outline">Commusoft → BigQuery</Badge>
          </div>
          <h1 className="mt-3 text-3xl font-bold tracking-tight">Setup checklist</h1>
          <p className="mt-2 text-muted-foreground">
            This app ingests Commusoft “truth” into BigQuery and processes the Scheduler outbox{" "}
            <span className="font-mono">publish_queue</span>.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleReset} type="button">
            Reset
          </Button>
          <Button onClick={loadStatus} type="button" disabled={loading}>
            {loading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Checking…
              </>
            ) : (
              <>
                <RefreshCw className="mr-2 h-4 w-4" />
                Check status
              </>
            )}
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Required</CardTitle>
          <CardDescription>Secrets + fixed BigQuery destination.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <StepIcon status={commusoftAuthStep} />
              <div>
                <div className="font-medium">Commusoft auth secrets</div>
                <div className="text-sm text-muted-foreground">
                  Provide one of: <span className="font-mono">COMMUSOFT_TOKEN</span> or{" "}
                  <span className="font-mono">COMMUSOFT_API_TOKEN</span> +{" "}
                  <span className="font-mono">COMMUSOFT_USER_TOKEN</span> (or{" "}
                  <span className="font-mono">COMMUSOFT_PASSWORD</span> for app-token flow).
                </div>
              </div>
            </div>
            <Button
              variant="outline"
              onClick={runCommusoftTest}
              type="button"
              disabled={testCommusoft.status === "testing"}
            >
              {testCommusoft.status === "testing" ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Testing…
                </>
              ) : (
                <>
                  <ExternalLink className="mr-2 h-4 w-4" />
                  Test Commusoft
                </>
              )}
            </Button>
          </div>

          {testCommusoft.message ? (
            <Alert variant={testCommusoft.status === "success" ? "default" : "destructive"}>
              <AlertTitle>
                {testCommusoft.status === "success" ? "Commusoft OK" : "Commusoft problem"}
              </AlertTitle>
              <AlertDescription>{testCommusoft.message}</AlertDescription>
            </Alert>
          ) : null}

          <Separator />

          <div className="flex items-start gap-3">
            <StepIcon status={bqStep} />
            <div>
              <div className="font-medium">BigQuery service account JSON</div>
              <div className="text-sm text-muted-foreground">
                Needs env var <span className="font-mono">BIGQUERY_SERVICE_ACCOUNT_JSON</span> (or{" "}
                <span className="font-mono">BIGQUERY_SERVICE_ACCOUNT_KEY</span>). Target:{" "}
                <span className="font-mono">
                  {BIGQUERY_PROJECT_ID}.{BIGQUERY_DATASET_ID}
                </span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Next</CardTitle>
          <CardDescription>Configure + run pipelines.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert>
            <AlertTitle>Publish queue processing</AlertTitle>
            <AlertDescription>
              Only rows with <span className="font-mono">status = "PENDING"</span> are processed. Schedules for the{" "}
              <span className="font-mono">publishQueue</span> pipeline must be on 30-minute boundaries.
            </AlertDescription>
          </Alert>

          <div className="flex flex-col gap-3 sm:flex-row">
            <Button asChild>
              <Link href="/settings">Open Settings</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/connections">Open Pipelines</Link>
            </Button>
            <Button variant="secondary" onClick={handleComplete} type="button">
              Mark setup complete
            </Button>
          </div>

          <div className="text-sm text-muted-foreground">
            See <span className="font-mono">OPERATIONS.md</span> for deployment notes and environment variables.
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
