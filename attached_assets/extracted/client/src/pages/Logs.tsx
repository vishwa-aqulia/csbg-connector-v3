import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface RunLog {
  runId: string;
  pipelineId: string;
  startedAt: string;
  finishedAt?: string;
  status: "success" | "failed" | "running" | "skipped";
  rowsExtracted?: number;
  rowsLoaded?: number;
  message?: string;
  error?: string;
}

function formatDt(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', { 
    day: '2-digit', 
    month: '2-digit', 
    year: 'numeric', 
    hour: '2-digit', 
    minute: '2-digit',
    hour12: false 
  });
}

export default function Logs() {
  const runsQuery = useQuery<{ runs: RunLog[] }>({ queryKey: ["/api/runs"] });
  const runs = runsQuery.data?.runs || [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Activity Logs</h2>
        <p className="text-muted-foreground">Every scheduled or manual pipeline run.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
          <CardDescription>
            {runsQuery.isLoading ? "Loading…" : `${runs.length} runs`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto border rounded-lg">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Status</TableHead>
                  <TableHead>Pipeline</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead>Finished</TableHead>
                  <TableHead>Extracted</TableHead>
                  <TableHead>Loaded</TableHead>
                  <TableHead>Message</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((r) => (
                  <TableRow key={r.runId}>
                    <TableCell>
                      {r.status === "success" && (
                        <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200">Success</Badge>
                      )}
                      {r.status === "failed" && (
                        <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">Failed</Badge>
                      )}
                      {r.status === "running" && (
                        <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200">Running</Badge>
                      )}
                      {r.status === "skipped" && (
                        <Badge variant="outline">Skipped</Badge>
                      )}
                    </TableCell>
                    <TableCell className="font-medium">{r.pipelineId}</TableCell>
                    <TableCell className="text-sm">{formatDt(r.startedAt)}</TableCell>
                    <TableCell className="text-sm">{formatDt(r.finishedAt)}</TableCell>
                    <TableCell className="text-sm">{r.rowsExtracted ?? "—"}</TableCell>
                    <TableCell className="text-sm">{r.rowsLoaded ?? "—"}</TableCell>
                    <TableCell className="text-sm max-w-[420px] truncate" title={r.error || r.message}>
                      {r.error ? `❌ ${r.error}` : (r.message || "—")}
                    </TableCell>
                  </TableRow>
                ))}
                {runs.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                      No runs yet. Go to Pipelines and click “Run now”.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
