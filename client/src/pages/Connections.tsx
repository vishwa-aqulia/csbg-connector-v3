import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { CalendarClock, Play, Eye, Settings2, Plus, ArrowRight, Loader2, RefreshCw, AlertTriangle, Check } from "lucide-react";

type PipelineId = "engineers" | "diaryExtract" | "salesOpportunities" | string;

interface PipelineSchedule {
  pipelineId: PipelineId;
  enabled: boolean;
  cron: string;
  timezone: string;
  updatedAt: string;
  nextRunAt?: string;
  lastRunAt?: string;
}

interface PipelineMeta {
  id: PipelineId;
  name: string;
  description: string;
  direction: "one_way" | "two_way";
  status: "ready" | "coming_soon";
  schedule: PipelineSchedule | null;
}

interface EngineersPreviewRow {
  engineer_id: number;
  first_name: string;
  surname: string;
  address_line1: string | null;
  postcode: string | null;
  mobile: string | null;
  telephone: string | null;
  user_type: string | null;
  skills: string;
  shift_name: string | null;
  shift_id: number | null;
  sun_start: string | null; sun_end: string | null;
  mon_start: string | null; mon_end: string | null;
  tue_start: string | null; tue_end: string | null;
  wed_start: string | null; wed_end: string | null;
  thu_start: string | null; thu_end: string | null;
  fri_start: string | null; fri_end: string | null;
  sat_start: string | null; sat_end: string | null;
  extracted_at: string;
}

interface EngineersPreview {
  rows: EngineersPreviewRow[];
  stats: any;
  diagnostics?: any;
}

interface DiaryEventRow {
  diary_id: number;
  from_datetime: string;
  to_datetime: string;
  scheduled_minutes: number;
  engineer_id: number;
  engineer_name: string;
  engineer_surname: string;
  description: string;
  event_type: number;
  locked: boolean;
}

interface DiaryPreview {
  rows: DiaryEventRow[];
  stats: any;
}

interface SalesPreview {
  rows: any[];
  stats: any;
  missingFields?: any[];
  endpointsUsed?: string[];
}

interface DataAlert {
  id: string;
  alertType: string;
  entityType: string;
  entityId: number | null;
  entityName: string | null;
  message: string;
  details: any;
  status: string;
  createdAt: string;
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

function buildCronFromUi(
  mode: string,
  opts: {
    everyHours?: number;
    dailyTime?: string;
    weeklyTime?: string;
    weeklyDays?: number[];
    customCron?: string;
  }
): string {
  if (mode === "off") return "";
  if (mode === "every_n_hours") {
    const n = Math.max(1, Math.min(24, Number(opts.everyHours || 1)));
    return `0 */${n} * * *`;
  }
  if (mode === "daily") {
    const [hh, mm] = String(opts.dailyTime || "03:00").split(":");
    return `${Number(mm || 0)} ${Number(hh || 3)} * * *`;
  }
  if (mode === "weekly") {
    const [hh, mm] = String(opts.weeklyTime || "03:00").split(":");
    const days = (opts.weeklyDays || [1]).join(","); // 0=Sun .. 6=Sat
    return `${Number(mm || 0)} ${Number(hh || 3)} * * ${days}`;
  }
  // custom
  return String(opts.customCron || "").trim();
}

function inferModeFromCron(cron: string): { mode: string; everyHours?: number; dailyTime?: string; weeklyTime?: string; weeklyDays?: number[] } {
  const c = (cron || "").trim();
  const parts = c.split(/\s+/);
  if (parts.length !== 5) return { mode: "custom" };
  const [min, hour, dom, mon, dow] = parts;
  if (dom === "*" && mon === "*" && dow === "*" && min === "0" && hour.startsWith("*/")) {
    const n = Number(hour.replace("*/", ""));
    if (Number.isFinite(n)) return { mode: "every_n_hours", everyHours: n };
  }
  if (dom === "*" && mon === "*" && Number.isFinite(Number(hour)) && Number.isFinite(Number(min))) {
    const time = `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    if (dow === "*") {
      return { mode: "daily", dailyTime: time };
    }
    const dayNums = dow.split(",").map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 6);
    if (dayNums.length > 0) {
      return { mode: "weekly", weeklyTime: time, weeklyDays: dayNums.sort((a, b) => a - b) };
    }
  }
  return { mode: "custom" };
}

function ScheduleDialog({
  open,
  onOpenChange,
  pipeline,
  onSave
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  pipeline: PipelineMeta;
  onSave: (schedule: PipelineSchedule) => void;
}) {
  const { toast } = useToast();

  const computeInitial = useCallback(() => {
    const s = pipeline.schedule;
    const inferred = inferModeFromCron(s?.cron || "");
    return {
      enabled: s?.enabled ?? false,
      timezone: s?.timezone || "Europe/London",
      mode: inferred.mode,
      everyHours: inferred.everyHours ?? 1,
      dailyTime: inferred.dailyTime ?? "03:00",
      weeklyTime: inferred.weeklyTime ?? "03:00",
      weeklyDays: inferred.weeklyDays ?? [1],
      customCron: s?.cron || "0 3 * * *",
    };
  }, [pipeline]);

  const [enabled, setEnabled] = useState<boolean>(false);
  const [timezone, setTimezone] = useState<string>("Europe/London");
  const [mode, setMode] = useState<string>("custom");
  const [everyHours, setEveryHours] = useState<number>(1);
  const [dailyTime, setDailyTime] = useState<string>("03:00");
  const [weeklyTime, setWeeklyTime] = useState<string>("03:00");
  const [weeklyDays, setWeeklyDays] = useState<number[]>([1]);
  const [customCron, setCustomCron] = useState<string>("0 3 * * *");

  useEffect(() => {
    const init = computeInitial();
    setEnabled(init.enabled);
    setTimezone(init.timezone);
    setMode(init.mode);
    setEveryHours(init.everyHours);
    setDailyTime(init.dailyTime);
    setWeeklyTime(init.weeklyTime);
    setWeeklyDays(init.weeklyDays);
    setCustomCron(init.customCron);
  }, [computeInitial]);

  const [isSaving, setIsSaving] = useState(false);
  
  const handleSave = async () => {
    const cron = buildCronFromUi(mode, { everyHours, dailyTime, weeklyTime, weeklyDays, customCron });
    if (!cron && enabled) {
        toast({ title: "Error", description: "Schedule is enabled but cron is blank.", variant: "destructive" });
        return;
    }
    
    setIsSaving(true);
    try {
      const res = await fetch(`/api/pipelines/${pipeline.id}/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled,
          cron: cron || "0 3 * * *",
          timezone,
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save schedule');
      
      onSave(data.schedule);
      toast({ title: "Schedule saved", description: `${pipeline.name} schedule updated and will run automatically.` });
      onOpenChange(false);
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Failed to save schedule", variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  };

  const dayOptions = [
    { v: 0, label: "Sun" },
    { v: 1, label: "Mon" },
    { v: 2, label: "Tue" },
    { v: 3, label: "Wed" },
    { v: 4, label: "Thu" },
    { v: 5, label: "Fri" },
    { v: 6, label: "Sat" },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Schedule: {pipeline.name}</DialogTitle>
          <DialogDescription>
            Run manually any time, or set an automatic schedule. In production (Cloud Run), call <code>/api/scheduler/tick</code> via Cloud Scheduler.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <div className="font-medium">Enabled</div>
              <div className="text-sm text-muted-foreground">When enabled, this pipeline can run on schedule.</div>
            </div>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Timezone</Label>
              <Input value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="Europe/London" />
            </div>

            <div className="space-y-2">
              <Label>Schedule type</Label>
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="off">Off (manual only)</SelectItem>
                  <SelectItem value="every_n_hours">Every N hours</SelectItem>
                  <SelectItem value="daily">Daily at time</SelectItem>
                  <SelectItem value="weekly">Weekly (selected days)</SelectItem>
                  <SelectItem value="custom">Custom cron</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {mode === "every_n_hours" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Every (hours)</Label>
                <Input type="number" min={1} max={24} value={everyHours} onChange={(e) => setEveryHours(Number(e.target.value || 1))} />
              </div>
              <div className="space-y-2">
                <Label>Preview cron</Label>
                <Input value={buildCronFromUi(mode, { everyHours })} readOnly />
              </div>
            </div>
          )}

          {mode === "daily" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Time (HH:MM)</Label>
                <Input value={dailyTime} onChange={(e) => setDailyTime(e.target.value)} placeholder="03:00" />
              </div>
              <div className="space-y-2">
                <Label>Preview cron</Label>
                <Input value={buildCronFromUi(mode, { dailyTime })} readOnly />
              </div>
            </div>
          )}

          {mode === "weekly" && (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label>Days</Label>
                <div className="flex flex-wrap gap-3">
                  {dayOptions.map((d) => {
                    const checkId = `day-${d.v}`;
                    return (
                      <div key={d.v} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          id={checkId}
                          checked={weeklyDays.includes(d.v)}
                          onCheckedChange={(checked) => {
                            setWeeklyDays((prev) => {
                              if (checked) return Array.from(new Set([...prev, d.v])).sort((a, b) => a - b);
                              return prev.filter((x) => x !== d.v);
                            });
                          }}
                          data-testid={`checkbox-day-${d.label.toLowerCase()}`}
                        />
                        <Label htmlFor={checkId} className="font-normal cursor-pointer">{d.label}</Label>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Time (HH:MM)</Label>
                  <Input value={weeklyTime} onChange={(e) => setWeeklyTime(e.target.value)} placeholder="03:00" />
                </div>
                <div className="space-y-2">
                  <Label>Preview cron</Label>
                  <Input value={buildCronFromUi(mode, { weeklyDays, weeklyTime })} readOnly />
                </div>
              </div>
            </div>
          )}

          {mode === "custom" && (
            <div className="space-y-2">
              <Label>Cron (5 parts)</Label>
              <Input value={customCron} onChange={(e) => setCustomCron(e.target.value)} placeholder="0 3 * * *" />
              <div className="text-xs text-muted-foreground">
                Example: <code>0 3 * * *</code> (daily 03:00), <code>0 */1 * * *</code> (hourly).
              </div>
            </div>
          )}

          <div className="rounded-lg bg-muted p-3 text-sm">
            <div className="font-medium">Current schedule</div>
            <div className="mt-1 grid grid-cols-1 md:grid-cols-2 gap-2">
              <div><span className="text-muted-foreground">Last run:</span> {formatDt(pipeline.schedule?.lastRunAt)}</div>
              <div><span className="text-muted-foreground">Next run:</span> {formatDt(pipeline.schedule?.nextRunAt)}</div>
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>Cancel</Button>
          <Button onClick={handleSave} disabled={isSaving}>
            {isSaving ? "Saving..." : "Save schedule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreatePipelineDialog({
  open,
  onOpenChange,
  onCreate
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreate: (pipeline: PipelineMeta) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [direction, setDirection] = useState<"one_way" | "two_way">("one_way");

  const handleCreate = () => {
    if (!name) return;
    onCreate({
      id: name.toLowerCase().replace(/\s+/g, "-"),
      name,
      description,
      direction,
      status: "ready",
      schedule: null
    });
    onOpenChange(false);
    setName("");
    setDescription("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create New Pipeline</DialogTitle>
          <DialogDescription>Add a new data synchronization pipeline.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label>Pipeline Name</Label>
            <Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Invoices Sync" />
          </div>
          <div className="space-y-2">
            <Label>Description</Label>
            <Input value={description} onChange={e => setDescription(e.target.value)} placeholder="e.g. Syncs invoices to BigQuery" />
          </div>
          <div className="space-y-2">
            <Label>Direction</Label>
            <Select value={direction} onValueChange={(v: any) => setDirection(v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="one_way">One Way (Commusoft → BigQuery)</SelectItem>
                <SelectItem value="two_way">Two Way (Sync Back)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleCreate}>Create Pipeline</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Connections() {
  const { toast } = useToast();
  const [pipelines, setPipelines] = useState<PipelineMeta[]>([]);
  const [pipelinesLoading, setPipelinesLoading] = useState(true);
  const [scheduleFor, setScheduleFor] = useState<PipelineMeta | null>(null);
  const [previewFor, setPreviewFor] = useState<PipelineId | null>(null);
  const [engineersPreview, setEngineersPreview] = useState<EngineersPreview | null>(null);
  const [diaryPreview, setDiaryPreview] = useState<DiaryPreview | null>(null);
  const [salesPreview, setSalesPreview] = useState<SalesPreview | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [isLoading, setIsLoading] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<DataAlert[]>([]);
  const [isResolvingAlert, setIsResolvingAlert] = useState<string | null>(null);

  const fetchAlerts = async () => {
    try {
      const res = await fetch('/api/alerts?status=pending');
      const data = await res.json();
      if (res.ok && data.alerts) {
        setAlerts(data.alerts);
      }
    } catch (e) {
      console.error('Failed to fetch alerts:', e);
    }
  };

  const resolveAlert = async (alertId: string) => {
    setIsResolvingAlert(alertId);
    try {
      const res = await fetch(`/api/alerts/${alertId}/resolve`, { method: 'PUT' });
      if (res.ok) {
        setAlerts(prev => prev.filter(a => a.id !== alertId));
        toast({ title: "Alert resolved", description: "The alert has been marked as resolved." });
      }
    } catch (e: any) {
      toast({ title: "Error", description: "Failed to resolve alert", variant: "destructive" });
    } finally {
      setIsResolvingAlert(null);
    }
  };

  useEffect(() => {
    fetchAlerts();
    // Fetch pipeline registry + schedules from API (source of truth)
    const fetchPipelines = async () => {
      setPipelinesLoading(true);
      try {
        const res = await fetch('/api/pipelines');
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !Array.isArray(data.pipelines)) {
          throw new Error(data.error || 'Failed to fetch pipelines');
        }
        setPipelines(data.pipelines);
      } catch (e) {
        console.error('Failed to fetch pipelines:', e);
        toast({ title: "Error", description: "Failed to load pipelines from the API.", variant: "destructive" });
        setPipelines([]);
      } finally {
        setPipelinesLoading(false);
      }
    };
    fetchPipelines();
  }, []);

  const handleSyncNow = async () => {
    setIsSyncing(true);
    try {
      // Step 1: Sync users to local database
      const res = await fetch('/api/sync/users', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Sync failed');
      }
      setLastSyncTime(new Date().toISOString());
      
      // Refresh alerts to show any new issues detected during sync
      await fetchAlerts();
      
      // Step 2: Also run the engineers pipeline to BigQuery
      const pipelineRes = await fetch('/api/pipelines/engineers/run', { method: 'POST' });
      const pipelineData = await pipelineRes.json();
      
      if (!pipelineRes.ok) {
        // Show local sync success but warn about BigQuery failure
        toast({
          title: "Data synced from Commusoft",
          description: `Updated ${data.usersUpdated ?? 0} users locally. BigQuery sync failed: ${pipelineData.error || 'Unknown error'}`,
          variant: "destructive",
        });
        return;
      }
      
      let desc = `Synced ${data.usersUpdated ?? 0} users. Loaded ${pipelineData.rowsLoaded ?? 0} engineers to BigQuery.`;
      if (data.alertsCreated > 0) {
        desc += ` ${data.alertsCreated} issue(s) need your attention.`;
      }
      
      toast({
        title: "Data synced to BigQuery",
        description: desc,
      });
      
      // Update the pipeline's last run time in the UI
      setPipelines(prev => prev.map(p => 
        p.id === 'engineers' ? { ...p, schedule: p.schedule ? { ...p.schedule, lastRunAt: new Date().toISOString() } : null } : p
      ));
    } catch (e: any) {
      console.error(e);
      toast({ title: "Sync failed", description: e?.message || String(e), variant: "destructive" });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRun = async (id: PipelineId) => {
    setIsLoading(id);
    try {
      const res = await fetch(`/api/pipelines/${id}/run`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Run failed");
      }
      toast({
        title: "Pipeline ran successfully",
        description: `${id}: Extracted ${data.rowsExtracted ?? 0} rows, loaded ${data.rowsLoaded ?? 0} to BigQuery`,
      });
      setPipelines(prev => prev.map(p => 
        p.id === id ? { ...p, schedule: p.schedule ? { ...p.schedule, lastRunAt: new Date().toISOString() } : null } : p
      ));
    } catch (e: any) {
      console.error(e);
      toast({ title: "Run failed", description: e?.message || String(e), variant: "destructive" });
    } finally {
      setIsLoading(null);
    }
  };

  const handlePreview = async (id: PipelineId) => {
    setIsLoading(id);
    try {
      const res = await fetch(`/api/pipelines/${id}/preview`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Preview failed");
      }
      if (id === "engineers") {
        setEngineersPreview(data);
        if (!data.rows || data.rows.length === 0) {
          toast({ 
            title: "No Data", 
            description: "No engineers found. Check your Commusoft API connection and credentials.", 
            variant: "default" 
          });
        } else {
          toast({ title: "Preview loaded", description: `Found ${data.rows.length} engineers from Commusoft API` });
        }
      } else if (id === "diaryExtract") {
        setDiaryPreview(data);
        if (!data.rows || data.rows.length === 0) {
          toast({ 
            title: "No Data", 
            description: "No diary events found. Check your date range and API connection.", 
            variant: "default" 
          });
        } else {
          toast({ title: "Preview loaded", description: `Found ${data.rows.length} diary events from Commusoft API` });
        }
      } else if (id === "salesOpportunities") {
        setSalesPreview(data);
        toast({ title: "Preview loaded", description: `Found ${data.rows?.length || 0} sales opportunities from Commusoft API` });
      } else {
        toast({ title: "Preview available", description: "Preview data loaded for " + id });
      }
    } catch (e: any) {
      console.error(e);
      toast({ title: "Error", description: "Failed to fetch preview: " + e?.message, variant: "destructive" });
    } finally {
      setIsLoading(null);
    }
  };

  const handleSaveSchedule = (schedule: PipelineSchedule) => {
      setPipelines(prev => prev.map(p => 
          p.id === schedule.pipelineId ? { ...p, schedule } : p
      ));
  };

  const handleCreatePipeline = (newPipeline: PipelineMeta) => {
      setPipelines(prev => [...prev, newPipeline]);
      toast({ title: "Pipeline created", description: `${newPipeline.name} has been added.` });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Pipelines</h2>
          <p className="text-muted-foreground">
            Commusoft → BigQuery. Manage data synchronization tasks.
          </p>
        </div>
        <div className="flex gap-2">
          <Button 
            onClick={handleSyncNow} 
            disabled={isSyncing}
            variant="default"
            className="bg-blue-600 hover:bg-blue-700"
            data-testid="button-sync-now"
          >
            {isSyncing ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            Data changed - Sync now
          </Button>
          <Button disabled variant="outline">
            <Plus className="h-4 w-4 mr-2" />
            Create Pipeline (coming soon)
          </Button>
        </div>
      </div>
      
      {lastSyncTime && (
        <div className="text-sm text-muted-foreground">
          Last sync: {formatDt(lastSyncTime)}
        </div>
      )}

      {alerts.length > 0 && (
        <Card className="border-amber-200 bg-amber-50">
          <CardHeader className="pb-2">
            <CardTitle className="text-amber-800 flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" />
              Attention Required ({alerts.length} issue{alerts.length > 1 ? 's' : ''})
            </CardTitle>
            <CardDescription className="text-amber-700">
              The system detected changes that need your attention.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {alerts.map(alert => (
              <div key={alert.id} className="flex items-start justify-between gap-4 p-3 bg-white rounded-lg border border-amber-200">
                <div className="flex-1">
                  <div className="font-medium text-amber-900">{alert.entityName}</div>
                  <div className="text-sm text-amber-800 mt-1">{alert.message}</div>
                  <div className="text-xs text-amber-600 mt-1">Detected: {formatDt(alert.createdAt)}</div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => resolveAlert(alert.id)}
                  disabled={isResolvingAlert === alert.id}
                  className="border-amber-300 text-amber-700 hover:bg-amber-100"
                >
                  {isResolvingAlert === alert.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="h-4 w-4 mr-1" />
                  )}
                  Resolve
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4">
        {pipelinesLoading ? (
          <Card>
            <CardHeader>
              <CardTitle>Loading pipelines…</CardTitle>
              <CardDescription>Fetching pipeline registry and schedules.</CardDescription>
            </CardHeader>
          </Card>
        ) : pipelines.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>No pipelines</CardTitle>
              <CardDescription>Could not load pipelines from the API.</CardDescription>
            </CardHeader>
          </Card>
        ) : (
          pipelines.map((p) => (
            <Card key={p.id}>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2">
                  {p.name}
                  {p.status === "ready" ? (
                    <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200">Ready</Badge>
                  ) : (
                    <Badge variant="outline" className="bg-slate-50 text-slate-700 border-slate-200">Coming soon</Badge>
                  )}
                  {p.direction === "two_way" ? (
                    <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200">2‑way</Badge>
                  ) : (
                    <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-200">1‑way</Badge>
                  )}
                </CardTitle>
                <CardDescription className="mt-1">{p.description}</CardDescription>

                <div className="mt-3 flex flex-wrap gap-3 text-sm text-muted-foreground">
                  <div className="flex items-center gap-2"><CalendarClock className="h-4 w-4" /> Next: {formatDt(p.schedule?.nextRunAt)}</div>
                  <div className="flex items-center gap-2"><CalendarClock className="h-4 w-4" /> Last: {formatDt(p.schedule?.lastRunAt)}</div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className={p.schedule?.enabled ? "bg-green-50 text-green-700 border-green-200" : ""}>
                      {p.schedule?.enabled ? "Scheduled" : "Manual"}
                    </Badge>
                    <span className="text-xs">{p.schedule?.cron}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setPreviewFor(p.id);
                    handlePreview(p.id);
                  }}
                  disabled={isLoading === p.id}
                >
                  <Eye className="h-4 w-4 mr-2" />
                  Preview
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setScheduleFor(p)}
                >
                  <Settings2 className="h-4 w-4 mr-2" />
                  Schedule
                </Button>
                <Button
                  onClick={() => handleRun(p.id)}
                  disabled={isLoading === p.id}
                >
                  <Play className="h-4 w-4 mr-2" />
                  Run now
                </Button>
              </div>
            </CardHeader>

            {p.id === "engineers" && engineersPreview && previewFor === "engineers" && (
              <CardContent className="space-y-4">
                <div className="rounded-lg bg-muted p-3 text-sm">
                  <div className="font-medium">Preview stats</div>
                  <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-2">
                    <div><span className="text-muted-foreground">Users fetched:</span> {engineersPreview.stats?.usersFetched ?? "—"}</div>
                    <div><span className="text-muted-foreground">Engineers (on diary):</span> {engineersPreview.stats?.engineersIncluded ?? "—"}</div>
                    <div><span className="text-muted-foreground">With skills:</span> {engineersPreview.stats?.skillsLinked ?? "—"}</div>
                    <div><span className="text-muted-foreground">With shifts:</span> {engineersPreview.stats?.shiftsLinked ?? "—"}</div>
                  </div>
                  {engineersPreview.diagnostics && (
                    <div className="mt-4 border-t pt-2">
                      <div className="font-medium mb-1">Diagnostics (First row detected headers)</div>
                      <div className="text-xs font-mono space-y-1 max-h-40 overflow-y-auto">
                        <div>Users ({engineersPreview.diagnostics.users.count}): {JSON.stringify(engineersPreview.diagnostics.users.headers)}</div>
                        <div>Skills ({engineersPreview.diagnostics.skills.count}): {JSON.stringify(engineersPreview.diagnostics.skills.headers)}</div>
                        <div>MappingSkills ({engineersPreview.diagnostics.mappingSkills.count}): {JSON.stringify(engineersPreview.diagnostics.mappingSkills.headers)}</div>
                        <div>EngineerShifts ({engineersPreview.diagnostics.engineerShifts.count}): {JSON.stringify(engineersPreview.diagnostics.engineerShifts.headers)}</div>
                        <div>Shifts ({engineersPreview.diagnostics.shifts.count}): {JSON.stringify(engineersPreview.diagnostics.shifts.headers)}</div>
                        <div>ShiftSchedules ({engineersPreview.diagnostics.shiftSchedules.count}): {JSON.stringify(engineersPreview.diagnostics.shiftSchedules.headers)}</div>
                      </div>
                    </div>
                  )}
                </div>

                <ScrollArea className="h-[500px] w-full border rounded-lg">
                  <div className="min-w-[2200px]">
                    <Table>
                      <TableHeader className="sticky top-0 bg-background z-10">
                        <TableRow>
                          <TableHead className="whitespace-nowrap">ID</TableHead>
                          <TableHead className="whitespace-nowrap">First</TableHead>
                          <TableHead className="whitespace-nowrap">Surname</TableHead>
                          <TableHead className="whitespace-nowrap">Address</TableHead>
                          <TableHead className="whitespace-nowrap">Postcode</TableHead>
                          <TableHead className="whitespace-nowrap">Mobile</TableHead>
                          <TableHead className="whitespace-nowrap">Telephone</TableHead>
                          <TableHead className="whitespace-nowrap">User Type</TableHead>
                          <TableHead className="whitespace-nowrap">Skills</TableHead>
                          <TableHead className="whitespace-nowrap">Shift</TableHead>
                          <TableHead className="whitespace-nowrap">Sun start</TableHead>
                          <TableHead className="whitespace-nowrap">Sun end</TableHead>
                          <TableHead className="whitespace-nowrap">Mon start</TableHead>
                          <TableHead className="whitespace-nowrap">Mon end</TableHead>
                          <TableHead className="whitespace-nowrap">Tue start</TableHead>
                          <TableHead className="whitespace-nowrap">Tue end</TableHead>
                          <TableHead className="whitespace-nowrap">Wed start</TableHead>
                          <TableHead className="whitespace-nowrap">Wed end</TableHead>
                          <TableHead className="whitespace-nowrap">Thu start</TableHead>
                          <TableHead className="whitespace-nowrap">Thu end</TableHead>
                          <TableHead className="whitespace-nowrap">Fri start</TableHead>
                          <TableHead className="whitespace-nowrap">Fri end</TableHead>
                          <TableHead className="whitespace-nowrap">Sat start</TableHead>
                          <TableHead className="whitespace-nowrap">Sat end</TableHead>
                        </TableRow>
                      </TableHeader>
                    <TableBody>
                      {engineersPreview.rows.map((r) => (
                        <TableRow key={r.engineer_id}>
                          <TableCell className="font-mono text-xs">{r.engineer_id}</TableCell>
                          <TableCell>{r.first_name}</TableCell>
                          <TableCell>{r.surname}</TableCell>
                          <TableCell className="max-w-[150px] truncate" title={r.address_line1 || ""}>{r.address_line1 || "—"}</TableCell>
                          <TableCell>{r.postcode || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.mobile || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.telephone || "—"}</TableCell>
                          <TableCell className="text-xs">{r.user_type || "—"}</TableCell>
                          <TableCell className="max-w-[200px] truncate" title={r.skills}>{r.skills || "—"}</TableCell>
                          <TableCell className="text-xs">{r.shift_name || "—"}</TableCell>

                          <TableCell className="font-mono text-xs">{r.sun_start || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.sun_end || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.mon_start || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.mon_end || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.tue_start || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.tue_end || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.wed_start || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.wed_end || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.thu_start || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.thu_end || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.fri_start || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.fri_end || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.sat_start || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.sat_end || "—"}</TableCell>
                        </TableRow>
                      ))}
                      </TableBody>
                    </Table>
                  </div>
                  <ScrollBar orientation="horizontal" />
                  <ScrollBar orientation="vertical" />
                </ScrollArea>

                <div className="text-xs text-muted-foreground">
                  Showing {engineersPreview.rows.length} rows. Use BigQuery load for the full dataset.
                </div>
              </CardContent>
            )}

            {p.id === "diaryExtract" && diaryPreview && previewFor === "diaryExtract" && (
              <CardContent className="space-y-4">
                <div className="rounded-lg bg-muted p-3 text-sm">
                  <div className="font-medium">Preview stats</div>
                  <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-2">
                    <div><span className="text-muted-foreground">Events fetched:</span> {diaryPreview.stats?.eventsFetched ?? "—"}</div>
                    <div><span className="text-muted-foreground">Events included:</span> {diaryPreview.stats?.eventsIncluded ?? "—"}</div>
                    <div><span className="text-muted-foreground">Engineers:</span> {diaryPreview.stats?.engineersFound ?? "—"}</div>
                    <div><span className="text-muted-foreground">Date range:</span> {diaryPreview.stats?.dateRange?.from ?? "—"} to {diaryPreview.stats?.dateRange?.to ?? "—"}</div>
                  </div>
                </div>

                <ScrollArea className="h-[500px] w-full border rounded-lg">
                  <div className="min-w-[1000px]">
                    <Table>
                      <TableHeader className="sticky top-0 bg-background z-10">
                        <TableRow>
                          <TableHead className="whitespace-nowrap">ID</TableHead>
                          <TableHead className="whitespace-nowrap">Date/Time</TableHead>
                          <TableHead className="whitespace-nowrap">Duration</TableHead>
                          <TableHead className="whitespace-nowrap">Engineer</TableHead>
                          <TableHead className="whitespace-nowrap">Description</TableHead>
                          <TableHead className="whitespace-nowrap">Type</TableHead>
                          <TableHead className="whitespace-nowrap">Locked</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {diaryPreview.rows.slice(0, 100).map((r) => (
                          <TableRow key={r.diary_id}>
                            <TableCell className="font-mono text-xs">{r.diary_id}</TableCell>
                            <TableCell className="text-xs whitespace-nowrap">{r.from_datetime}</TableCell>
                            <TableCell className="text-xs">{r.scheduled_minutes} min</TableCell>
                            <TableCell>{r.engineer_name} {r.engineer_surname}</TableCell>
                            <TableCell className="max-w-[300px] truncate" title={r.description}>{r.description || "—"}</TableCell>
                            <TableCell className="text-xs">{r.event_type === 0 ? "Normal" : r.event_type === 1 ? "Job" : r.event_type === 2 ? "Estimate" : "Opportunity"}</TableCell>
                            <TableCell>{r.locked ? "🔒" : "—"}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <ScrollBar orientation="horizontal" />
                  <ScrollBar orientation="vertical" />
                </ScrollArea>

                <div className="text-xs text-muted-foreground">
                  Showing {Math.min(diaryPreview.rows.length, 100)} of {diaryPreview.rows.length} rows. Use BigQuery load for the full dataset.
                </div>
              </CardContent>
            )}

            {p.id === "salesOpportunities" && salesPreview && previewFor === "salesOpportunities" && (
              <CardContent className="space-y-4">
                <div className="rounded-lg bg-muted p-3 text-sm">
                  <div className="font-medium">Preview stats</div>
                  <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-2">
                    <div><span className="text-muted-foreground">Total fetched:</span> {salesPreview.stats?.totalFetched ?? "—"}</div>
                    <div><span className="text-muted-foreground">With future diary:</span> {salesPreview.stats?.withFutureDiaryEvent ?? "—"}</div>
                    <div><span className="text-muted-foreground">With reason:</span> {salesPreview.stats?.withReason ?? "—"}</div>
                    <div><span className="text-muted-foreground">Missing fields:</span> {salesPreview.missingFields?.length ?? "—"}</div>
                  </div>
                  {Object.keys(salesPreview.stats?.byStatus || {}).length > 0 && (
                    <div className="mt-2">
                      <span className="text-muted-foreground">By status:</span> {Object.entries(salesPreview.stats.byStatus).map(([k, v]) => `${k}: ${v}`).join(", ")}
                    </div>
                  )}
                </div>

                <ScrollArea className="h-[400px] w-full border rounded-lg">
                  <div className="min-w-[1400px]">
                    <Table>
                      <TableHeader className="sticky top-0 bg-background z-10">
                        <TableRow>
                          <TableHead className="whitespace-nowrap">Number</TableHead>
                          <TableHead className="whitespace-nowrap">Customer</TableHead>
                          <TableHead className="whitespace-nowrap">Address</TableHead>
                          <TableHead className="whitespace-nowrap">Postcode</TableHead>
                          <TableHead className="whitespace-nowrap">Salesperson</TableHead>
                          <TableHead className="whitespace-nowrap">Status</TableHead>
                          <TableHead className="whitespace-nowrap">Pipeline Stage</TableHead>
                          <TableHead className="whitespace-nowrap">Diary Events</TableHead>
                          <TableHead className="whitespace-nowrap">Days Since Activity</TableHead>
                          <TableHead className="whitespace-nowrap">Rotting</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {salesPreview.rows?.slice(0, 50).map((r: any, i: number) => (
                          <TableRow key={r.number || i}>
                            <TableCell className="font-mono text-xs">{r.number || "—"}</TableCell>
                            <TableCell>{r.customer_name || "—"}</TableCell>
                            <TableCell className="max-w-[200px] truncate" title={r.opportunity_address_line_1}>{r.opportunity_address_line_1 || "—"}</TableCell>
                            <TableCell>{r.opportunity_postcode || "—"}</TableCell>
                            <TableCell>{r.sales_person || "—"}</TableCell>
                            <TableCell>{r.status || "—"}</TableCell>
                            <TableCell>{r.current_pipeline_stage || "—"}</TableCell>
                            <TableCell className="text-center">{r.number_of_diary_events ?? "—"}</TableCell>
                            <TableCell className="text-center">{r.number_of_days_since_last_activity ?? "—"}</TableCell>
                            <TableCell>{r.current_pipeline_is_rotting ? "🔴" : "—"}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <ScrollBar orientation="horizontal" />
                  <ScrollBar orientation="vertical" />
                </ScrollArea>

                <div className="text-xs text-muted-foreground">
                  Showing {Math.min(salesPreview.rows?.length || 0, 50)} of {salesPreview.rows?.length || 0} rows.
                </div>
              </CardContent>
            )}
          </Card>
          ))
        )}
      </div>

      {scheduleFor && (
        <ScheduleDialog
          open={Boolean(scheduleFor)}
          onOpenChange={(v) => !v && setScheduleFor(null)}
          pipeline={scheduleFor}
          onSave={handleSaveSchedule}
        />
      )}

      <CreatePipelineDialog 
        open={createOpen} 
        onOpenChange={setCreateOpen} 
        onCreate={handleCreatePipeline} 
      />
    </div>
  );
}
