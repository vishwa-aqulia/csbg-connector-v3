import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import { Loader2, CheckCircle, XCircle, Lock, Unlock, AlertTriangle, ArrowLeftRight, ShieldAlert, FolderOpen } from "lucide-react";
import {
  BIGQUERY_DATASET_ID,
  BIGQUERY_ENGINEERS_TABLE_ID,
  BIGQUERY_JOBS_TABLE_ID,
  BIGQUERY_PROJECT_ID,
  BIGQUERY_PUBLISH_QUEUE_TABLE_ID,
  BIGQUERY_SALES_TABLE_ID,
  BIGQUERY_AI_DATASET_ID,
  BIGQUERY_CUSTOMER_DATA_TABLE_ID,
  BIGQUERY_JOB_DESCRIPTIONS_TABLE_ID,
  BIGQUERY_CUSTOMER_TYPES_TABLE_ID,
} from "@/lib/bigqueryConfig";

interface TwoWaySyncSettings {
  enabled: boolean;
  safetyLock: boolean;
  diaryEvents: {
    enabled: boolean;
    syncBackTimes: boolean;
    syncBackEngineer: boolean;
  };
}

interface AppSettings {
  commusoft: {
    baseUrl: string;
    authMode: "query" | "bearer" | "headers" | "appToken";
    endpoints: {
      users: string;
      engineerShifts: string;
      shiftSchedules: string;
      mappingSkills: string;
      skills: string;
      diary?: string;
    };
    normalShiftNameRegex: string;
    jobDescriptionPrimaryKey?: number;
  };
  bigquery: {
    enabled: boolean;
    projectId: string;
    datasetId: string;
    controlDatasetId: string;
    engineersTableId: string;
    pipelines?: {
      engineers?: { datasetId: string; tableId: string };
      diaryExtract?: { datasetId: string; tableId: string };
      publishQueue?: { datasetId: string; tableId: string };
      sales?: { datasetId: string; tableId: string };
      salesOpportunities?: { datasetId: string; tableId: string };
      customerData?: { datasetId: string; tableId: string };
      jobDescriptions?: { datasetId: string; tableId: string };
      customerTypes?: { datasetId: string; tableId: string };
    };
  };
  twoWaySync?: TwoWaySyncSettings;
}

export default function Settings() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  const [baseUrl, setBaseUrl] = useState<string>("");
  const [authMode, setAuthMode] = useState<"query" | "bearer" | "headers" | "appToken">("query");
  const [normalShiftRegex, setNormalShiftRegex] = useState<string>("normal");
  const [jobDescriptionPrimaryKey, setJobDescriptionPrimaryKey] = useState<string>("1");

  const [bqEnabled, setBqEnabled] = useState<boolean>(false);
  const [coreFieldsUnlocked, setCoreFieldsUnlocked] = useState(false);
  const [showUnlockConfirm, setShowUnlockConfirm] = useState(false);
  const [bqProjectId, setBqProjectId] = useState<string>(BIGQUERY_PROJECT_ID);
  const [bqControlDatasetId, setBqControlDatasetId] = useState<string>(BIGQUERY_DATASET_ID);
  
  const [bqEngDataset, setBqEngDataset] = useState<string>(BIGQUERY_DATASET_ID);
  const [bqEngTable, setBqEngTable] = useState<string>(BIGQUERY_ENGINEERS_TABLE_ID);
  const [bqDiaryDataset, setBqDiaryDataset] = useState<string>(BIGQUERY_DATASET_ID);
  const [bqDiaryTable, setBqDiaryTable] = useState<string>(BIGQUERY_JOBS_TABLE_ID);
  const [bqPublishDataset, setBqPublishDataset] = useState<string>(BIGQUERY_DATASET_ID);
  const [bqPublishTable, setBqPublishTable] = useState<string>(BIGQUERY_PUBLISH_QUEUE_TABLE_ID);
  const [bqSalesDataset, setBqSalesDataset] = useState<string>(BIGQUERY_DATASET_ID);
  const [bqSalesTable, setBqSalesTable] = useState<string>(BIGQUERY_SALES_TABLE_ID);
  const [bqCustomerDataDataset, setBqCustomerDataDataset] = useState<string>(BIGQUERY_AI_DATASET_ID);
  const [bqCustomerDataTable, setBqCustomerDataTable] = useState<string>(BIGQUERY_CUSTOMER_DATA_TABLE_ID);
  const [bqJobDescDataset, setBqJobDescDataset] = useState<string>(BIGQUERY_AI_DATASET_ID);
  const [bqJobDescTable, setBqJobDescTable] = useState<string>(BIGQUERY_JOB_DESCRIPTIONS_TABLE_ID);
  const [bqCustTypesDataset, setBqCustTypesDataset] = useState<string>(BIGQUERY_AI_DATASET_ID);
  const [bqCustTypesTable, setBqCustTypesTable] = useState<string>(BIGQUERY_CUSTOMER_TYPES_TABLE_ID);

  const [endUsers, setEndUsers] = useState<string>("Users");
  const [endEngineerShifts, setEndEngineerShifts] = useState<string>("Settings_EngineerShifts");
  const [endShiftSchedules, setEndShiftSchedules] = useState<string>("Settings_ShiftSchedules");
  const [endMappingSkills, setEndMappingSkills] = useState<string>("MappingSkills");
  const [endSkills, setEndSkills] = useState<string>("Settings_Skills");

  const [hasToken, setHasToken] = useState(false);
  const [hasLegacyToken, setHasLegacyToken] = useState(false);
  const [hasApiToken, setHasApiToken] = useState(false);
  const [hasUserToken, setHasUserToken] = useState(false);
  const [hasPassword, setHasPassword] = useState(false);
  const [hasBqJson, setHasBqJson] = useState(false);

  const [twoWayEnabled, setTwoWayEnabled] = useState(false);
  const [twoWaySafetyLock, setTwoWaySafetyLock] = useState(true);
  const [twoWayDiaryEnabled, setTwoWayDiaryEnabled] = useState(false);
  const [twoWaySyncTimes, setTwoWaySyncTimes] = useState(false);
  const [isSavingTwoWay, setIsSavingTwoWay] = useState(false);
  const [isPreviewingTwoWay, setIsPreviewingTwoWay] = useState(false);
  const [twoWayPreviewResult, setTwoWayPreviewResult] = useState<any>(null);

  const [driveEnabled, setDriveEnabled] = useState(false);
  const [driveFolderId, setDriveFolderId] = useState("");
  const [hasGoogleDriveCreds, setHasGoogleDriveCreds] = useState(false);
  const [googleDriveServiceEmail, setGoogleDriveServiceEmail] = useState<string | null>(null);
  const [isSavingDrive, setIsSavingDrive] = useState(false);
  const [isTestingDrive, setIsTestingDrive] = useState(false);
  const [driveTestResult, setDriveTestResult] = useState<{ success: boolean; folderName?: string; filesFound?: string[]; error?: string } | null>(null);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      const res = await fetch("/api/settings");
      const data = await res.json();
      const s = data.settings as AppSettings;
      
      setBaseUrl(s.commusoft.baseUrl || "");
      setAuthMode(s.commusoft.authMode || "query");
      setNormalShiftRegex(s.commusoft.normalShiftNameRegex || "normal");
      setJobDescriptionPrimaryKey(s.commusoft.jobDescriptionPrimaryKey?.toString() || "1");
      
      setEndUsers(s.commusoft.endpoints.users || "Users");
      setEndEngineerShifts(s.commusoft.endpoints.engineerShifts || "Settings_EngineerShifts");
      setEndShiftSchedules(s.commusoft.endpoints.shiftSchedules || "Settings_ShiftSchedules");
      setEndMappingSkills(s.commusoft.endpoints.mappingSkills || "MappingSkills");
      setEndSkills(s.commusoft.endpoints.skills || "Settings_Skills");

      setBqEnabled(s.bigquery.enabled);
      setBqProjectId(s.bigquery.projectId || BIGQUERY_PROJECT_ID);
      setBqControlDatasetId(s.bigquery.datasetId || BIGQUERY_DATASET_ID);

      setBqEngDataset(s.bigquery.pipelines?.engineers?.datasetId || BIGQUERY_DATASET_ID);
      setBqEngTable(s.bigquery.pipelines?.engineers?.tableId || BIGQUERY_ENGINEERS_TABLE_ID);
      setBqDiaryDataset(s.bigquery.pipelines?.diaryExtract?.datasetId || BIGQUERY_DATASET_ID);
      setBqDiaryTable(s.bigquery.pipelines?.diaryExtract?.tableId || BIGQUERY_JOBS_TABLE_ID);
      setBqPublishDataset(s.bigquery.pipelines?.publishQueue?.datasetId || BIGQUERY_DATASET_ID);
      setBqPublishTable(s.bigquery.pipelines?.publishQueue?.tableId || BIGQUERY_PUBLISH_QUEUE_TABLE_ID);
      setBqSalesDataset(s.bigquery.pipelines?.sales?.datasetId || s.bigquery.pipelines?.salesOpportunities?.datasetId || BIGQUERY_DATASET_ID);
      setBqSalesTable(s.bigquery.pipelines?.sales?.tableId || s.bigquery.pipelines?.salesOpportunities?.tableId || BIGQUERY_SALES_TABLE_ID);
      setBqCustomerDataDataset(s.bigquery.pipelines?.customerData?.datasetId || BIGQUERY_AI_DATASET_ID);
      setBqCustomerDataTable(s.bigquery.pipelines?.customerData?.tableId || BIGQUERY_CUSTOMER_DATA_TABLE_ID);
      setBqJobDescDataset(s.bigquery.pipelines?.jobDescriptions?.datasetId || BIGQUERY_AI_DATASET_ID);
      setBqJobDescTable(s.bigquery.pipelines?.jobDescriptions?.tableId || BIGQUERY_JOB_DESCRIPTIONS_TABLE_ID);
      setBqCustTypesDataset(s.bigquery.pipelines?.customerTypes?.datasetId || BIGQUERY_AI_DATASET_ID);
      setBqCustTypesTable(s.bigquery.pipelines?.customerTypes?.tableId || BIGQUERY_CUSTOMER_TYPES_TABLE_ID);

      setHasToken(Boolean(data.secrets?.hasCommusoftAuth ?? data.secrets?.hasCommusoftToken));
      setHasLegacyToken(Boolean(data.secrets?.hasCommusoftToken));
      setHasApiToken(Boolean(data.secrets?.hasCommusoftApiToken));
      setHasUserToken(Boolean(data.secrets?.hasCommusoftUserToken));
      setHasPassword(Boolean(data.secrets?.hasCommusoftPassword));
      setHasBqJson(data.secrets?.hasBigQueryServiceAccountJson || false);

      setTwoWayEnabled(s.twoWaySync?.enabled || false);
      setTwoWaySafetyLock(s.twoWaySync?.safetyLock ?? true);
      setTwoWayDiaryEnabled(s.twoWaySync?.diaryEvents?.enabled || false);
      setTwoWaySyncTimes(s.twoWaySync?.diaryEvents?.syncBackTimes || false);

      const gd = (s as any).googleDrive;
      setDriveEnabled(gd?.enabled || false);
      setDriveFolderId(gd?.folderId || "");
      setHasGoogleDriveCreds(data.secrets?.hasGoogleDriveCredentials || false);
      setGoogleDriveServiceEmail(data.secrets?.googleDriveServiceAccountEmail || null);
    } catch (e) {
      console.error("Failed to load settings:", e);
      toast({ title: "Error", description: "Failed to load settings", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleSaveTwoWaySync = async () => {
    setIsSavingTwoWay(true);
    try {
      const res = await fetch("/api/two-way-sync/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: twoWayEnabled,
          safetyLock: twoWaySafetyLock,
          diaryEvents: {
            enabled: twoWayDiaryEnabled,
            syncBackTimes: twoWaySyncTimes,
            syncBackEngineer: false,
          },
        }),
      });

      if (!res.ok) {
        throw new Error("Failed to save");
      }

      toast({ title: "Saved", description: "Two-way sync settings updated." });
    } catch (e) {
      toast({ title: "Error", description: "Failed to save two-way sync settings", variant: "destructive" });
    } finally {
      setIsSavingTwoWay(false);
    }
  };

  const handleSaveDrive = async () => {
    setIsSavingDrive(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ googleDrive: { enabled: driveEnabled, folderId: driveFolderId.trim() } }),
      });
      if (!res.ok) throw new Error("Failed to save");
      toast({ title: "Saved", description: "Google Drive settings saved." });
      setDriveTestResult(null);
    } catch {
      toast({ title: "Error", description: "Failed to save Google Drive settings", variant: "destructive" });
    } finally {
      setIsSavingDrive(false);
    }
  };

  const handleTestDrive = async () => {
    setIsTestingDrive(true);
    setDriveTestResult(null);
    try {
      const res = await fetch("/api/google-drive/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderId: driveFolderId.trim() }),
      });
      const data = await res.json();
      setDriveTestResult(data);
    } catch (e: any) {
      setDriveTestResult({ success: false, error: e?.message || "Test failed" });
    } finally {
      setIsTestingDrive(false);
    }
  };

  const handlePreviewTwoWaySync = async () => {
    setIsPreviewingTwoWay(true);
    setTwoWayPreviewResult(null);
    try {
      const res = await fetch("/api/two-way-sync/preview", { method: "POST" });
      const data = await res.json();
      setTwoWayPreviewResult(data);
    } catch (e: any) {
      setTwoWayPreviewResult({ error: e?.message || "Preview failed" });
    } finally {
      setIsPreviewingTwoWay(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const payload = {
        commusoft: {
          baseUrl,
          authMode,
          normalShiftNameRegex: normalShiftRegex,
          jobDescriptionPrimaryKey: jobDescriptionPrimaryKey ? Number(jobDescriptionPrimaryKey) : 1,
          endpoints: {
            users: endUsers,
            engineerShifts: endEngineerShifts,
            shiftSchedules: endShiftSchedules,
            mappingSkills: endMappingSkills,
            skills: endSkills,
            diary: "v1/diaryevents",
          },
        },
        bigquery: {
          enabled: bqEnabled,
          projectId: bqProjectId,
          datasetId: bqControlDatasetId,
          controlDatasetId: bqControlDatasetId,
          engineersTableId: bqEngTable,
          pipelines: {
            engineers: { datasetId: bqEngDataset, tableId: bqEngTable },
            diaryExtract: { datasetId: bqDiaryDataset, tableId: bqDiaryTable },
            publishQueue: { datasetId: bqPublishDataset, tableId: bqPublishTable },
            sales: { datasetId: bqSalesDataset, tableId: bqSalesTable },
            customerData: { datasetId: bqCustomerDataDataset, tableId: bqCustomerDataTable },
            jobDescriptions: { datasetId: bqJobDescDataset, tableId: bqJobDescTable },
            customerTypes: { datasetId: bqCustTypesDataset, tableId: bqCustTypesTable },
          },
        },
      };
      
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      
      if (!res.ok) {
        throw new Error("Failed to save");
      }
      
      toast({ title: "Saved", description: "Settings updated successfully." });
    } catch (e) {
      toast({ title: "Error", description: "Failed to save settings", variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      await handleSave();
      
      const res = await fetch("/api/test-commusoft", { method: "POST" });
      const data = await res.json();
      
      if (res.ok && data.success) {
        setTestResult({ success: true, message: `Connection successful! Found ${data.userCount ?? 0} users.` });
      } else {
        setTestResult({ success: false, message: data.error || "Connection failed" });
      }
    } catch (e: any) {
      setTestResult({ success: false, message: e?.message || "Connection test failed" });
    } finally {
      setIsTesting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Settings</h2>
        <p className="text-muted-foreground">Configure Commusoft + BigQuery connections.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Commusoft API Connection</CardTitle>
          <CardDescription>
            Connect to Commusoft CRM using API credentials.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Auth Mode</Label>
            <Select value={authMode} onValueChange={(v) => setAuthMode(v as any)}>
              <SelectTrigger data-testid="select-auth-mode">
                <SelectValue placeholder="Select auth mode" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="appToken">App token (getToken)</SelectItem>
                <SelectItem value="headers">Headers (application + user token)</SelectItem>
                <SelectItem value="query">Query token (legacy)</SelectItem>
                <SelectItem value="bearer">Bearer token</SelectItem>
              </SelectContent>
            </Select>
            <div className="text-xs text-muted-foreground">
              Recommended: <code>App token (getToken)</code>. Base URL should be <code>https://app.commusoft.co.uk/webservice_dev.php/api</code>.
            </div>
          </div>

          <div className="space-y-2">
            <Label>Base URL</Label>
            <Input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://app.commusoft.co.uk/webservice_dev.php/api"
              data-testid="input-base-url"
            />
            <div className="text-xs text-muted-foreground">
              Must include <code>/api</code>. The connector will call diary endpoints under <code>/api/v1/diaryevents</code>.
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <div className="font-medium">Secrets Status</div>
              <div className="text-sm text-muted-foreground">
                {hasToken ? "Configured" : "Missing - add via Secrets panel"}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {hasToken ? (
                <CheckCircle className="h-5 w-5 text-green-500" />
              ) : (
                <>
                  <XCircle className="h-5 w-5 text-red-500" />
                  <Button 
                    variant="outline" 
                    size="sm"
                    onClick={() => window.open('/__repl#secrets', '_blank')}
                    data-testid="button-add-token"
                  >
                    Add Token
                  </Button>
                </>
              )}
            </div>
          </div>

          <div className="text-xs text-muted-foreground bg-muted p-3 rounded-lg space-y-1">
            <div className="font-medium text-sm">Required secrets (Replit Secrets / env vars)</div>
            <div><code>appToken</code>: <code>COMMUSOFT_API_TOKEN</code> + <code>COMMUSOFT_PASSWORD</code> {hasApiToken && hasPassword ? "✓" : "✗"}</div>
            <div><code>headers</code>: <code>COMMUSOFT_API_TOKEN</code> + <code>COMMUSOFT_USER_TOKEN</code> {hasApiToken && hasUserToken ? "✓" : "✗"}</div>
            <div><code>query</code>: <code>COMMUSOFT_TOKEN</code> {hasLegacyToken ? "✓" : "✗"}</div>
            <div className="pt-1">Current: API token {hasApiToken ? "✓" : "✗"}, user token {hasUserToken ? "✓" : "✗"}, password {hasPassword ? "✓" : "✗"}.</div>
          </div>

          <div className="flex items-center gap-4">
            <Button 
              variant="outline" 
              onClick={handleTestConnection} 
              disabled={isTesting || !hasToken || !baseUrl.trim()}
              data-testid="button-test-connection"
            >
              {isTesting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Testing...
                </>
              ) : (
                "Test Connection"
              )}
            </Button>
            {testResult && (
              <div className={`flex items-center gap-2 text-sm ${testResult.success ? "text-green-600" : "text-red-600"}`}>
                {testResult.success ? <CheckCircle className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                {testResult.message}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>API Documentation</CardTitle>
          <CardDescription>
            Reference documentation for the Commusoft API.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            <a 
              href="https://app.commusoft.co.uk/webservice_dev.php/api/doc/" 
              target="_blank" 
              rel="noopener noreferrer"
              className="block text-sm text-blue-600 hover:underline"
            >
              HTML Documentation
            </a>
            <a 
              href="https://app.commusoft.co.uk/webservice_dev.php/api/doc?format=json" 
              target="_blank" 
              rel="noopener noreferrer"
              className="block text-sm text-blue-600 hover:underline"
            >
              JSON Format
            </a>
            <a 
              href="https://app.commusoft.co.uk/webservice_dev.php/api/doc?format=openapi" 
              target="_blank" 
              rel="noopener noreferrer"
              className="block text-sm text-blue-600 hover:underline"
            >
              OpenAPI Format
            </a>
            <a 
              href="https://app.commusoft.co.uk/webservice_dev.php/api/doc?format=swagger" 
              target="_blank" 
              rel="noopener noreferrer"
              className="block text-sm text-blue-600 hover:underline"
            >
              Swagger Format
            </a>
          </div>

          <Separator className="my-4" />

          <div className="space-y-2">
            <div className="font-medium text-sm">Authentication Flow</div>
            <div className="text-xs text-muted-foreground bg-muted p-3 rounded-lg space-y-2">
              <p><strong>Two-Token System:</strong></p>
              <ol className="list-decimal list-inside space-y-1">
                <li>Application Token (stored as secret) - identifies your integration</li>
                <li>User Token - generated per session via <code>/api/v1/getToken</code></li>
              </ol>
              <p className="pt-2"><strong>Token Generation:</strong></p>
              <p>POST to <code>/api/v1/getToken</code> with JSON body:</p>
              <code className="block bg-background p-2 rounded mt-1 text-xs">
                {`{ "clientId": "company_id", "username": "user", "password": "***", "applicationId": "app_token" }`}
              </code>
              <p className="pt-2">The returned user token is used for all subsequent API calls and refreshed automatically each session.</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>BigQuery</CardTitle>
          <CardDescription>
            Service account JSON is stored as <code>BIGQUERY_SERVICE_ACCOUNT_JSON</code>.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <div className="font-medium">BigQuery Credentials</div>
              <div className="text-sm text-muted-foreground">
                {hasBqJson ? "Service account JSON is configured" : "Credentials missing - add in Secrets"}
              </div>
            </div>
            {hasBqJson ? (
              <CheckCircle className="h-5 w-5 text-green-500" />
            ) : (
              <XCircle className="h-5 w-5 text-red-500" />
            )}
          </div>

          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <div className="font-medium">Enable BigQuery Loads</div>
              <div className="text-sm text-muted-foreground">
                When disabled, pipelines will preview data but won't write to BigQuery.
              </div>
            </div>
            <Switch checked={bqEnabled} onCheckedChange={setBqEnabled} data-testid="switch-bq-enabled" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Project ID</Label>
              {!coreFieldsUnlocked && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowUnlockConfirm(true)}
                  className="gap-1 text-xs"
                  data-testid="button-unlock-core-fields"
                >
                  <Lock className="h-3 w-3" />
                  Unlock Editing
                </Button>
              )}
              {coreFieldsUnlocked && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setCoreFieldsUnlocked(false)}
                  className="gap-1 text-xs text-amber-600"
                  data-testid="button-lock-core-fields"
                >
                  <Unlock className="h-3 w-3" />
                  Lock Fields
                </Button>
              )}
            </div>
            <Input 
              value={bqProjectId}
              onChange={(e) => setBqProjectId(e.target.value)}
              placeholder={BIGQUERY_PROJECT_ID}
              disabled={!coreFieldsUnlocked}
              className="font-mono"
              data-testid="input-bq-project"
            />
            {!coreFieldsUnlocked && (
              <div className="text-xs text-muted-foreground">These core fields are locked to prevent accidental changes. Click "Unlock Editing" above to modify.</div>
            )}
            {coreFieldsUnlocked && (
              <Alert variant="destructive" className="mt-2 py-2">
                <ShieldAlert className="h-4 w-4" />
                <AlertDescription className="text-xs">
                  Core fields are unlocked. Changing these values will redirect pipeline output. Make sure you know what you're doing.
                </AlertDescription>
              </Alert>
            )}
          </div>

          {showUnlockConfirm && (
            <Alert variant="destructive" className="border-amber-500 bg-amber-50 dark:bg-amber-950">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <AlertTitle className="text-amber-800 dark:text-amber-200">Are you sure?</AlertTitle>
              <AlertDescription className="text-amber-700 dark:text-amber-300">
                <p className="mb-3">Changing the Project ID, dataset names, or table names for the core pipelines will redirect where data is read from and written to in BigQuery. Only do this if you are intentionally reconfiguring your environment.</p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => { setCoreFieldsUnlocked(true); setShowUnlockConfirm(false); }}
                    data-testid="button-confirm-unlock"
                  >
                    Yes, unlock fields
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowUnlockConfirm(false)}
                    data-testid="button-cancel-unlock"
                  >
                    Cancel
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          <Separator className="my-4" />
          <div className="font-medium mb-2">Engineers Pipeline</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Dataset</Label>
              <Input 
                value={bqEngDataset}
                onChange={(e) => setBqEngDataset(e.target.value)}
                placeholder={BIGQUERY_DATASET_ID}
                disabled={!coreFieldsUnlocked}
                className="font-mono"
                data-testid="input-bq-eng-dataset"
              />
            </div>
            <div className="space-y-2">
              <Label>Table</Label>
              <Input 
                value={bqEngTable}
                onChange={(e) => setBqEngTable(e.target.value)}
                placeholder={BIGQUERY_ENGINEERS_TABLE_ID}
                disabled={!coreFieldsUnlocked}
                className="font-mono"
                data-testid="input-bq-eng-table"
              />
            </div>
          </div>

          <Separator className="my-4" />
          <div className="font-medium mb-2">Diary Events Pipeline</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Dataset</Label>
              <Input 
                value={bqDiaryDataset}
                onChange={(e) => setBqDiaryDataset(e.target.value)}
                placeholder={BIGQUERY_DATASET_ID}
                disabled={!coreFieldsUnlocked}
                className="font-mono"
                data-testid="input-bq-diary-dataset"
              />
            </div>
            <div className="space-y-2">
              <Label>Table</Label>
              <Input 
                value={bqDiaryTable}
                onChange={(e) => setBqDiaryTable(e.target.value)}
                placeholder={BIGQUERY_JOBS_TABLE_ID}
                disabled={!coreFieldsUnlocked}
                className="font-mono"
                data-testid="input-bq-diary-table"
              />
            </div>
          </div>

          <Separator className="my-4" />
          <div className="font-medium mb-2">Publish Queue (Outbox)</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Dataset</Label>
              <Input
                value={bqPublishDataset}
                onChange={(e) => setBqPublishDataset(e.target.value)}
                placeholder={BIGQUERY_DATASET_ID}
                disabled={!coreFieldsUnlocked}
                className="font-mono"
                data-testid="input-bq-publish-dataset"
              />
            </div>
            <div className="space-y-2">
              <Label>Table</Label>
              <Input
                value={bqPublishTable}
                onChange={(e) => setBqPublishTable(e.target.value)}
                placeholder={BIGQUERY_PUBLISH_QUEUE_TABLE_ID}
                disabled={!coreFieldsUnlocked}
                className="font-mono"
                data-testid="input-bq-publish-table"
              />
            </div>
          </div>

          <Separator className="my-4" />
          <div className="font-medium mb-2">Sales Pipeline</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Dataset</Label>
              <Input 
                value={bqSalesDataset}
                onChange={(e) => setBqSalesDataset(e.target.value)}
                placeholder={BIGQUERY_DATASET_ID}
                disabled={!coreFieldsUnlocked}
                className="font-mono"
                data-testid="input-bq-sales-dataset"
              />
            </div>
            <div className="space-y-2">
              <Label>Table</Label>
              <Input 
                value={bqSalesTable}
                onChange={(e) => setBqSalesTable(e.target.value)}
                placeholder={BIGQUERY_SALES_TABLE_ID}
                disabled={!coreFieldsUnlocked}
                className="font-mono"
                data-testid="input-bq-sales-table"
              />
            </div>
          </div>

          <Separator className="my-4" />
          <div className="font-medium mb-2">Customer Data (AI Integration)</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Dataset</Label>
              <Input 
                value={bqCustomerDataDataset} 
                onChange={(e) => setBqCustomerDataDataset(e.target.value)}
                placeholder={BIGQUERY_AI_DATASET_ID}
                className="font-mono"
                data-testid="input-bq-customer-dataset"
              />
            </div>
            <div className="space-y-2">
              <Label>Table</Label>
              <Input 
                value={bqCustomerDataTable} 
                onChange={(e) => setBqCustomerDataTable(e.target.value)}
                placeholder={BIGQUERY_CUSTOMER_DATA_TABLE_ID}
                className="font-mono"
                data-testid="input-bq-customer-table"
              />
            </div>
          </div>

          <Separator className="my-4" />
          <div className="font-medium mb-2">Job Descriptions (AI Integration)</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Dataset</Label>
              <Input 
                value={bqJobDescDataset} 
                onChange={(e) => setBqJobDescDataset(e.target.value)}
                placeholder={BIGQUERY_AI_DATASET_ID}
                className="font-mono"
                data-testid="input-bq-jobdesc-dataset"
              />
            </div>
            <div className="space-y-2">
              <Label>Table</Label>
              <Input 
                value={bqJobDescTable} 
                onChange={(e) => setBqJobDescTable(e.target.value)}
                placeholder={BIGQUERY_JOB_DESCRIPTIONS_TABLE_ID}
                className="font-mono"
                data-testid="input-bq-jobdesc-table"
              />
            </div>
          </div>

          <Separator className="my-4" />
          <div className="font-medium mb-2">Customer Types (AI Integration)</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Dataset</Label>
              <Input 
                value={bqCustTypesDataset} 
                onChange={(e) => setBqCustTypesDataset(e.target.value)}
                placeholder={BIGQUERY_AI_DATASET_ID}
                className="font-mono"
                data-testid="input-bq-custtypes-dataset"
              />
            </div>
            <div className="space-y-2">
              <Label>Table</Label>
              <Input 
                value={bqCustTypesTable} 
                onChange={(e) => setBqCustTypesTable(e.target.value)}
                placeholder={BIGQUERY_CUSTOMER_TYPES_TABLE_ID}
                className="font-mono"
                data-testid="input-bq-custtypes-table"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FolderOpen className="h-5 w-5 text-blue-600" />
            <CardTitle>Google Drive CSV Source</CardTitle>
          </div>
          <CardDescription>
            Automatically pull the 4 reference CSV files from a Google Drive folder before each Engineers pipeline run, instead of relying on locally stored files.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert>
            <AlertTitle>Service Account Required</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>Add a Google service account JSON key as the secret <code className="font-mono bg-muted px-1 rounded">GOOGLE_DRIVE_CREDENTIALS_JSON</code>, then share your Drive folder with the service account's email address (Viewer access is enough).</p>
              {hasGoogleDriveCreds ? (
                <p className="flex items-center gap-1 text-green-700 dark:text-green-400">
                  <CheckCircle className="h-4 w-4" />
                  Credentials found
                  {googleDriveServiceEmail && (
                    <span className="font-mono text-xs ml-1">— share your folder with: <strong>{googleDriveServiceEmail}</strong></span>
                  )}
                </p>
              ) : (
                <p className="flex items-center gap-1 text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-4 w-4" />
                  <code className="font-mono text-xs">GOOGLE_DRIVE_CREDENTIALS_JSON</code> secret not set — Drive sync will be skipped even if enabled.
                </p>
              )}
            </AlertDescription>
          </Alert>

          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <div className="font-medium">Enable Google Drive Sync</div>
              <div className="text-sm text-muted-foreground">
                Download CSVs from Drive before each Engineers pipeline run
              </div>
            </div>
            <Switch
              checked={driveEnabled}
              onCheckedChange={setDriveEnabled}
              disabled={!hasGoogleDriveCreds}
              data-testid="switch-drive-enabled"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="drive-folder-id">Google Drive Folder ID or URL</Label>
            <Input
              id="drive-folder-id"
              placeholder="e.g. 1A2B3C4D5E6F7G8H or paste full folder URL"
              value={driveFolderId}
              onChange={(e) => {
                let val = e.target.value.trim();
                const match = val.match(/\/folders\/([a-zA-Z0-9_-]+)/);
                if (match) val = match[1];
                setDriveFolderId(val);
                setDriveTestResult(null);
              }}
              data-testid="input-drive-folder-id"
            />
            <p className="text-xs text-muted-foreground">
              Open the folder in Google Drive, copy the URL, and paste it here — the ID will be extracted automatically.
            </p>
          </div>

          {driveTestResult && (
            <div className={`rounded-lg border p-4 text-sm space-y-1 ${driveTestResult.success ? "bg-green-50 border-green-200 dark:bg-green-950 dark:border-green-800" : "bg-red-50 border-red-200 dark:bg-red-950 dark:border-red-800"}`}>
              {driveTestResult.success ? (
                <>
                  <p className="flex items-center gap-1 font-medium text-green-800 dark:text-green-200">
                    <CheckCircle className="h-4 w-4" /> Connected to: <strong>{driveTestResult.folderName}</strong>
                  </p>
                  {driveTestResult.filesFound && driveTestResult.filesFound.length > 0 ? (
                    <p className="text-green-700 dark:text-green-300">CSV files found: {driveTestResult.filesFound.join(", ")}</p>
                  ) : (
                    <p className="text-amber-700 dark:text-amber-300">Folder accessible but no matching CSV files found yet.</p>
                  )}
                </>
              ) : (
                <p className="flex items-center gap-1 font-medium text-red-800 dark:text-red-200">
                  <XCircle className="h-4 w-4" /> {driveTestResult.error}
                </p>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={handleTestDrive}
              disabled={isTestingDrive || !driveFolderId.trim() || !hasGoogleDriveCreds}
              data-testid="button-test-drive"
            >
              {isTestingDrive ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Testing...</> : "Test Connection"}
            </Button>
            <Button
              onClick={handleSaveDrive}
              disabled={isSavingDrive}
              data-testid="button-save-drive"
            >
              {isSavingDrive ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</> : "Save Drive Settings"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-amber-200 dark:border-amber-800">
        <CardHeader>
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-5 w-5 text-amber-600" />
            <CardTitle>Two-Way Sync (Experimental)</CardTitle>
          </div>
          <CardDescription>
            Push changes from BigQuery back to Commusoft. Use with caution.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert variant="destructive" className="bg-amber-50 border-amber-200 dark:bg-amber-950 dark:border-amber-800">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <AlertTitle className="text-amber-800 dark:text-amber-200">Safety Warning</AlertTitle>
            <AlertDescription className="text-amber-700 dark:text-amber-300">
              Two-way sync can modify data in Commusoft. Always preview changes before enabling, and keep the safety lock ON until you're confident in the configuration.
            </AlertDescription>
          </Alert>

          <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/50">
            <div className="flex items-center gap-3">
              {twoWaySafetyLock ? (
                <Lock className="h-5 w-5 text-red-500" />
              ) : (
                <Unlock className="h-5 w-5 text-green-500" />
              )}
              <div>
                <div className="font-medium">Safety Lock</div>
                <div className="text-sm text-muted-foreground">
                  {twoWaySafetyLock 
                    ? "LOCKED - Two-way sync is blocked even if enabled" 
                    : "UNLOCKED - Two-way sync can push changes to Commusoft"}
                </div>
              </div>
            </div>
            <Switch 
              checked={!twoWaySafetyLock} 
              onCheckedChange={(checked) => setTwoWaySafetyLock(!checked)} 
              data-testid="switch-safety-lock"
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <div className="font-medium">Enable Two-Way Sync</div>
              <div className="text-sm text-muted-foreground">
                Allow BigQuery changes to be pushed back to Commusoft
              </div>
            </div>
            <Switch 
              checked={twoWayEnabled} 
              onCheckedChange={setTwoWayEnabled} 
              disabled={twoWaySafetyLock}
              data-testid="switch-twoway-enabled"
            />
          </div>

          <Separator />
          <div className="font-medium text-sm">Diary Events Sync</div>

          <div className="space-y-3 pl-4">
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <div className="font-medium">Enable Diary Sync</div>
                <div className="text-sm text-muted-foreground">
                  Sync diary event changes back to Commusoft
                </div>
              </div>
              <Switch 
                checked={twoWayDiaryEnabled} 
                onCheckedChange={setTwoWayDiaryEnabled} 
                disabled={twoWaySafetyLock}
                data-testid="switch-diary-enabled"
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <div className="font-medium">Sync Time Changes</div>
                <div className="text-sm text-muted-foreground">
                  Push start/end time changes from BigQuery to Commusoft
                </div>
              </div>
              <Switch 
                checked={twoWaySyncTimes} 
                onCheckedChange={setTwoWaySyncTimes} 
                disabled={twoWaySafetyLock || !twoWayDiaryEnabled}
                data-testid="switch-sync-times"
              />
            </div>

          </div>

          <Separator />
          <div className="font-medium text-sm">Conflict Resolution Rules</div>
          <div className="text-xs text-muted-foreground bg-muted p-3 rounded-lg space-y-1">
            <p><strong>Commusoft Wins:</strong> Deleted events, Locked events</p>
            <p><strong>BigQuery Wins:</strong> Time changes, All other edits</p>
          </div>

          <div className="flex gap-2">
            <Button 
              variant="outline" 
              onClick={handlePreviewTwoWaySync} 
              disabled={isPreviewingTwoWay}
              data-testid="button-preview-twoway"
            >
              {isPreviewingTwoWay ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Previewing...
                </>
              ) : (
                "Preview Changes"
              )}
            </Button>
            <Button 
              onClick={handleSaveTwoWaySync} 
              disabled={isSavingTwoWay}
              data-testid="button-save-twoway"
            >
              {isSavingTwoWay ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                "Save Two-Way Settings"
              )}
            </Button>
          </div>

          {twoWayPreviewResult && (
            <div className={`rounded-lg border p-4 ${twoWayPreviewResult.error ? 'bg-red-50 border-red-200' : 'bg-blue-50 border-blue-200'}`}>
              <div className="font-medium mb-2">
                {twoWayPreviewResult.error ? 'Preview Error' : 'Preview Results (Dry Run)'}
              </div>
              {twoWayPreviewResult.error ? (
                <p className="text-sm text-red-600">{twoWayPreviewResult.error}</p>
              ) : (
                <div className="text-sm space-y-1">
                  <p>Changes detected: <strong>{twoWayPreviewResult.changesDetected || 0}</strong></p>
                  <p>Deleted in Commusoft: <strong>{twoWayPreviewResult.deletedInCommusoft || 0}</strong></p>
                  <p>Locked in Commusoft: <strong>{twoWayPreviewResult.lockedInCommusoft || 0}</strong></p>
                  <p>Conflicts resolved: <strong>{twoWayPreviewResult.conflictsResolved || 0}</strong></p>
                  {twoWayPreviewResult.safetyLockActive && (
                    <p className="text-amber-600 font-medium">Safety lock is active - no changes will be pushed</p>
                  )}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button onClick={handleSave} disabled={isSaving} data-testid="button-save">
          {isSaving ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Saving...
            </>
          ) : (
            "Save Changes"
          )}
        </Button>
      </div>
    </div>
  );
}
