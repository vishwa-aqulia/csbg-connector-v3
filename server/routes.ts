import type { Express } from "express";
import { type Server } from "http";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import axios from "axios";
import { loadSettings, saveSettings } from "./lib/settingsStore";
import {
  PIPELINES,
  previewPipeline,
  runPipeline,
  type PipelineId,
  getBigQuery,
} from "./pipelines";
import {
  BigQueryControlStore,
  FileControlStore,
  type ControlStore,
  type PipelineSchedule,
  type PipelineRunLog,
} from "./lib/controlStore";
import { computeNextRun, isDue } from "./lib/scheduler";
import {
  BIGQUERY_DATASET_ID,
  BIGQUERY_PROJECT_ID,
  assertBigQueryOverridesAllowed,
} from "./lib/bigqueryConfig";
import {
  generateEngineerScheduleDocumentation,
  generateUsersShiftsDocumentation,
  formatDocumentationAsMarkdown,
  formatDocumentationAsJSON,
  formatDocumentationAsHTML,
  generateDocumentationPDF,
} from "./lib/pipelineDocumentation";
import { getTwoWaySyncStatus, runTwoWaySync } from "./lib/twoWaySync";

// ======================================================================
// Office Notification Helper
// ======================================================================

async function notifyOffice(message: string) {
  try {
    const webhook = process.env.SLACK_WEBHOOK;

    if (!webhook) {
      console.log("[Office Alert]", message);
      return;
    }

    await axios.post(webhook, {
      text: message,
    });
  } catch (err) {
    console.error("Office notification failed:", err);
  }
}

function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCSV(content: string): Record<string, string>[] {
  const lines = content
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];
  const headers = parseCSVLine(lines[0]);
  if (headers.length > 0) {
    headers[0] = headers[0].replace(/^\uFEFF/, "");
  }
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = values[j] || "";
    }
    rows.push(row);
  }
  return rows;
}

function findCsvPath(candidates: string[]): string | null {
  for (const candidate of candidates) {
    const full = path.join(process.cwd(), candidate);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

function getHeaderAny(row: Record<string, string>, headers: string[]): string {
  for (const h of headers) {
    const v = row[h];
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
    const found = Object.keys(row).find(
      (k) => k.toLowerCase() === h.toLowerCase(),
    );
    if (found && row[found].trim() !== "") return row[found];
  }
  return "";
}

function loadEngineersFromCsvFallback(): Array<{ id: number; name: string }> {
  const csvPath = findCsvPath([
    ".data/Users.csv",
    ".data/users.csv",
    "data/Users.csv",
    "data/users.csv",
    "attached_assets/Users.csv",
    "attached_assets/users.csv",
    "Users.csv",
    "users.csv",
  ]);
  if (!csvPath) return [];

  const content = fs.readFileSync(csvPath, "utf-8");
  const rows = parseCSV(content);
  const engineers: Array<{ id: number; name: string }> = [];
  for (const row of rows) {
    const idRaw = getHeaderAny(row, [
      "ID",
      "UserID",
      "User Id",
      "EngineerID",
      "Engineer Id",
      "Engineer_ID",
    ]);
    const id = parseInt(String(idRaw || "0"), 10);
    if (!id) continue;
    const first = getHeaderAny(row, [
      "Name",
      "FirstName",
      "First Name",
      "first_name",
    ]);
    const last = getHeaderAny(row, [
      "Surname",
      "LastName",
      "Last Name",
      "last_name",
    ]);
    const full =
      `${first} ${last}`.trim() ||
      getHeaderAny(row, ["FullName", "Full Name"]) ||
      `Engineer ${id}`;
    engineers.push({ id, name: full });
  }
  return engineers;
}

const pipelineLocks = new Map<string, boolean>();

function pipelineIdFromParam(id: string): PipelineId {
  if (
    id === "engineers" ||
    id === "diaryExtract" ||
    id === "publishQueue" ||
    id === "salesOpportunities" ||
    id === "customerData" ||
    id === "jobDescriptions" ||
    id === "customerTypes"
  )
    return id;
  throw new Error(`Unknown pipeline: ${id}`);
}

async function getControlStore(): Promise<ControlStore> {
  const settings = await loadSettings();
  const bq = getBigQuery(settings);

  if (bq) {
    try {
      assertBigQueryOverridesAllowed(
        {
          projectId: settings.bigquery?.projectId,
          datasetId: settings.bigquery?.datasetId,
        },
        "Routes.getControlStore",
      );

      // Non-negotiable: control tables live in the same fixed dataset
      const store = new BigQueryControlStore(bq, BIGQUERY_DATASET_ID);
      await store.ensure();
      return store;
    } catch (e) {
      console.warn(
        "BigQuery control store failed, falling back to file store:",
        e,
      );
    }
  }
  return new FileControlStore();
}

async function ensureSchedulesSeeded(store: ControlStore) {
  const settings = await loadSettings();
  const existing = await store.getSchedules();

  for (const p of PIPELINES) {
    if (existing[p.id]) continue;
    const defaultSchedule = (settings.pipelines as any)[p.id] as any;
    const next = computeNextRun(defaultSchedule.cron, defaultSchedule.timezone);
    const seed: PipelineSchedule = {
      pipelineId: p.id,
      enabled: Boolean(defaultSchedule.enabled),
      cron: String(defaultSchedule.cron),
      timezone: String(defaultSchedule.timezone),
      updatedAt: new Date().toISOString(),
      nextRunAt: next ? next.toISOString() : undefined,
      lastRunAt: undefined,
    };
    await store.upsertSchedule(seed);
  }
}

export async function registerRoutes(
  httpServer: Server,
  app: Express,
): Promise<Server> {
  // Health
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  // Debug: Raw Commusoft API response
  app.get("/api/debug/raw-diary-event", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const fromdate = String(req.query.fromdate || "2026-01-05");
      const todate = String(req.query.todate || "2026-01-12");

      const endpoint = settings.commusoft.endpoints.diary || "v1/diaryevents";
      const events = await client.listAll(endpoint, { fromdate, todate });

      // Count event types
      const typeCounts: Record<string, number> = {};
      const eventsWithOtherDetails: any[] = [];

      for (const e of events) {
        const t = e.type || "unknown";
        typeCounts[t] = (typeCounts[t] || 0) + 1;
        if (
          e.otherDetails &&
          Array.isArray(e.otherDetails) &&
          e.otherDetails.length > 0
        ) {
          eventsWithOtherDetails.push(e);
        } else if (
          e.otherDetails &&
          typeof e.otherDetails === "object" &&
          Object.keys(e.otherDetails).length > 0
        ) {
          eventsWithOtherDetails.push(e);
        }
      }

      // Also fetch with diaryevents endpoint (tabletype=0, basicinfo=0) like the pipeline does
      const diaryEventsEndpoint = "diaryevents";
      let diaryEvents: any[] = [];
      try {
        diaryEvents = await client.listAll(diaryEventsEndpoint, {
          fromdate,
          todate,
          tabletype: 0,
          basicinfo: 0,
        });
      } catch (e) {
        console.log("[Debug] diaryevents endpoint error:", e);
      }

      // Find job event samples
      const jobEvents = events.filter((e) => e.type === "job");
      const opportunityEvents = events.filter((e) => e.type === "opportunity");
      const diaryJobEvents = diaryEvents.filter(
        (e: any) => e.type === "job" || e.typeChar === "j",
      );

      res.json({
        endpoint,
        params: { fromdate, todate },
        eventCount: events.length,
        typeCounts,
        eventsWithOtherDetailsCount: eventsWithOtherDetails.length,
        sampleEventsWithDetails: eventsWithOtherDetails.slice(0, 3),
        sampleJobEvents: jobEvents.slice(0, 2),
        sampleOpportunityEvents: opportunityEvents.slice(0, 2),
        diaryEventsEndpoint: {
          count: diaryEvents.length,
          sampleJobEvents: diaryJobEvents.slice(0, 2),
        },
        allFieldsFromFirstEvent: events[0] ? Object.keys(events[0]) : [],
        allFieldsFromFirstJobEvent: jobEvents[0]
          ? Object.keys(jobEvents[0])
          : [],
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Debug: Raw job data from Commusoft API
  app.get("/api/debug/raw-job", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const jobId = Number(req.query.jobId || 38765);
      const customerId = Number(req.query.customerId || 14280);

      // Fetch job via /jobs endpoint
      const jobs = await client.list("jobs", {
        id_search_field: "jobId",
        id_search_value: jobId,
      });

      // Try to fetch job parts
      let parts: any[] = [];
      try {
        parts = await client.listAll(
          `customers/${customerId}/jobs/${jobId}/jobparts`,
        );
      } catch (e: any) {
        console.log("Parts fetch error:", e.message);
      }

      // Try mappingskills endpoint with different tableTypes
      const mappingSkillsResults: Record<string, any> = {};
      const tableTypes = [31, 6, 5, 1, 0]; // job=31, other types to try
      for (const tableType of tableTypes) {
        try {
          const result = await client.list("mappingskills", {
            tableType,
            tableId: jobId,
          });
          if (result && result.length > 0) {
            mappingSkillsResults[`tableType${tableType}`] = result;
          }
        } catch (e: any) {
          // Skip
        }
      }

      // Try job skills endpoint variations
      let jobSkillsData: any = null;
      const skillEndpoints = [
        `jobs/${jobId}/skills`,
        `customers/${customerId}/jobs/${jobId}/skills`,
        `jobs/${jobId}/skill`,
      ];

      for (const endpoint of skillEndpoints) {
        try {
          jobSkillsData = await client.list(endpoint);
          if (jobSkillsData) break;
        } catch (e: any) {
          // Continue to next endpoint
        }
      }

      // Try to get job types/templates that might have skill mappings
      let jobTypes: any[] = [];
      let jobTemplates: any[] = [];
      try {
        jobTypes = await client.list("jobtypes");
      } catch (e: any) {
        // Skip
      }
      try {
        jobTemplates = await client.list("jobtemplates");
      } catch (e: any) {
        // Skip
      }

      // Try to get job with additional data - use columns or fields param
      let jobWithColumns: any = null;
      try {
        jobWithColumns = await client.list("jobs", {
          id_search_field: "jobId",
          id_search_value: jobId,
          columns: "all",
        });
      } catch (e: any) {
        // Skip
      }

      // Try to get job descriptions / descriptions endpoint - expanded search
      let jobDescriptions: any[] = [];
      const descEndpoints = [
        "jobdescriptions",
        "job-descriptions",
        "descriptions",
        "jobtypes",
        "job_descriptions",
        "jobdescription",
        "job_types",
        "servicetypes",
        "service-types",
        "servicetype",
        "worktypes",
        "work-types",
        "worktype",
        "categories",
        "jobcategories",
      ];
      let workingDescEndpoint = "";
      const endpointResults: Record<string, string> = {};
      for (const endpoint of descEndpoints) {
        try {
          const result = await client.listAll(endpoint);
          if (result && result.length > 0) {
            jobDescriptions = result;
            workingDescEndpoint = endpoint;
            endpointResults[endpoint] = `found ${result.length} items`;
            break;
          } else {
            endpointResults[endpoint] = "empty";
          }
        } catch (e: any) {
          endpointResults[endpoint] = e.message?.includes("404")
            ? "404"
            : "error";
        }
      }

      // If we found job descriptions, look for the one matching this job
      const jobDesc = jobs[0] ? jobs[0]["Job Description"] : null;
      let matchingDescription: any = null;
      if (jobDesc && jobDescriptions.length > 0) {
        matchingDescription = jobDescriptions.find(
          (d: any) =>
            d.description === jobDesc ||
            d.name === jobDesc ||
            d.Description === jobDesc ||
            d.Name === jobDesc,
        );
      }

      res.json({
        jobId,
        customerId,
        jobDescription: jobDesc,
        job: jobs[0] || null,
        jobFields: jobs[0] ? Object.keys(jobs[0]) : [],
        parts,
        partsCount: parts.length,
        mappingSkillsResults,
        jobSkillsData,
        skillEndpointsTried: skillEndpoints,
        jobTypes: jobTypes.slice(0, 3),
        jobTypesCount: jobTypes.length,
        jobTemplates: jobTemplates.slice(0, 3),
        jobTemplatesCount: jobTemplates.length,
        jobDescriptionsEndpoint: workingDescEndpoint || "none found",
        jobDescriptionsCount: jobDescriptions.length,
        sampleJobDescriptions: jobDescriptions.slice(0, 3),
        jobDescriptionFields: jobDescriptions[0]
          ? Object.keys(jobDescriptions[0])
          : [],
        matchingDescription,
        endpointSearchResults: endpointResults,
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Debug: Explore job skills directly
  app.get("/api/debug/job-skills", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const jobId = Number(req.query.jobId || 38903);
      const customerId = Number(req.query.customerId || 3311);

      const results: Record<string, any> = {};

      // Try many different endpoint patterns for job skills
      const endpointsToTry = [
        `jobs/${jobId}/skills`,
        `jobs/${jobId}/skill`,
        `jobs/${jobId}/jobskills`,
        `customers/${customerId}/jobs/${jobId}/skills`,
        `customers/${customerId}/jobs/${jobId}/skill`,
        `mappingskills?tableType=31&tableId=${jobId}`,
        `mappingskills?tabletype=31&tableid=${jobId}`,
        `mappingskills?table_type=31&table_id=${jobId}`,
        `jobskills?jobId=${jobId}`,
        `jobskills/${jobId}`,
        `skillmappings?jobId=${jobId}`,
      ];

      for (const endpoint of endpointsToTry) {
        try {
          const result = await client.list(endpoint);
          if (result && (Array.isArray(result) ? result.length > 0 : true)) {
            results[endpoint] = result;
          } else {
            results[endpoint] = "empty";
          }
        } catch (e: any) {
          results[endpoint] = e.message?.includes("404")
            ? "404"
            : `error: ${e.message?.slice(0, 50)}`;
        }
      }

      // Try fetching ALL mappingskills and filter for this job
      try {
        const allMappingSkills = await client.listAll("mappingskills");
        results["mappingskills (all)"] = {
          totalCount: allMappingSkills.length,
          sample: allMappingSkills.slice(0, 3),
          fields: allMappingSkills[0] ? Object.keys(allMappingSkills[0]) : [],
          forThisJob: allMappingSkills.filter(
            (m: any) =>
              m.tableId == jobId ||
              m.table_id == jobId ||
              m.tableid == jobId ||
              m.jobId == jobId ||
              m.job_id == jobId,
          ),
        };
      } catch (e: any) {
        results["mappingskills (all)"] = { error: e.message?.slice(0, 100) };
      }

      // Try skills endpoint to get all available skills
      try {
        const allSkills = await client.listAll("skills");
        results["skills (all)"] = {
          count: allSkills.length,
          sample: allSkills.slice(0, 3),
          fields: allSkills[0] ? Object.keys(allSkills[0]) : [],
        };
      } catch (e: any) {
        results["skills (all)"] = { error: e.message?.slice(0, 100) };
      }

      res.json({ jobId, customerId, results });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Debug: Explore job descriptions endpoint specifically
  app.get("/api/debug/job-descriptions", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      // Try jobdescriptions with various params
      const results: Record<string, any> = {};

      // Basic call
      try {
        const basic = await client.list("jobdescriptions");
        results.basic = {
          count: basic?.length ?? 0,
          sample: basic?.slice(0, 2),
        };
      } catch (e: any) {
        results.basic = { error: e.message };
      }

      // With deleted=0
      try {
        const active = await client.list("jobdescriptions", { deleted: 0 });
        results.withDeleted0 = {
          count: active?.length ?? 0,
          sample: active?.slice(0, 2),
        };
      } catch (e: any) {
        results.withDeleted0 = { error: e.message };
      }

      // listAll
      try {
        const all = await client.listAll("jobdescriptions");
        results.listAll = { count: all?.length ?? 0, sample: all?.slice(0, 2) };
        if (all?.length > 0) {
          results.allFields = Object.keys(all[0]);
        }
      } catch (e: any) {
        results.listAll = { error: e.message };
      }

      res.json(results);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Debug: Verify pipeline data extraction - comprehensive check
  app.get("/api/debug/verify-pipeline", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const { buildDiaryExtractPreview } = await import(
        "./pipelines/diaryExtract"
      );
      const client = getCommusoftClient(settings);

      const fromDate = String(req.query.fromDate || "2026-01-12");
      const toDate = String(req.query.toDate || "2026-01-14");
      const limit = Math.min(Number(req.query.limit || 20), 100);

      const preview = await buildDiaryExtractPreview(
        settings,
        client,
        fromDate,
        toDate,
        limit,
      );

      // Analyze the data for verification
      const skillStats = {
        engineersWithSkills: 0,
        engineersWithoutSkills: 0,
        jobsWithSkills: 0,
        jobsWithoutSkills: 0,
      };

      const seenEngineers = new Map<number, { name: string; skills: string }>();
      const jobSamples: Array<{
        diary_id: number;
        description: string;
        job_skills: string;
        parts_required: boolean;
      }> = [];

      for (const row of preview.rows) {
        if (!seenEngineers.has(row.engineer_id)) {
          seenEngineers.set(row.engineer_id, {
            name: `${row.engineer_name} ${row.engineer_surname}`.trim(),
            skills: row.engineer_skills,
          });
          if (row.engineer_skills) {
            skillStats.engineersWithSkills++;
          } else {
            skillStats.engineersWithoutSkills++;
          }
        }

        if (row.event_type === 1) {
          if (row.job_skills) {
            skillStats.jobsWithSkills++;
          } else {
            skillStats.jobsWithoutSkills++;
          }
          if (jobSamples.length < 5) {
            jobSamples.push({
              diary_id: row.diary_id,
              description: row.description,
              job_skills: row.job_skills,
              parts_required: row.parts_required,
            });
          }
        }
      }

      const engineerSkillsSample = Array.from(seenEngineers.entries())
        .slice(0, 10)
        .map(([id, data]) => ({
          engineer_id: id,
          name: data.name,
          skills: data.skills || "(no skills)",
          skillCount: data.skills ? data.skills.split(", ").length : 0,
        }));

      res.json({
        success: true,
        dateRange: { from: fromDate, to: toDate },
        stats: preview.stats,
        skillStats,
        engineerSkillsSample,
        jobSamples,
        warnings: preview.stats.warnings || [],
        missingFromApi: preview.stats.missingFromApi || [],
        notes: {
          engineer_skills:
            "Built from /skills/{id}/users endpoint - iterates all skills and maps to engineers",
          job_skills:
            "LIMITATION: Commusoft jobs API does not expose skill fields - may be empty",
          parts_required:
            "Uses /customers/{id}/jobs/{jobId}/jobparts?count=true endpoint",
          delta_sync: "Uses MERGE statement to upsert/delete rows in BigQuery",
        },
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Smoke test: Fast validation of API endpoints with pass/fail checks
  app.get("/api/debug/smoke-test", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const checks: Array<{ name: string; passed: boolean; detail: string }> =
        [];
      const endpointDiscovery: Array<{
        endpoint: string;
        status: string;
        detail: string;
      }> = [];
      let sampleJobMapping: any = null;

      // 1. Test API Connection - fetch skills (small endpoint)
      let skills: any[] = [];
      try {
        skills = await client.listAll("skills");
        checks.push({
          name: "API Connection",
          passed: true,
          detail: `Connected to Commusoft API successfully`,
        });
        endpointDiscovery.push({
          endpoint: "skills",
          status: "AVAILABLE",
          detail: `${skills.length} skills found`,
        });
      } catch (e: any) {
        checks.push({
          name: "API Connection",
          passed: false,
          detail: `Failed to connect: ${e?.message || String(e)}`,
        });
        endpointDiscovery.push({
          endpoint: "skills",
          status: "ERROR",
          detail: e?.message || String(e),
        });
      }

      // 2. Test diary events endpoint (next 7 days)
      const today = new Date();
      const fromDate = today.toISOString().split("T")[0];
      const futureDate = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);
      const toDate = futureDate.toISOString().split("T")[0];

      let diaryEvents: any[] = [];
      try {
        diaryEvents = await client.listAll("diaryevents", {
          fromdate: fromDate,
          todate: toDate,
          tabletype: 0,
          basicinfo: 0,
          limit: 100,
        });
        checks.push({
          name: "Diary Events",
          passed: true,
          detail: `Fetched ${diaryEvents.length} events for ${fromDate} to ${toDate}`,
        });
        endpointDiscovery.push({
          endpoint: "diaryevents",
          status: "AVAILABLE",
          detail: `${diaryEvents.length} events`,
        });
      } catch (e: any) {
        checks.push({
          name: "Diary Events",
          passed: false,
          detail: `Failed: ${e?.message || String(e)}`,
        });
        endpointDiscovery.push({
          endpoint: "diaryevents",
          status: "ERROR",
          detail: e?.message || String(e),
        });
      }

      // 3. Find first job event and test job/parts endpoints
      const jobEvents = diaryEvents.filter(
        (e: any) =>
          e.type === "job" || e.typeChar === "j" || Number(e.typeChar) === 1,
      );

      if (jobEvents.length > 0) {
        const sampleEvent = jobEvents[0];

        // Extract nested data from otherDetails and redirectDetails (same as diaryExtract pipeline)
        const otherDetails =
          sampleEvent.otherDetails &&
          typeof sampleEvent.otherDetails === "object" &&
          !Array.isArray(sampleEvent.otherDetails)
            ? sampleEvent.otherDetails
            : {};
        const redirectDetails =
          sampleEvent.redirectDetails &&
          typeof sampleEvent.redirectDetails === "object" &&
          !Array.isArray(sampleEvent.redirectDetails)
            ? sampleEvent.redirectDetails
            : {};

        // Extract jobId from redirectDetails.jobId (primary) or top-level fields (fallback)
        const jobId =
          redirectDetails.jobId ||
          sampleEvent.tablePkId ||
          sampleEvent.table_pk_id ||
          sampleEvent.jobId ||
          sampleEvent.TablePkId ||
          sampleEvent.job_id ||
          sampleEvent.tablePkID;

        // customerId from otherDetails, redirectDetails, or top-level fields
        let customerId =
          otherDetails.customerId ||
          otherDetails.propertyId ||
          redirectDetails.customerId ||
          redirectDetails.propertyId ||
          sampleEvent.customerId ||
          sampleEvent.customer_id ||
          sampleEvent.propertyId ||
          sampleEvent.CustomerId ||
          sampleEvent.property_id;

        // Test jobs endpoint - guard against undefined jobId
        if (!jobId) {
          checks.push({
            name: "Job Data Extraction",
            passed: false,
            detail: `CRITICAL: Could not extract jobId from diary event. Available fields: ${Object.keys(sampleEvent).join(", ")}`,
          });
        } else {
          try {
            const jobData = await client.listAll("jobs", {
              "id[exact]": jobId,
              limit: 1,
              basicinfo: 0,
            });

            if (jobData.length > 0) {
              const job = jobData[0];
              const jobKeys = Object.keys(job);
              const hasSkillField = jobKeys.some(
                (k) =>
                  k.toLowerCase().includes("skill") ||
                  k.toLowerCase().includes("selectedskill"),
              );

              endpointDiscovery.push({
                endpoint: "jobs",
                status: "AVAILABLE",
                detail: `${jobKeys.length} fields returned`,
              });

              // Check for skill fields in job data
              checks.push({
                name: "Job Skills Field",
                passed: false,
                detail: hasSkillField
                  ? `Found skill field in job data`
                  : `API_LIMITATION: jobs endpoint has no skill fields (selectedSkill, skill_id). Checked ${jobKeys.length} fields: ${jobKeys.slice(0, 10).join(", ")}...`,
              });

              // Extract customerId from job response if not already set
              if (!customerId) {
                customerId =
                  job["propertyId"] ||
                  job["Job Customer Id"] ||
                  job["Customer.Account.Number"];
              }

              // Build sample mapping
              sampleJobMapping = {
                diary_event_id: sampleEvent.id,
                job_id: jobId || job["jobId"],
                property_id: job["propertyId"],
                customer_name: job["Customer Name"] || job["Contact Name"],
                customer_address: job["Job Address Line 1"],
                customer_postcode: job["Job Address Postcode"],
                quoted_amount: job["Quoted Amount"],
                job_skills: hasSkillField ? "WOULD BE POPULATED" : "",
                job_fields_checked: jobKeys.length,
                skill_fields_found: jobKeys.filter((k: string) =>
                  k.toLowerCase().includes("skill"),
                ),
              };
            } else {
              endpointDiscovery.push({
                endpoint: "jobs",
                status: "EMPTY",
                detail: `No job found with id=${jobId}`,
              });
            }
          } catch (e: any) {
            endpointDiscovery.push({
              endpoint: "jobs",
              status: "ERROR",
              detail: e?.message || String(e),
            });
          }
        }

        // Test parts endpoint - use jobId from job response if needed
        const finalJobId = jobId || sampleJobMapping?.job_id;
        const finalCustomerId = customerId || sampleJobMapping?.property_id;

        if (finalJobId && finalCustomerId) {
          try {
            const partsEndpoint = `customers/${finalCustomerId}/jobs/${finalJobId}/jobparts`;
            const partsResponse = await client.getJson(partsEndpoint, {
              params: { count: "true" },
            });
            const partsCount =
              partsResponse?.count ||
              partsResponse?.totalRecords ||
              (Array.isArray(partsResponse) ? partsResponse.length : 0);

            checks.push({
              name: "Parts Check",
              passed: true,
              detail: `Jobparts endpoint works. Job ${finalJobId} (customer ${finalCustomerId}) has ${partsCount} parts`,
            });
            endpointDiscovery.push({
              endpoint: `customers/{id}/jobs/{id}/jobparts`,
              status: "AVAILABLE",
              detail: `parts_required=${partsCount > 0}`,
            });

            if (sampleJobMapping) {
              sampleJobMapping.parts_required = partsCount > 0;
              sampleJobMapping.parts_count = partsCount;
            }
          } catch (e: any) {
            const errMsg = e?.message || String(e);
            const is404 =
              errMsg.includes("404") || errMsg.includes("Not Found");
            checks.push({
              name: "Parts Check",
              passed: is404,
              detail: is404
                ? `Jobparts endpoint not available for this job (404) - parts_required will be false`
                : `Error: ${errMsg}`,
            });
            endpointDiscovery.push({
              endpoint: `customers/{id}/jobs/{id}/jobparts`,
              status: is404 ? "NOT_FOUND" : "ERROR",
              detail: errMsg,
            });
          }
        }

        checks.push({
          name: "Customer Data",
          passed: Boolean(
            sampleJobMapping?.customer_name ||
              sampleJobMapping?.customer_address,
          ),
          detail: sampleJobMapping?.customer_name
            ? `Customer data available from jobs endpoint: ${sampleJobMapping.customer_name}`
            : `No customer data in sample job`,
        });
      } else {
        checks.push({
          name: "Job Events",
          passed: true,
          detail: `No job events in next 7 days (${diaryEvents.length} total events found)`,
        });
      }

      // 4. Test engineer skills lookup
      if (skills.length > 0) {
        try {
          const firstSkill = skills[0];
          const skillId = firstSkill.id || firstSkill.ID;
          const skillUsers = await client.listAll(`skills/${skillId}/users`);

          checks.push({
            name: "Engineer Skills",
            passed: true,
            detail: `skills/{id}/users works: ${skillUsers.length} engineers have skill "${firstSkill.description || firstSkill.name}"`,
          });
          endpointDiscovery.push({
            endpoint: "skills/{id}/users",
            status: "AVAILABLE",
            detail: `${skillUsers.length} users for skill ${skillId}`,
          });
        } catch (e: any) {
          checks.push({
            name: "Engineer Skills",
            passed: false,
            detail: `skills/{id}/users failed: ${e?.message || String(e)}`,
          });
        }
      }

      // 5. Document API limitations
      const apiLimitations = [
        {
          field: "job_skills",
          reason:
            "jobs endpoint does not expose selectedSkill or skill_id fields",
          endpointsTried: ["jobs", "mappingskills"],
        },
      ];

      checks.push({
        name: "API Limitations Documented",
        passed: true,
        detail: `${apiLimitations.length} known limitation(s): ${apiLimitations.map((l) => l.field).join(", ")}`,
      });

      // Critical checks that MUST pass for overall PASS - excludes known API limitations
      const knownLimitations = ["Job Skills Field"];
      const criticalChecks = checks.filter(
        (c) => !knownLimitations.includes(c.name),
      );
      const criticalPassed = criticalChecks.every((c) => c.passed);
      const passedCount = checks.filter((c) => c.passed).length;

      // Calculate failed critical checks for summary
      const failedCritical = criticalChecks.filter((c) => !c.passed);

      res.json({
        result: criticalPassed ? "PASS" : "FAIL",
        summary: criticalPassed
          ? `${passedCount}/${checks.length} checks passed (${knownLimitations.length} known API limitation)`
          : `FAILED: ${failedCritical.map((c) => c.name).join(", ")}`,
        dateRange: { from: fromDate, to: toDate },
        skillCount: skills.length,
        eventCount: diaryEvents.length,
        jobEventCount: jobEvents.length,
        checks,
        endpointDiscovery,
        sampleJobMapping,
        apiLimitations,
      });
    } catch (e: any) {
      res.status(500).json({
        result: "ERROR",
        summary: "Smoke test failed with error",
        error: e?.message || String(e),
      });
    }
  });

  // Diary Diagnostics: Comprehensive debug endpoint for diagnosing missing events and fields
  app.get("/api/debug/diary-diagnostics", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      // Parse query params
      const today = new Date();
      const defaultFromDate = today.toISOString().split("T")[0];
      const futureDate = new Date(today.getTime() + 30 * 24 * 60 * 60 * 1000);
      const defaultToDate = futureDate.toISOString().split("T")[0];

      const fromdate = String(req.query.fromdate || defaultFromDate);
      const todate = String(req.query.todate || defaultToDate);
      const limit = Math.min(Number(req.query.limit) || 25, 100);
      const engineerId = req.query.engineerId
        ? Number(req.query.engineerId)
        : null;
      const includeRaw =
        req.query.includeRaw === "1" || req.query.includeRaw === "true";

      // Get diary endpoint from settings
      const diaryEndpoint =
        settings?.commusoft?.endpoints?.diary || "diaryevents";
      const baseUrl =
        settings?.commusoft?.baseUrl ||
        "https://app.commusoft.co.uk/webservice_dev.php/api/v1";

      // A) Request info (redact tokens)
      const requestInfo = {
        baseUrl: baseUrl.replace(/token=[^&]+/g, "token=***REDACTED***"),
        diaryEndpoint,
        queryParams: {
          fromdate,
          todate,
          tabletype: 0,
          basicinfo: 0,
        },
        engineerFilter: engineerId,
        limit,
        includeRaw,
      };

      // Fetch diary events
      let allEvents: any[] = [];
      try {
        allEvents = await client.listAll(diaryEndpoint, {
          fromdate,
          todate,
          tabletype: 0,
          basicinfo: 0,
        });
      } catch (e: any) {
        res.status(500).json({
          error: "Failed to fetch diary events",
          detail: e?.message || String(e),
          request: requestInfo,
        });
        return;
      }

      // Filter by engineer if specified
      const filteredEvents = engineerId
        ? allEvents.filter((e: any) => {
            const resourceId =
              e.resourceId ||
              e.resource_id ||
              e.userId ||
              e.user_id ||
              e.engineerId ||
              e.engineer_id ||
              e.ResourceId ||
              e.UserId;
            return Number(resourceId) === engineerId;
          })
        : allEvents;

      // B) Counts
      let missingResourceId = 0;
      let missingStartOrEnd = 0;
      let jobLikeEvents = 0;
      let normalEvents = 0;
      let missingJobIdWhenJobLike = 0;

      for (const e of filteredEvents) {
        // Check resource/engineer id
        const resourceId =
          e.resourceId ||
          e.resource_id ||
          e.userId ||
          e.user_id ||
          e.engineerId ||
          e.engineer_id ||
          e.ResourceId ||
          e.UserId;
        if (!resourceId) missingResourceId++;

        // Check start/end
        const start =
          e.start ||
          e.Start ||
          e.startDate ||
          e.start_date ||
          e.from ||
          e.fromDate;
        const end =
          e.end || e.End || e.endDate || e.end_date || e.to || e.toDate;
        if (!start || !end) missingStartOrEnd++;

        // Check if job-like (has type indicating job)
        const typeChar = e.typeChar || e.type_char || e.typechar;
        const eventType = e.type || e.Type || e.eventType;
        const isJobLike =
          typeChar === "j" ||
          typeChar === "J" ||
          Number(typeChar) === 1 ||
          eventType === "job" ||
          eventType === "Job" ||
          eventType === 1;

        // Extract jobId from redirectDetails
        const redirectDetails =
          e.redirectDetails &&
          typeof e.redirectDetails === "object" &&
          !Array.isArray(e.redirectDetails)
            ? e.redirectDetails
            : {};
        const jobId =
          redirectDetails.jobId ||
          e.tablePkId ||
          e.table_pk_id ||
          e.jobId ||
          e.TablePkId ||
          e.job_id ||
          e.tablePkID;

        if (isJobLike) {
          jobLikeEvents++;
          if (!jobId) missingJobIdWhenJobLike++;
        } else {
          normalEvents++;
        }
      }

      const counts = {
        eventsFetched: allEvents.length,
        eventsAfterEngineerFilter: filteredEvents.length,
        jobLikeEvents,
        normalEvents,
        missingResourceId,
        missingStartOrEnd,
        missingJobIdWhenJobLike,
      };

      // C) Key Inventory (first 50 events)
      const keyInventoryEvents = filteredEvents.slice(0, 50);
      const topLevelKeysUnion = new Set<string>();
      const exampleKeyValues: Record<string, any> = {
        resourceId: null,
        start: null,
        end: null,
        title: null,
        type: null,
        tablePkId: null,
        lockFlag: null,
      };

      for (const e of keyInventoryEvents) {
        Object.keys(e).forEach((k) => topLevelKeysUnion.add(k));

        // Capture first non-null example for each key
        if (exampleKeyValues.resourceId === null) {
          exampleKeyValues.resourceId =
            e.resourceId ||
            e.resource_id ||
            e.userId ||
            e.user_id ||
            e.engineerId ||
            e.engineer_id ||
            e.ResourceId ||
            e.UserId ||
            null;
        }
        if (exampleKeyValues.start === null) {
          exampleKeyValues.start =
            e.start ||
            e.Start ||
            e.startDate ||
            e.start_date ||
            e.from ||
            e.fromDate ||
            null;
        }
        if (exampleKeyValues.end === null) {
          exampleKeyValues.end =
            e.end ||
            e.End ||
            e.endDate ||
            e.end_date ||
            e.to ||
            e.toDate ||
            null;
        }
        if (exampleKeyValues.title === null) {
          exampleKeyValues.title =
            e.title ||
            e.Title ||
            e.description ||
            e.Description ||
            e.summary ||
            null;
        }
        if (exampleKeyValues.type === null) {
          exampleKeyValues.type =
            e.type ||
            e.Type ||
            e.typeChar ||
            e.type_char ||
            e.eventType ||
            null;
        }
        if (exampleKeyValues.tablePkId === null) {
          const rd =
            e.redirectDetails && typeof e.redirectDetails === "object"
              ? e.redirectDetails
              : {};
          exampleKeyValues.tablePkId =
            rd.jobId ||
            e.tablePkId ||
            e.table_pk_id ||
            e.jobId ||
            e.TablePkId ||
            null;
        }
        if (exampleKeyValues.lockFlag === null) {
          exampleKeyValues.lockFlag =
            e.lock_event || e.lockEvent || e.locked || e.isLocked || null;
        }
      }

      const keyInventory = {
        topLevelKeysUnion: Array.from(topLevelKeysUnion).sort(),
        exampleKeyValues,
      };

      // D) Sample (up to limit events)
      const sampleEvents = filteredEvents.slice(0, limit);
      const sample = sampleEvents.map((e: any) => {
        // Extract all fields with fallbacks
        const resourceId =
          e.resourceId ||
          e.resource_id ||
          e.userId ||
          e.user_id ||
          e.engineerId ||
          e.engineer_id ||
          e.ResourceId ||
          e.UserId ||
          null;
        const start =
          e.start ||
          e.Start ||
          e.startDate ||
          e.start_date ||
          e.from ||
          e.fromDate ||
          null;
        const end =
          e.end || e.End || e.endDate || e.end_date || e.to || e.toDate || null;
        const title =
          e.title ||
          e.Title ||
          e.description ||
          e.Description ||
          e.summary ||
          null;
        const type =
          e.type || e.Type || e.typeChar || e.type_char || e.eventType || null;

        // Extract nested data
        const otherDetails =
          e.otherDetails &&
          typeof e.otherDetails === "object" &&
          !Array.isArray(e.otherDetails)
            ? e.otherDetails
            : {};
        const redirectDetails =
          e.redirectDetails &&
          typeof e.redirectDetails === "object" &&
          !Array.isArray(e.redirectDetails)
            ? e.redirectDetails
            : {};

        const jobId =
          redirectDetails.jobId ||
          e.tablePkId ||
          e.table_pk_id ||
          e.jobId ||
          e.TablePkId ||
          e.job_id ||
          e.tablePkID ||
          null;

        // Locked status
        const lockValue = e.lock_event || e.lockEvent || e.locked || e.isLocked;
        const locked =
          lockValue === 2 ||
          lockValue === "2" ||
          lockValue === true ||
          lockValue === "true";

        // Customer fields present check - from otherDetails
        const customer_fields_present = {
          firstName: Boolean(
            otherDetails.customerName ||
              otherDetails.contactName ||
              e.customerFirstName,
          ),
          surname: Boolean(
            otherDetails.customerName ||
              otherDetails.contactName ||
              e.customerSurname,
          ),
          address1: Boolean(
            otherDetails.addressline ||
              otherDetails.addressline1 ||
              e.addressLine1,
          ),
          postcode: Boolean(otherDetails.postcode || e.postcode),
        };

        // Parts required - can only know from diary payload if explicitly present
        const partsFromPayload =
          e.parts_required || e.partsRequired || e.hasParts;
        const parts_required =
          partsFromPayload !== undefined
            ? { value: Boolean(partsFromPayload), source: "diary_payload" }
            : {
                unknown_from_diary_payload: true,
                note: "Must call jobparts endpoint to determine",
              };

        // Job skills - search nested objects but never fall back to title/description
        let job_skills: string | null = null;
        const skillId =
          otherDetails.skillId ||
          otherDetails.skill_id ||
          e.skillId ||
          e.skill_id ||
          e.selectedSkill ||
          e.selectedSkillId ||
          redirectDetails.skillId;
        if (skillId) {
          job_skills = String(skillId);
        }

        // Reasons why this event might be missing from pipeline output
        const whyThisEventMightBeMissing: string[] = [];
        if (!resourceId)
          whyThisEventMightBeMissing.push("missing engineer/resource id");
        if (!start || !end)
          whyThisEventMightBeMissing.push("missing start/end");

        const typeChar = e.typeChar || e.type_char || e.typechar;
        const isJobLike =
          typeChar === "j" ||
          typeChar === "J" ||
          Number(typeChar) === 1 ||
          type === "job" ||
          type === "Job" ||
          type === 1;
        if (isJobLike && !jobId)
          whyThisEventMightBeMissing.push(
            "jobId missing so job enrichment can't run",
          );
        if (!otherDetails.postcode && !e.postcode)
          whyThisEventMightBeMissing.push(
            "postcode not present in diary payload",
          );
        if (
          !customer_fields_present.firstName &&
          !customer_fields_present.surname
        ) {
          whyThisEventMightBeMissing.push(
            "customer name not present in diary payload",
          );
        }

        const sampleItem: any = {
          diaryId: e.id || e.ID || e.diaryId,
          engineerId: resourceId,
          start,
          end,
          title,
          type,
          jobId,
          locked,
          parts_required,
          job_skills,
          customer_fields_present,
          whyThisEventMightBeMissing,
        };

        // Include raw payload if requested (truncated to ~10KB)
        if (includeRaw) {
          const rawStr = JSON.stringify(e);
          sampleItem.raw =
            rawStr.length > 10000
              ? JSON.parse(rawStr.slice(0, 10000) + '...[TRUNCATED]"}')
              : e;
        }

        return sampleItem;
      });

      res.json({
        request: requestInfo,
        counts,
        keyInventory,
        sample,
      });
    } catch (e: any) {
      res.status(500).json({
        error: "Diary diagnostics failed",
        detail: e?.message || String(e),
      });
    }
  });

  // Debug: Skill resolution for a specific diary event
  app.get("/api/debug/skill-resolution/:diaryEventId", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const diaryEventId = Number(req.params.diaryEventId);
      if (!diaryEventId || isNaN(diaryEventId)) {
        res.status(400).json({ error: "Valid diaryEventId required" });
        return;
      }

      // Fetch skills lookup
      const skills = await client.listAll("skills");
      const skillIdToName = new Map<number, string>();
      for (const skill of skills) {
        const id = skill.id || skill.ID;
        const name =
          skill.description || skill.Description || skill.name || skill.Name;
        if (id && name) {
          skillIdToName.set(Number(id), String(name));
        }
      }

      // Fetch diary events for a range that should include this event
      const today = new Date();
      const fromDate = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split("T")[0];
      const toDate = new Date(today.getTime() + 90 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split("T")[0];

      const events = await client.listAll("diaryevents", {
        fromdate: fromDate,
        todate: toDate,
        basicinfo: 0,
        tabletype: 0,
      });

      const targetEvent = events.find(
        (e: any) => Number(e.id) === diaryEventId,
      );
      if (!targetEvent) {
        res.json({
          success: false,
          error: `Diary event ${diaryEventId} not found in range ${fromDate} to ${toDate}`,
          eventsChecked: events.length,
        });
        return;
      }

      // Deep search for any skill-related keys
      const skillRelatedKeys: Record<string, any> = {};
      const searchForSkillKeys = (obj: any, prefix = "") => {
        if (!obj || typeof obj !== "object") return;
        for (const [key, value] of Object.entries(obj)) {
          const fullKey = prefix ? `${prefix}.${key}` : key;
          if (
            key.toLowerCase().includes("skill") ||
            key.toLowerCase().includes("selected")
          ) {
            skillRelatedKeys[fullKey] = value;
          }
          if (
            typeof value === "object" &&
            value !== null &&
            !Array.isArray(value)
          ) {
            searchForSkillKeys(value, fullKey);
          }
        }
      };
      searchForSkillKeys(targetEvent);

      // Try to resolve skill
      const otherDetails = targetEvent.otherDetails || {};
      const redirectDetails = targetEvent.redirectDetails || {};

      const skillIdCandidates = [
        {
          source: "event.selectedSkill",
          value:
            targetEvent.selectedSkill ||
            targetEvent.selectedskill ||
            targetEvent.SelectedSkill,
        },
        {
          source: "event.skillId",
          value:
            targetEvent.skillId || targetEvent.skill_id || targetEvent.SkillId,
        },
        {
          source: "otherDetails.selectedSkill",
          value: otherDetails.selectedSkill || otherDetails.selectedskill,
        },
        {
          source: "otherDetails.skillId",
          value: otherDetails.skillId || otherDetails.skill_id,
        },
        { source: "otherDetails.skillName", value: otherDetails.skillName },
        {
          source: "redirectDetails.selectedSkill",
          value: redirectDetails.selectedSkill,
        },
        { source: "redirectDetails.skillId", value: redirectDetails.skillId },
      ];

      let resolvedSkillId: number | null = null;
      let resolvedSkillName: string | null = null;
      let resolvedFrom: string | null = null;

      for (const { source, value } of skillIdCandidates) {
        if (
          value !== undefined &&
          value !== null &&
          value !== "" &&
          value !== 0
        ) {
          if (typeof value === "string" && isNaN(Number(value))) {
            resolvedSkillName = value;
            resolvedFrom = source;
          } else {
            resolvedSkillId = Number(value);
            resolvedSkillName = skillIdToName.get(resolvedSkillId) || null;
            resolvedFrom = source;
          }
          break;
        }
      }

      res.json({
        success: true,
        diaryEventId,
        eventType: targetEvent.type || targetEvent.typeChar,
        title: targetEvent.title,
        description: targetEvent.title, // Note: title IS the description in Commusoft
        skillRelatedKeysFound:
          Object.keys(skillRelatedKeys).length > 0
            ? skillRelatedKeys
            : "NONE - No skill fields in API response",
        skillIdCandidatesChecked: skillIdCandidates.map((c) => ({
          ...c,
          value: c.value ?? null,
        })),
        resolution: {
          resolvedFrom,
          skillId: resolvedSkillId,
          skillName: resolvedSkillName,
          job_skills: resolvedSkillName || null, // This is what would be stored
        },
        conclusion: resolvedSkillName
          ? `Skill resolved: "${resolvedSkillName}" from ${resolvedFrom}`
          : "NO SKILL FOUND - Commusoft API does not expose selectedSkill in diary events. job_skills will be NULL.",
        availableSkills: Array.from(skillIdToName.entries())
          .slice(0, 10)
          .map(([id, name]) => ({ id, name })),
        rawEventKeys: Object.keys(targetEvent),
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Debug: Raw diary events with resolved mappings
  app.get("/api/debug/diaryevents", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      // Date range from query params or default to 7 days
      const fromDate =
        (req.query.from as string) || new Date().toISOString().split("T")[0];
      const toDateDefault = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split("T")[0];
      const toDate = (req.query.to as string) || toDateDefault;
      const limit = parseInt((req.query.limit as string) || "5", 10);

      // Fetch diary events
      const events = await client.listAll("diaryevents", {
        fromdate: fromDate,
        todate: toDate,
        basicinfo: 0,
        tabletype: 0,
      });

      // Fetch users for name lookup
      const users = await client.listAll("users");
      const userMap = new Map<number, { name: string; surname: string }>();
      for (const u of users) {
        const id = Number(u.id || u.ID);
        if (id) {
          userMap.set(id, {
            name: u.Name || u.name || "",
            surname: u.Surname || u.surname || "",
          });
        }
      }

      // Count by type
      const countsByType: Record<string, number> = {};
      for (const event of events) {
        const type = event.type || event.typeChar || "unknown";
        countsByType[type] = (countsByType[type] || 0) + 1;
      }

      // Count by engineer
      const countsByEngineer: Record<number, { name: string; count: number }> =
        {};
      for (const event of events) {
        const engineerId = Number(event.resourceId || event.userId || 0);
        if (engineerId > 0) {
          if (!countsByEngineer[engineerId]) {
            const user = userMap.get(engineerId);
            countsByEngineer[engineerId] = {
              name: user
                ? `${user.name} ${user.surname}`.trim()
                : `Engineer ${engineerId}`,
              count: 0,
            };
          }
          countsByEngineer[engineerId].count++;
        }
      }

      // Sample events with resolved mapping
      const sampleEvents = events.slice(0, limit).map((event: any) => {
        const engineerId = Number(event.resourceId || event.userId || 0);
        const user = userMap.get(engineerId);
        const otherDetails = event.otherDetails || {};
        const redirectDetails = event.redirectDetails || {};

        return {
          raw: {
            id: event.id,
            title: event.title,
            type: event.type || event.typeChar,
            start: event.start,
            end: event.end,
            resourceId: event.resourceId,
            lock_event: event.lock_event,
            otherDetails_keys: Object.keys(otherDetails),
            redirectDetails_keys: Object.keys(redirectDetails),
          },
          resolved: {
            diary_id: Number(event.id),
            from_datetime: event.start,
            to_datetime: event.end,
            engineer_id: engineerId,
            engineer_name: user?.name || "",
            engineer_surname: user?.surname || "",
            description: event.title,
            event_type: event.type === "job" || event.typeChar === "j" ? 1 : 0,
            table_pk_id: Number(redirectDetails.jobId) || null,
            customer_name:
              otherDetails.customerName || otherDetails.contactName || null,
            customer_postcode: otherDetails.postcode || null,
            locked: event.lock_event === 2 || event.type !== "job",
          },
        };
      });

      res.json({
        success: true,
        dateRange: { from: fromDate, to: toDate },
        counts: {
          totalEvents: events.length,
          byType: countsByType,
          byEngineer: countsByEngineer,
        },
        sampleEvents,
        notes: {
          usage:
            "GET /api/debug/diaryevents?from=YYYY-MM-DD&to=YYYY-MM-DD&limit=N",
          defaults: "from=today, to=today+7days, limit=5",
        },
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // ======================================================================
  // Customer Lookup (Atlas → before conversation)
  // ======================================================================
  app.get("/api/customer-lookup", async (req, res) => {
    try {
      const phone = String(req.query.phone || "");

      if (!phone) {
        return res.status(400).json({
          error: "phone parameter required",
        });
      }

      // normalize phone
      const normalizedPhone = phone.replace(/\D/g, "");

      const settings = await loadSettings();
      const bq = getBigQuery(settings);

      if (!bq) {
        return res.json({
          customer_type: "new",
        });
      }

      const query = `
      SELECT
        customer_id,
        first_name,
        last_name,
        primary_phone,
        email,
        postcode,
        address_line1
      FROM \`aquila-479614.ai_intergration_data.customer_data\`
      WHERE
        REGEXP_REPLACE(primary_phone, r'[^0-9]', '') LIKE CONCAT('%', RIGHT(@phone,10))
        OR REGEXP_REPLACE(phone_numbers, r'[^0-9]', '') LIKE CONCAT('%', RIGHT(@phone,10))
      LIMIT 1
      `;

      const [rows] = await bq.query({
        query,
        params: { phone: normalizedPhone },
      });

      if (!rows || rows.length === 0) {
        return res.json({
          customer_type: "new",
        });
      }

      const customer = rows[0];

      return res.json({
        customer_type: "existing",
        commusoft_id: customer.customer_id,
        first_name: customer.first_name,
        last_name: customer.last_name,
        email: customer.email,
        postcode: customer.postcode,
        address: customer.address_line1,
      });
    } catch (error: any) {
      console.error("Customer lookup error:", error.message);

      return res.json({
        customer_type: "new",
      });
    }
  });
  // ======================================================================
  // Atlas AI → HubSpot Lead Intake
  // ======================================================================

  app.post("/api/atlas/lead", async (req, res) => {
    try {
      const HUBSPOT_TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;

      if (!HUBSPOT_TOKEN) {
        return res.status(500).json({ error: "Missing HUBSPOT_ACCESS_TOKEN" });
      }

      const {
        customer_name,
        customer_mobile,
        customer_email,
        survey_type,
        fuel_type,
        lead_source,
        campaign_id,
        campaign_name,
        ad_group,
        keyword,
        customer_type,
        commusoft_id,
        notes,
      } = req.body;

      console.log("[Atlas Lead Incoming]", {
        name: customer_name,
        phone: customer_mobile,
        email: customer_email,
      });

      if (!customer_name || !customer_mobile) {
        return res
          .status(400)
          .json({ error: "customer_name and customer_mobile required" });
      }

      const [firstname, ...rest] = customer_name.split(" ");
      const lastname = rest.join(" ");

      // ==========================================================
      // 1️⃣ Find or Create Contact
      // ==========================================================

      let contactId;

      // search existing contact by email OR phone
      const filterGroups: any[] = [];

      if (customer_email) {
        filterGroups.push({
          filters: [
            {
              propertyName: "email",
              operator: "EQ",
              value: customer_email,
            },
          ],
        });
      }

      if (customer_mobile) {
        filterGroups.push({
          filters: [
            {
              propertyName: "phone",
              operator: "EQ",
              value: customer_mobile,
            },
          ],
        });
      }

      if (filterGroups.length > 0) {
        const searchResponse = await axios.post(
          "https://api.hubapi.com/crm/v3/objects/contacts/search",
          {
            filterGroups,
            limit: 1,
          },
          {
            headers: {
              Authorization: `Bearer ${HUBSPOT_TOKEN}`,
              "Content-Type": "application/json",
            },
          },
        );

        if (searchResponse.data.total > 0) {
          contactId = searchResponse.data.results[0].id;
          console.log("Duplicate HubSpot contact found:", contactId);
        }
      }
      //create if not found
      if (!contactId) {
        // Map Atlas values to HubSpot allowed options
        const surveyTypeMap: Record<string, string> = {
          Boiler: "Home",
          Heating: "Home",
          Home: "Home",
          Video: "Video",
        };

        const customerTypeMap: Record<string, string> = {
          Homeowner: "new",
          Tenant: "new",
          Landlord: "new",
          Existing: "existing",
          New: "new",
        };

        const mappedSurveyType = surveyTypeMap[survey_type] || "Home";
        const mappedCustomerType = customerTypeMap[customer_type] || "new";

        const contact = await axios.post(
          "https://api.hubapi.com/crm/v3/objects/contacts",
          {
            properties: {
              firstname,
              lastname,
              phone: customer_mobile,
              email: customer_email || "",
              lead_source,
              campaign_id,
              campaign_name,
              ad_group,
              keyword,
              customer_type: mappedCustomerType,
              commusoft_id,
              fuel_type,
              survey_type: mappedSurveyType,
            },
          },
          {
            headers: {
              Authorization: `Bearer ${HUBSPOT_TOKEN}`,
              "Content-Type": "application/json",
            },
          },
        );

        contactId = contact.data.id;
      }
      // ==========================================================
      // 2️⃣ Create Deal
      // ==========================================================

      const deal = await axios.post(
        "https://api.hubapi.com/crm/v3/objects/deals",
        {
          properties: {
            dealname: `${customer_name} Heating Survey`,
            pipeline: "3623333093",
            dealstage: "4980711621",
          },
        },
        {
          headers: {
            Authorization: `Bearer ${HUBSPOT_TOKEN}`,
            "Content-Type": "application/json",
          },
        },
      );

      const dealId = deal.data.id;

      // ==========================================================
      // Notify Office
      // ==========================================================

      await notifyOffice(`
      🚨 New AI Lead Created

      Name: ${customer_name}
      Phone: ${customer_mobile}
      Email: ${customer_email || "N/A"}

      HubSpot Deal ID: ${dealId}
      `);

      // ======================================================================
      // Atlas → Human Escalation
      // ======================================================================

      // ==========================================================
      // 3️⃣ Associate Contact + Deal
      // ==========================================================

      await axios.put(
        `https://api.hubapi.com/crm/v4/objects/deals/${dealId}/associations/contacts/${contactId}`,
        [
          {
            associationCategory: "HUBSPOT_DEFINED",
            associationTypeId: 3,
          },
        ],
        {
          headers: {
            Authorization: `Bearer ${HUBSPOT_TOKEN}`,
            "Content-Type": "application/json",
          },
        },
      );

      res.json({
        success: true,
        contactId,
        dealId,
      });
    } catch (error: any) {
      console.error(
        "Atlas Lead Error:",
        error?.response?.data || error.message,
      );

      res.status(500).json({
        error: error?.response?.data || error.message,
      });
    }
  });

  app.post("/api/atlas/request-human", async (req, res) => {
    try {
      const { name, phone } = req.body;

      await notifyOffice(`
  ⚠️ Customer Requested HUMAN AGENT

  Name: ${name}
  Phone: ${phone}

  Please call customer immediately.
  `);

      res.json({ success: true });
    } catch (error: any) {
      console.error("Human request error:", error.message);

      res.status(500).json({
        error: error.message,
      });
    }
  });

  app.post("/api/hubspot/deal-stage-change", async (req, res) => {
    try {
      const events = req.body;
      const HUBSPOT_TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;

      // Surveyor mapping: HubSpot owner email → Commusoft resourceId
      const SURVEYOR_MAP: Record<string, number> = {
        "jon@aquila-plumbing.com": 4,
      };
      const DEFAULT_RESOURCE_ID = 4;

      for (const event of events) {
        if (
          event.subscriptionType === "deal.propertyChange" &&
          event.propertyName === "dealstage"
        ) {
          const dealId = event.objectId;
          const stageValue = event.propertyValue;

          console.log("Deal stage changed:", dealId, stageValue);

          if (stageValue === "4980711626") {
            console.log("Deal WON detected:", dealId);

            // 1️⃣ Fetch deal details
            const deal = await axios.get(
              `https://api.hubapi.com/crm/v3/objects/deals/${dealId}?properties=dealname,hubspot_owner_id,closedate`,
              { headers: { Authorization: `Bearer ${HUBSPOT_TOKEN}` } },
            );
            const dealData = deal.data.properties;
            console.log("Deal data:", dealData);

            // 2️⃣ Fetch deal owner email for surveyor mapping
            let resourceId = DEFAULT_RESOURCE_ID;
            try {
              if (dealData.hubspot_owner_id) {
                const ownerRes = await axios.get(
                  `https://api.hubapi.com/crm/v3/owners/${dealData.hubspot_owner_id}`,
                  { headers: { Authorization: `Bearer ${HUBSPOT_TOKEN}` } },
                );
                const ownerEmail = ownerRes.data.email;
                console.log("Deal owner email:", ownerEmail);
                resourceId = SURVEYOR_MAP[ownerEmail] ?? DEFAULT_RESOURCE_ID;
                console.log("Mapped resourceId:", resourceId);
              }
            } catch (ownerErr: any) {
              console.warn(
                "Could not fetch deal owner, using default resourceId:",
                ownerErr.message,
              );
            }

            // 3️⃣ Fetch associated contact
            const associations = await axios.get(
              `https://api.hubapi.com/crm/v4/objects/deals/${dealId}/associations/contacts`,
              { headers: { Authorization: `Bearer ${HUBSPOT_TOKEN}` } },
            );

            if (
              !associations.data.results ||
              associations.data.results.length === 0
            ) {
              console.log("No contact associated with deal:", dealId);
              continue;
            }

            const contactId = associations.data.results[0].toObjectId;
            console.log("Contact ID:", contactId);

            // 4️⃣ Fetch contact details
            const contact = await axios.get(
              `https://api.hubapi.com/crm/v3/objects/contacts/${contactId}?properties=firstname,lastname,email,phone,commusoft_id`,
              { headers: { Authorization: `Bearer ${HUBSPOT_TOKEN}` } },
            );
            const contactData = contact.data.properties;
            console.log("Contact data:", contactData);

            const { getCommusoftClient } = await import("./pipelines");
            const commusoftClient = getCommusoftClient(await loadSettings());

            const genUuid = () =>
              "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
                const r = (Math.random() * 16) | 0;
                return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
              });

            // 5️⃣ Get or create Commusoft customer
            let commusoftCustomerId = contactData.commusoft_id || null;

            if (!commusoftCustomerId) {
              console.log("Creating customer in Commusoft...");

              const customerResult = await commusoftClient.postJson(
                `customers/1`,
                {
                  "customertype[uuid]": genUuid(),
                  "customertype[contacts][uuid]": genUuid(),
                  "customertype[contacts][name]":
                    contactData.firstname || "Unknown",
                  "customertype[contacts][surname]":
                    contactData.lastname || contactData.firstname || "Unknown",
                  "customertype[contacts][contactsemail][emailaddress]":
                    contactData.email || "",
                  "customertype[addressline1]": "Unknown",
                  "customertype[postcode]": "Unknown",
                },
                true,
              );

              const d = customerResult.data;
              commusoftCustomerId =
                d?.id ||
                d?.ID ||
                d?.Id ||
                d?.data?.id ||
                d?.customerId ||
                (typeof d === "number" ? d : null) ||
                (typeof d === "string" && /^\d+$/.test(d) ? Number(d) : null);

              if (!commusoftCustomerId) {
                const loc = d?.location || d?.Location;
                if (loc) {
                  const match = String(loc).match(/\/(\d+)$/);
                  if (match) commusoftCustomerId = Number(match[1]);
                }
              }

              console.log("Commusoft customer created:", commusoftCustomerId);

              // Save back to HubSpot
              if (commusoftCustomerId) {
                try {
                  await axios.patch(
                    `https://api.hubapi.com/crm/v3/objects/contacts/${contactId}`,
                    {
                      properties: { commusoft_id: String(commusoftCustomerId) },
                    },
                    {
                      headers: {
                        Authorization: `Bearer ${HUBSPOT_TOKEN}`,
                        "Content-Type": "application/json",
                      },
                    },
                  );
                  console.log("✅ Commusoft ID saved to HubSpot contact");
                } catch (patchErr: any) {
                  console.warn(
                    "Could not save commusoft_id to HubSpot:",
                    patchErr.message,
                  );
                }
              }
            } else {
              console.log(
                "ℹ️ Existing Commusoft customer:",
                commusoftCustomerId,
              );
            }

            if (!commusoftCustomerId) {
              throw new Error("Failed to resolve Commusoft customer ID");
            }

            // 6️⃣ Create Commusoft job
            console.log("Creating Commusoft job...");
            const job = await commusoftClient.postJson(
              `customers/${commusoftCustomerId}/jobs`,
              { description: dealData.dealname || "Heating Survey" },
              true,
            );
            console.log("[DEBUG] Job response:", JSON.stringify(job, null, 2));

            const jd = job.data;
            const jobId =
              jd?.id ||
              jd?.ID ||
              jd?.jobId ||
              jd?.data?.id ||
              (typeof jd === "number" ? jd : null) ||
              (typeof jd === "string" && /^\d+$/.test(jd) ? Number(jd) : null);

            console.log("✅ Commusoft job created:", jobId);

            // 7️⃣ Create Commusoft diary event
            // Use deal close date if available, otherwise default to tomorrow 9am
            let eventStart: string;
            let eventEnd: string;

            if (dealData.closedate) {
              const closeDate = new Date(dealData.closedate);
              closeDate.setHours(9, 0, 0, 0);
              const closeEnd = new Date(closeDate.getTime() + 60 * 60 * 1000);
              eventStart = closeDate.toISOString();
              eventEnd = closeEnd.toISOString();
            } else {
              const tomorrow = new Date();
              tomorrow.setDate(tomorrow.getDate() + 1);
              tomorrow.setHours(9, 0, 0, 0);
              const tomorrowEnd = new Date(tomorrow.getTime() + 60 * 60 * 1000);
              eventStart = tomorrow.toISOString();
              eventEnd = tomorrowEnd.toISOString();
            }

            console.log("Creating Commusoft diary event...");
            console.log(
              "resourceId:",
              resourceId,
              "start:",
              eventStart,
              "end:",
              eventEnd,
            );

            const diaryPayload: Record<string, any> = {
              "data[customerId]": commusoftCustomerId,
              "data[event_start]": eventStart,
              "data[event_end]": eventEnd,
              "data[description]": dealData.dealname || "Heating Survey",
              "data[resourceId]": resourceId,
            };

            if (jobId) {
              diaryPayload["data[jobId]"] = jobId;
            }

            const diaryRes = await commusoftClient.postJson(
              `diaryevents`,
              diaryPayload,
              true,
            );

            console.log(
              "[DEBUG] Diary event response:",
              JSON.stringify(diaryRes, null, 2),
            );
            console.log("✅ Commusoft diary event created");
          }
        }
      }

      res.json({ success: true });
    } catch (error: any) {
      console.error(
        "HubSpot webhook error:",
        error?.response?.data || error.message,
      );
      res.status(500).json({ error: error?.response?.data || error.message });
    }
  });

  app.get("/api/system-status", async (req, res) => {
    res.json({
      status: "running",
      integrations: {
        hubspot: !!process.env.HUBSPOT_ACCESS_TOKEN,
        commusoft: !!process.env.COMMUSOFT_BASE_URL,
        bigquery: !!process.env.BIGQUERY_SERVICE_ACCOUNT_JSON,
      },
    });
  });
  // ======================================================================
  // HubSpot Meeting Booked → Create Commusoft Diary Event
  // ======================================================================

  app.post("/api/hubspot/meeting-booked", async (req, res) => {
    console.log("==================================================");
    console.log("📅 HubSpot Meeting Webhook Triggered");

    try {
      const HUBSPOT_TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;

      if (!HUBSPOT_TOKEN) {
        throw new Error("Missing HUBSPOT_ACCESS_TOKEN");
      }

      const { getCommusoftClient } = await import("./pipelines");
      const commusoftClient = getCommusoftClient(await loadSettings());

      const { enqueueEmail } = await import("./lib/mailQueue");
      const { logLeadEvent } = await import("./lib/leadLogger");
      const { sendSlackNotification } = await import("./lib/slackNotifier");

      const event = Array.isArray(req.body) ? req.body[0] : req.body;
      console.log("Webhook payload:", JSON.stringify(event, null, 2));

      const contactId = String(event.contactId);
      const startTime = event.startTime;
      const endTime = event.endTime;
      const leadSource: string = event.lead_source || event.leadSource || "";
      const customerType: string = event.customer_type || event.customerType || "";
      const postcode: string = event.postcode || "";

      if (!contactId || !startTime || !endTime) {
        return res
          .status(400)
          .json({ error: "Missing contactId, startTime or endTime" });
      }

      const startDate = new Date(Number(startTime)).toISOString();
      const endDate = new Date(Number(endTime)).toISOString();
      console.log("Start:", startDate, "End:", endDate);

      // ==========================================================
      // Contact data — from webhook payload first, fallback to HubSpot API
      // ==========================================================
      let firstname = event.firstname || null;
      let lastname = event.lastname || null;
      let email = event.email || null;
      let phone = event.phone || null;
      let commusoftCustomerId: any = event.commusoft_id || null;

      // If critical fields missing, fetch from HubSpot
      if (!firstname && !email) {
        console.log(
          "🔎 Contact fields missing from payload, fetching from HubSpot...",
        );
        try {
          const contactRes = await axios.get(
            `https://api.hubapi.com/crm/v3/objects/contacts/${contactId}?properties=firstname,lastname,email,phone,commusoft_id`,
            {
              headers: { Authorization: `Bearer ${HUBSPOT_TOKEN}` },
              timeout: 15000,
            },
          );
          const p = contactRes.data.properties;
          firstname = p.firstname || null;
          lastname = p.lastname || null;
          email = p.email || null;
          phone = p.phone || null;
          commusoftCustomerId = p.commusoft_id || null;
          console.log("👤 Fetched from HubSpot:", {
            firstname,
            lastname,
            email,
            phone,
            commusoft_id: commusoftCustomerId,
          });
        } catch (fetchErr: any) {
          console.warn(
            "⚠️ Could not fetch contact from HubSpot:",
            fetchErr?.response?.data || fetchErr.message,
          );
        }
      } else {
        console.log("👤 Contact from payload:", {
          firstname,
          lastname,
          email,
          phone,
          commusoft_id: commusoftCustomerId,
        });
      }

      // Final fallbacks so Commusoft never gets blank required fields
      firstname = firstname || "Unknown";
      lastname = lastname || firstname || "Unknown";
      email = email || "";
      phone = phone || "";

      // ==========================================================
      // Create Commusoft Customer if not already linked
      // ==========================================================
      if (!commusoftCustomerId) {
        console.log("➕ Creating Commusoft customer...");

        const genUuid = () =>
          "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0;
            return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
          });

        const customerUuid = genUuid();
        const contactUuid = genUuid();

        const createPayload: Record<string, any> = {
          "customertype[uuid]": customerUuid,
          "customertype[contacts][uuid]": contactUuid,
          "customertype[contacts][name]": firstname,
          "customertype[contacts][surname]": lastname,
          "customertype[addressline1]": "Unknown",
          "customertype[postcode]": "Unknown",
        };

        if (email) {
          createPayload["customertype[contacts][contactsemail][emailaddress]"] =
            email;
        }

        console.log("Customer create payload:", createPayload);

        const customerRes = await commusoftClient.postJson(
          `customers/1`,
          createPayload,
          true,
        );

        console.log(
          "[DEBUG] Commusoft customer response:",
          JSON.stringify(customerRes, null, 2),
        );

        const d = customerRes.data;
        commusoftCustomerId =
          d?.id ||
          d?.ID ||
          d?.Id ||
          d?.data?.id ||
          d?.data?.ID ||
          d?.customer?.id ||
          d?.customerId ||
          d?.customer_id ||
          (typeof d === "number" ? d : null) ||
          (typeof d === "string" && /^\d+$/.test(d) ? Number(d) : null);

        // Location header fallback
        if (!commusoftCustomerId) {
          const loc =
            customerRes.headers?.location ||
            customerRes.data?.location ||
            customerRes.data?.Location;
          if (loc) {
            const match = String(loc).match(/\/(\d+)$/);
            if (match) commusoftCustomerId = Number(match[1]);
          }
        }

        console.log("✅ Commusoft Customer ID:", commusoftCustomerId);

        // Save back to HubSpot only if we got an ID
        if (commusoftCustomerId) {
          try {
            await axios.patch(
              `https://api.hubapi.com/crm/v3/objects/contacts/${contactId}`,
              {
                properties: {
                  commusoft_id: String(commusoftCustomerId),
                },
              },
              {
                headers: {
                  Authorization: `Bearer ${HUBSPOT_TOKEN}`,
                  "Content-Type": "application/json",
                },
                timeout: 10000,
              },
            );
            console.log("✅ Commusoft ID saved to HubSpot");
          } catch (patchErr: any) {
            console.warn(
              "⚠️ Failed to save commusoft_id to HubSpot:",
              patchErr?.response?.data || patchErr.message,
            );
          }
        }
      } else {
        console.log("ℹ️ Customer already in Commusoft:", commusoftCustomerId);
      }

      if (!commusoftCustomerId) {
        throw new Error(
          "Failed to resolve Commusoft customer ID — check [DEBUG] log above",
        );
      }

      // ==========================================================
      // Duplicate Protection
      // ==========================================================
      try {
        const existingEvents = await commusoftClient.listAll("diaryevents", {
          customerid: commusoftCustomerId,
        });
        const duplicate = existingEvents?.find(
          (e: any) =>
            e.start === startDate ||
            e.startdatetime === startDate ||
            e.event_start === startDate,
        );
        if (duplicate) {
          console.log("⚠️ Duplicate diary event detected, skipping");
          return res.json({ success: true, duplicate: true });
        }
      } catch (err) {
        console.log("Duplicate check skipped (non-fatal)");
      }

      // ==========================================================
      // Create Commusoft Diary Event
      // ==========================================================
      console.log("📅 Creating Commusoft diary event...");

      const diaryRes = await commusoftClient.postJson(
        `diaryevents`,
        {
          "data[customerId]": commusoftCustomerId,
          "data[event_start]": startDate,
          "data[event_end]": endDate,
          "data[description]": "Heating Survey Appointment",
          "data[resourceId]": 1,
        },
        true,
      );

      console.log(
        "[DEBUG] Diary event response:",
        JSON.stringify(diaryRes, null, 2),
      );
      const diaryId =
        diaryRes.data?.id ||
        diaryRes.data?.ID ||
        diaryRes.data?.data?.id ||
        diaryRes.data?.diaryEventId ||
        (typeof diaryRes.data === "number" ? diaryRes.data : null) ||
        (typeof diaryRes.data === "string" && /^\d+$/.test(diaryRes.data)
          ? Number(diaryRes.data)
          : null);

      console.log(
        "✅ Commusoft Diary Event Created — ID:",
        diaryId,
        "| Raw:",
        JSON.stringify(diaryRes.data),
      );
      console.log("==================================================");

      // Enqueue office notification email (non-blocking)
      enqueueEmail({
        type: "booking",
        data: {
          name: `${firstname} ${lastname}`.trim(),
          phone,
          email,
          postcode,
          appointmentDate: startDate,
          leadSource,
          customerType,
          commusoftId: commusoftCustomerId,
        },
      });

      // Log the lead event to file (non-blocking)
      logLeadEvent({
        phone,
        name: `${firstname} ${lastname}`.trim(),
        email,
        postcode,
        lead_source: leadSource,
        customer_type: customerType,
        hubspot_contact_id: contactId,
        commusoft_id: commusoftCustomerId,
        appointment_date: startDate,
        status: "meeting_booked",
      }).catch(() => {});

      // Send Slack notification (non-blocking, never crashes the API)
      sendSlackNotification({
        name: `${firstname} ${lastname}`.trim(),
        phone,
        postcode,
        date: startTime,
        lead_source: leadSource,
      }).catch(() => {});

      res.json({ success: true, diaryEvent: diaryRes.data });
    } catch (error: any) {
      console.log("==================================================");
      console.error("❌ Meeting Webhook Failed");
      if (error.response) {
        console.error("Status:", error.response.status);
        console.error(
          "Response:",
          JSON.stringify(error.response.data, null, 2),
        );
      } else {
        console.error(error.message);
      }
      console.log("==================================================");
      res.status(500).json({ error: "Meeting webhook failed" });
    }
  });

  // Test Slack endpoint — sends a test Slack notification with mock lead data
  app.get("/api/test-slack", async (_req, res) => {
    try {
      const { sendSlackNotification } = await import("./lib/slackNotifier");
      await sendSlackNotification({
        name: "Test Customer",
        phone: "+447700900000",
        postcode: "WA1 1AA",
        date: Date.now(),
        lead_source: "Atlas AI",
      });
      res.json({ success: true, message: "Slack notification sent" });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Test mail endpoint — enqueues a test booking email and returns success
  app.get("/api/test-mail", async (_req, res) => {
    try {
      const { enqueueEmail } = await import("./lib/mailQueue");
      enqueueEmail({
        type: "booking",
        data: {
          name: "Test Customer",
          phone: "07700 900000",
          email: "test@example.com",
          postcode: "SW1A 1AA",
          appointmentDate: new Date().toISOString(),
          leadSource: "Atlas AI",
          customerType: "Domestic",
          commusoftId: "TEST-001",
        },
      });
      res.json({ success: true, message: "Test email queued successfully" });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Settings (non-sensitive)
  app.get("/api/settings", async (_req, res) => {
    const settings = await loadSettings();
    const hasCommusoftToken = Boolean(process.env.COMMUSOFT_TOKEN);
    const hasCommusoftApiToken = Boolean(process.env.COMMUSOFT_API_TOKEN);
    const hasCommusoftUserToken = Boolean(process.env.COMMUSOFT_USER_TOKEN);
    const hasCommusoftPassword = Boolean(process.env.COMMUSOFT_PASSWORD);
    const hasCommusoftAuth =
      hasCommusoftToken ||
      (hasCommusoftApiToken && hasCommusoftUserToken) ||
      (hasCommusoftApiToken && hasCommusoftPassword);

    const { hasGoogleDriveCredentials, getGoogleDriveServiceAccountEmail } =
      await import("./lib/googleDriveClient");
    const googleDriveCredentials = hasGoogleDriveCredentials();
    const googleDriveServiceAccountEmail = googleDriveCredentials
      ? getGoogleDriveServiceAccountEmail()
      : null;

    res.json({
      settings,
      secrets: {
        hasCommusoftToken,
        hasCommusoftApiToken,
        hasCommusoftUserToken,
        hasCommusoftPassword,
        hasCommusoftAuth,
        hasBigQueryServiceAccountJson: Boolean(
          process.env.BIGQUERY_SERVICE_ACCOUNT_KEY ||
            process.env.BIGQUERY_SERVICE_ACCOUNT_JSON ||
            process.env.GOOGLE_SERVICE_ACCOUNT_JSON,
        ),
        hasDatabaseUrl: Boolean(process.env.DATABASE_URL),
        hasGoogleDriveCredentials: googleDriveCredentials,
        googleDriveServiceAccountEmail,
      },
    });
  });

  app.post("/api/google-drive/test", async (req, res) => {
    try {
      const settings = await loadSettings();
      const folderId =
        req.body?.folderId || settings.googleDrive?.folderId || "";
      if (!folderId) {
        res
          .status(400)
          .json({ success: false, error: "No folder ID provided." });
        return;
      }
      const { testDriveConnection } = await import("./lib/googleDriveClient");
      const result = await testDriveConnection(folderId);
      res.json(result);
    } catch (err: any) {
      res.json({
        success: false,
        filesFound: [],
        error: err?.message || String(err),
      });
    }
  });

  app.put("/api/settings", async (req, res) => {
    const patch = req.body || {};
    const saved = await saveSettings(patch);
    res.json({ settings: saved });
  });

  app.get("/api/commusoft-api-gap-report", async (_req, res) => {
    try {
      const reportPath = path.join(process.cwd(), "API_GAP_REPORT.md");
      const report = await fsp.readFile(reportPath, "utf-8");
      res.json({ report });
    } catch (e: any) {
      res.json({
        report:
          "API Gap Report not found. Ensure API_GAP_REPORT.md exists at the project root or regenerate it.",
        error: e?.message || String(e),
      });
    }
  });

  // Test Commusoft connection
  app.post("/api/test-commusoft", async (_req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);
      const { generateEndpointCandidates } = await import(
        "./lib/commusoftEndpointDiscovery"
      );

      const configured = String(
        settings.commusoft.endpoints.users || "Users",
      ).trim();
      const candidates = generateEndpointCandidates(configured, [
        "Users",
        "users",
        "User",
        "user",
        "Engineers",
        "engineers",
        "Engineer",
        "engineer",
        "Staff",
        "staff",
        "Employees",
        "employees",
        "DiaryUsers",
        "diary-users",
        "diary_users",
        "Resources",
        "resources",
        "Resource",
        "resource",
      ]);

      const attempts: Array<{
        endpoint: string;
        ok: boolean;
        sampleCount?: number;
        headers?: string[];
        error?: string;
      }> = [];
      for (const endpoint of candidates.slice(0, 40)) {
        try {
          const rows = await client.list(endpoint, { limit: 1 });
          attempts.push({
            endpoint,
            ok: true,
            sampleCount: rows.length,
            headers: rows[0] ? Object.keys(rows[0]) : [],
          });
          res.json({
            success: true,
            endpointUsed: endpoint,
            sampleCount: rows.length,
            baseUrlConfigured: settings.commusoft.baseUrl,
            baseUrlUsed: client.getResolvedBaseUrl(),
            headers: rows[0] ? Object.keys(rows[0]) : [],
            note:
              endpoint !== configured
                ? `Configured Users endpoint '${configured}' failed, but '${endpoint}' succeeded.`
                : undefined,
            attempts,
          });
          return;
        } catch (e: any) {
          attempts.push({
            endpoint,
            ok: false,
            error: e?.message?.slice(0, 200) || String(e).slice(0, 200),
          });
        }
      }

      res.status(400).json({
        success: false,
        error:
          "Could not fetch any records from Commusoft. Check Base URL, auth mode and endpoints.",
        triedEndpoints: candidates.slice(0, 40),
        attempts,
      });
    } catch (e: any) {
      console.error("Commusoft test failed:", e);
      res.status(400).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.post("/api/opportunities/create", async (req, res) => {
    try {
      const {
        firstName,
        lastName,
        phone,
        email,
        postcode,
        addressLine1,
        addressLine2,
        town,
        source,
        notes,
        propertyType,
        benefitsStatus,
        currentHeating,
      } = req.body;

      const opportunityTemplateId = req.body.opportunityTemplateId;
      const pipelineId = req.body.pipelineId;
      const salesPersonId = req.body.salesPersonId;
      const customerTypeId = req.body.customerTypeId || 1;

      if (!firstName || !phone || !postcode) {
        return res.status(400).json({
          success: false,
          error: "firstName, phone and postcode are required",
        });
      }

      if (!opportunityTemplateId || !pipelineId || !salesPersonId) {
        return res.status(400).json({
          success: false,
          error:
            "opportunityTemplateId, pipelineId and salesPersonId are required",
        });
      }

      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      let normalizedPhone = phone.replace(/\D/g, "");
      if (normalizedPhone.startsWith("0"))
        normalizedPhone = "44" + normalizedPhone.slice(1);
      if (!normalizedPhone.startsWith("44"))
        normalizedPhone = "44" + normalizedPhone;

      const countryCode = normalizedPhone.slice(0, 2);
      const phoneNumber = normalizedPhone.slice(2);

      const genUuid = () =>
        "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
        });

      let customerId: number | null = null;
      let isExisting = false;
      let matchedOn: string | null = null;

      try {
        const { BigQuery } = await import("@google-cloud/bigquery");

        const saJson = process.env.BIGQUERY_SERVICE_ACCOUNT_JSON;

        if (saJson) {
          const creds = JSON.parse(saJson);

          const bq = new BigQuery({
            projectId: creds.project_id,
            credentials: creds,
          });

          const dataset =
            settings.bigquery?.pipelines?.customerData?.datasetId ||
            "ai_intergration_data";

          const table =
            settings.bigquery?.pipelines?.customerData?.tableId ||
            "customer_data";

          const fqTable = `\`${creds.project_id}.${dataset}.${table}\``;

          // --------------------------------------------------
          // NORMALISE INPUT DATA
          // --------------------------------------------------

          const cleanPhone = normalizedPhone.replace(/\D/g, "");

          const cleanPostcode = (postcode || "")
            .toUpperCase()
            .replace(/\s+/g, "");

          const cleanEmail = (email || "").toLowerCase();

          // --------------------------------------------------
          // 1️⃣ PHONE MATCH (STRONGEST)
          // --------------------------------------------------

          const [phoneRows] = await bq.query({
            query: `
            SELECT id, name, surname, phone, email, postcode
            FROM ${fqTable}
            WHERE REGEXP_REPLACE(phone, r'[^0-9]', '') = @phone
            LIMIT 1
            `,
            params: { phone: cleanPhone },
          });

          if (phoneRows.length > 0) {
            customerId = Number(phoneRows[0].id);
            isExisting = true;
            matchedOn = "phone";

            console.log(
              `[opportunities] Dedup match on PHONE → customerId=${customerId}`,
            );
          }

          // --------------------------------------------------
          // 2️⃣ EMAIL MATCH
          // --------------------------------------------------

          if (!customerId && cleanEmail) {
            const [emailRows] = await bq.query({
              query: `
              SELECT id, name, surname, phone, email, postcode
              FROM ${fqTable}
              WHERE LOWER(email) = @email
              LIMIT 1
              `,
              params: { email: cleanEmail },
            });

            if (emailRows.length > 0) {
              customerId = Number(emailRows[0].id);
              isExisting = true;
              matchedOn = "email";

              console.log(
                `[opportunities] Dedup match on EMAIL → customerId=${customerId}`,
              );
            }
          }

          // --------------------------------------------------
          // 3️⃣ POSTCODE + SURNAME MATCH
          // --------------------------------------------------

          if (!customerId && lastName && cleanPostcode) {
            const [pcRows] = await bq.query({
              query: `
              SELECT id, name, surname, phone, email, postcode
              FROM ${fqTable}
              WHERE
                UPPER(REGEXP_REPLACE(postcode, r'\\s+', '')) = @postcode
                AND LOWER(surname) = LOWER(@surname)
              LIMIT 1
              `,
              params: {
                postcode: cleanPostcode,
                surname: lastName,
              },
            });

            if (pcRows.length > 0) {
              customerId = Number(pcRows[0].id);
              isExisting = true;
              matchedOn = "postcode_surname";

              console.log(
                `[opportunities] Dedup match on POSTCODE+SURNAME → customerId=${customerId}`,
              );
            }
          }
        }
      } catch (bqErr: any) {
        console.warn(
          `[opportunities] BigQuery dedup failed (continuing with create): ${bqErr.message}`,
        );
      }

      if (!customerId) {
        const customerUuid = genUuid();
        const contactUuid = genUuid();
        const phoneUuid = genUuid();
        const emailUuid = genUuid();

        const createPayload: Record<string, any> = {
          "customertype[uuid]": customerUuid,
          "customertype[contacts][uuid]": contactUuid,
          "customertype[contacts][name]": firstName,
          "customertype[contacts][surname]": lastName || "",
          "customertype[contacts][contactstelephone][0][countrycode]":
            countryCode,
          "customertype[contacts][contactstelephone][0][telephonenumber]":
            phoneNumber,
          "customertype[contacts][contactstelephone][1][countrycode]":
            countryCode,
          "customertype[contacts][contactstelephone][1][telephonenumber]": "",
          "customertype[addressline1]": addressLine1 || "Unknown",
          "customertype[addressline2]": addressLine2 || "",
          "customertype[town]": town || "",
          "customertype[postcode]": postcode,
        };
        if (email) {
          createPayload["customertype[contacts][contactsemail][emailaddress]"] =
            email;
        }

        console.log(
          `[opportunities] Creating customer via POST customers/${customerTypeId} (uuid=${customerUuid})`,
        );
        const customerResult = await client.postJson(
          `customers/${customerTypeId}`,
          createPayload,
          true,
        );

        if (!customerResult.success) {
          return res.status(500).json({
            success: false,
            error: `Customer creation failed: ${customerResult.error || "Unknown error"}`,
            commusoftResponse: customerResult,
          });
        }

        const d = customerResult.data;
        customerId =
          d?.id ||
          d?.ID ||
          d?.Id ||
          d?.data?.id ||
          d?.data?.ID ||
          d?.customer?.id ||
          d?.customer?.ID ||
          d?.customerId ||
          d?.customer_id ||
          (typeof d === "number" ? d : null) ||
          (typeof d === "string" && /^\d+$/.test(d) ? Number(d) : null);

        if (!customerId) {
          const locationHeader =
            customerResult.data?.location || customerResult.data?.Location;
          if (locationHeader) {
            const idMatch = String(locationHeader).match(/\/(\d+)$/);
            if (idMatch) customerId = Number(idMatch[1]);
          }
        }

        if (!customerId) {
          return res.status(500).json({
            success: false,
            error:
              "Customer created but could not extract customer ID from response",
            commusoftResponse: customerResult,
          });
        }

        matchedOn = "none";
        console.log(
          `[opportunities] New customer created: customerId=${customerId}`,
        );
      }

      const oppUuid = genUuid();
      const oppNotes = [
        notes || "",
        source ? `Source: ${source}` : "",
        propertyType ? `Property: ${propertyType}` : "",
        currentHeating ? `Current heating: ${currentHeating}` : "",
        benefitsStatus ? `Benefits: ${benefitsStatus}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const opportunityPayload: Record<string, any> = {
        opportunityTemplate: String(opportunityTemplateId),
        salesPerson: String(salesPersonId),
        pipeline: String(pipelineId),
        uuid: oppUuid,
      };
      if (oppNotes) {
        opportunityPayload["opportunityNotes"] = oppNotes;
      }

      console.log(
        `[opportunities] Creating opportunity for customer ${customerId} (uuid=${oppUuid})`,
      );
      const opportunity = await client.postJson(
        `opportunities/${customerId}`,
        opportunityPayload,
        true,
      );

      const od = opportunity.data;
      const opportunityId =
        od?.id ||
        od?.ID ||
        od?.Id ||
        od?.data?.id ||
        od?.data?.ID ||
        od?.opportunity?.id ||
        od?.opportunityId ||
        (typeof od === "number" ? od : null) ||
        (typeof od === "string" && /^\d+$/.test(od) ? Number(od) : null);

      if (!opportunity.success) {
        return res.status(500).json({
          success: false,
          error: `Customer ${isExisting ? "found" : "created"} (id=${customerId}) but opportunity creation failed: ${opportunity.error || "Unknown error"}`,
          customerId,
          isExisting,
          matchedOn,
          commusoftResponse: opportunity,
        });
      }

      console.log(
        `[opportunities] Success: customerId=${customerId}, opportunityId=${opportunityId}, isExisting=${isExisting}, matchedOn=${matchedOn}`,
      );

      res.json({
        success: true,
        customerId,
        opportunityId: opportunityId || null,
        isExisting,
        matchedOn,
      });
    } catch (error: any) {
      console.error("[opportunities] Error:", error);
      res.status(500).json({
        success: false,
        error: error?.message || "Failed to create opportunity",
      });
    }
  });

  // Probe any Commusoft endpoint
  app.post("/api/probe-commusoft", async (req, res) => {
    try {
      const { endpoint, limit = 5 } = req.body || {};
      if (!endpoint) {
        res.status(400).json({ error: "endpoint is required" });
        return;
      }
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const rows = await client.list(endpoint, { limit: Number(limit) });
      res.json({
        success: true,
        endpoint,
        count: rows.length,
        headers: rows[0] ? Object.keys(rows[0]) : [],
        sample: rows.slice(0, 3),
      });
    } catch (e: any) {
      res.status(400).json({
        success: false,
        endpoint: req.body?.endpoint,
        error: e?.message || String(e),
      });
    }
  });

  // Pipelines list
  app.get("/api/pipelines", async (_req, res) => {
    const store = await getControlStore();
    await ensureSchedulesSeeded(store);
    const schedules = await store.getSchedules();
    res.json({
      pipelines: PIPELINES.map((p) => ({
        ...p,
        schedule: schedules[p.id] || null,
      })),
    });
  });

  // Update schedule
  app.put("/api/pipelines/:id/schedule", async (req, res) => {
    const id = pipelineIdFromParam(req.params.id);
    const { enabled, cron, timezone } = req.body || {};
    if (!cron || !timezone) {
      res.status(400).json({ error: "cron and timezone are required" });
      return;
    }

    // Enforce 5-minute or 30-minute boundaries for publishQueue schedule
    if (id === "publishQueue") {
      const parts = String(cron).trim().split(/\s+/);
      if (parts.length !== 5) {
        res.status(400).json({
          error:
            "Invalid cron expression. Expected 5-part cron: m h dom mon dow",
        });
        return;
      }
      const minute = parts[0];
      const ok =
        minute === "*/5" ||
        minute === "0" ||
        minute === "30" ||
        minute === "*/30" ||
        minute === "0,30" ||
        minute === "30,0";
      if (!ok) {
        res.status(400).json({
          error:
            "publishQueue schedule must run on 5-minute or 30-minute boundaries. Use minute field */5, 0, 30, 0,30 or */30.",
        });
        return;
      }
    }

    const store = await getControlStore();
    await ensureSchedulesSeeded(store);

    const next = computeNextRun(String(cron), String(timezone));
    const existing = (await store.getSchedules())[id];

    const updated: PipelineSchedule = {
      pipelineId: id,
      enabled: Boolean(enabled),
      cron: String(cron),
      timezone: String(timezone),
      updatedAt: new Date().toISOString(),
      nextRunAt: next ? next.toISOString() : undefined,
      lastRunAt: existing?.lastRunAt,
    };

    await store.upsertSchedule(updated);
    res.json({ schedule: updated });
  });

  // Preview
  app.post("/api/pipelines/:id/preview", async (req, res) => {
    const id = pipelineIdFromParam(req.params.id);
    const settings = await loadSettings();
    const { fromDate, toDate, previewLimit } = req.body || {};

    try {
      const result = await previewPipeline(id, settings, {
        fromDate,
        toDate,
        previewLimit,
      });
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Run now
  app.post("/api/pipelines/:id/run", async (req, res) => {
    const id = pipelineIdFromParam(req.params.id);
    if (pipelineLocks.get(id)) {
      res.status(409).json({ error: `Pipeline '${id}' is already running` });
      return;
    }

    const settings = await loadSettings();
    const store = await getControlStore();
    await ensureSchedulesSeeded(store);

    const runId = store.newRunId();
    const startedAt = new Date().toISOString();

    const log: PipelineRunLog = {
      runId,
      pipelineId: id,
      startedAt,
      status: "running",
      message: "Started",
    };

    await store.logRun(log);

    pipelineLocks.set(id, true);
    try {
      const summary = await runPipeline(id, settings);
      const finishedAt = new Date().toISOString();

      await store.updateRun(runId, {
        finishedAt,
        status: "success",
        rowsExtracted: summary.rowsExtracted,
        rowsLoaded: summary.rowsLoaded,
        message: summary.message,
      });

      // Update schedule's lastRunAt and nextRunAt
      const schedules = await store.getSchedules();
      const sched = schedules[id];
      if (sched) {
        const next = computeNextRun(sched.cron, sched.timezone, new Date());
        await store.upsertSchedule({
          ...sched,
          lastRunAt: finishedAt,
          nextRunAt: next ? next.toISOString() : undefined,
          updatedAt: new Date().toISOString(),
        });
      }

      res.json({ runId, ...summary });
    } catch (e: any) {
      const finishedAt = new Date().toISOString();
      await store.updateRun(runId, {
        finishedAt,
        status: "failed",
        error: e?.message || String(e),
      });
      res.status(500).json({ error: e?.message || String(e), runId });
    } finally {
      pipelineLocks.set(id, false);
    }
  });

  // Runs list
  app.get("/api/runs", async (req, res) => {
    try {
      const limit = Math.min(Number(req.query.limit || 50), 200);
      const store = await getControlStore();
      await ensureSchedulesSeeded(store);
      const runs = await store.listRuns(limit);
      res.json({ runs });
    } catch (e: any) {
      console.error("[Runs] Failed to load runs:", e);
      res.json({ runs: [], error: e?.message || String(e) });
    }
  });

  // Pipeline Documentation - API specification for Commusoft integration
  app.get("/api/pipelines/:id/documentation", async (req, res) => {
    const id = req.params.id;
    const format = String(req.query.format || "json").toLowerCase();
    const settings = await loadSettings();
    assertBigQueryOverridesAllowed(
      {
        projectId: settings.bigquery?.projectId,
        datasetId: settings.bigquery?.datasetId,
      },
      "Routes.pipelineDocumentation",
    );

    const projectId = BIGQUERY_PROJECT_ID;
    const datasetId = BIGQUERY_DATASET_ID;

    try {
      let doc;

      if (id === "engineer-schedule" || id === "engineers") {
        doc = generateEngineerScheduleDocumentation(projectId, datasetId);
      } else if (id === "users-shifts") {
        doc = generateUsersShiftsDocumentation(projectId, datasetId);
      } else {
        res.status(404).json({
          error: `Unknown pipeline: ${id}. Available: engineer-schedule, users-shifts`,
        });
        return;
      }

      if (format === "pdf") {
        const pdfBuffer = await generateDocumentationPDF(doc);
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="keystone-${id}-specification.pdf"`,
        );
        res.send(pdfBuffer);
      } else if (format === "html") {
        res.setHeader("Content-Type", "text/html");
        res.send(formatDocumentationAsHTML(doc));
      } else if (format === "markdown" || format === "md") {
        res.setHeader("Content-Type", "text/markdown");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="keystone-${id}-specification.md"`,
        );
        res.send(formatDocumentationAsMarkdown(doc));
      } else {
        res.json(doc);
      }
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // List all available pipeline documentation
  app.get("/api/documentation", async (req, res) => {
    const settings = await loadSettings();
    assertBigQueryOverridesAllowed(
      {
        projectId: settings.bigquery?.projectId,
        datasetId: settings.bigquery?.datasetId,
      },
      "Routes.documentationIndex",
    );
    const projectId = BIGQUERY_PROJECT_ID;
    const datasetId = BIGQUERY_DATASET_ID;

    res.json({
      provider: "Keystone",
      version: "1.0.0",
      pipelines: [
        {
          id: "engineer-schedule",
          name: "Engineer Schedule",
          description:
            "Diary events with job assignments, engineer allocations, customer information, and skill mappings",
          documentationUrl: `/api/pipelines/engineer-schedule/documentation`,
          markdownUrl: `/api/pipelines/engineer-schedule/documentation?format=markdown`,
        },
        {
          id: "users-shifts",
          name: "Users & Shifts",
          description:
            "Active employees with shift patterns, skills, and contact details",
          documentationUrl: `/api/pipelines/users-shifts/documentation`,
          markdownUrl: `/api/pipelines/users-shifts/documentation?format=markdown`,
        },
      ],
      bigQueryDestination: {
        project: projectId,
        dataset: datasetId,
        location: "EU",
      },
    });
  });

  // Scheduler tick (for Cloud Scheduler) + optional internal timer
  app.post("/api/scheduler/tick", async (_req, res) => {
    const settings = await loadSettings();
    const store = await getControlStore();
    await ensureSchedulesSeeded(store);

    const schedules = await store.getSchedules();
    const triggered: any[] = [];

    for (const p of PIPELINES) {
      const sched = schedules[p.id];
      if (!sched || !sched.enabled) continue;

      if (!sched.nextRunAt) {
        const next = computeNextRun(sched.cron, sched.timezone);
        if (next) {
          sched.nextRunAt = next.toISOString();
          await store.upsertSchedule({
            ...sched,
            nextRunAt: sched.nextRunAt,
            updatedAt: new Date().toISOString(),
          });
        }
      }

      if (!isDue(sched.nextRunAt)) continue;
      if (pipelineLocks.get(p.id)) continue;

      const runId = store.newRunId();
      const startedAt = new Date().toISOString();
      await store.logRun({
        runId,
        pipelineId: p.id,
        startedAt,
        status: "running",
        message: "Scheduled run",
      });

      pipelineLocks.set(p.id, true);
      try {
        const summary = await runPipeline(p.id, settings);
        const finishedAt = new Date().toISOString();

        await store.updateRun(runId, {
          finishedAt,
          status: "success",
          rowsExtracted: summary.rowsExtracted,
          rowsLoaded: summary.rowsLoaded,
          message: summary.message,
        });

        const next = computeNextRun(sched.cron, sched.timezone, new Date());
        await store.upsertSchedule({
          ...sched,
          lastRunAt: finishedAt,
          nextRunAt: next ? next.toISOString() : undefined,
          updatedAt: new Date().toISOString(),
        });

        triggered.push({ pipelineId: p.id, runId, status: "success" });
      } catch (e: any) {
        const finishedAt = new Date().toISOString();
        await store.updateRun(runId, {
          finishedAt,
          status: "failed",
          error: e?.message || String(e),
        });
        triggered.push({
          pipelineId: p.id,
          runId,
          status: "failed",
          error: e?.message || String(e),
        });
      } finally {
        pipelineLocks.set(p.id, false);
      }
    }

    res.json({ triggered });
  });

  const {
    generateEngineerScheduleReport,
    generateUsersShiftsReport,
    exportReportToBigQuery,
  } = await import("./lib/reports");
  const { syncCommusoftUsersFromAPI } = await import(
    "./lib/syncCommusoftUsers"
  );
  const { getCommusoftClient } = await import("./pipelines");

  app.post("/api/sync/users", async (_req, res) => {
    try {
      const settings = await loadSettings();
      const client = await getCommusoftClient(settings);
      const result = await syncCommusoftUsersFromAPI(settings, client);
      res.json({ success: true, ...result });
    } catch (e: any) {
      console.error("[SyncUsers] Error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Data Alerts
  app.get("/api/alerts", async (req, res) => {
    try {
      const { dataAlerts } = await import("@shared/schema");
      const { db } = await import("./storage");
      const { desc, eq } = await import("drizzle-orm");

      const status = (req.query.status as string) || "pending";
      const limit = Math.min(100, Number(req.query.limit) || 50);

      let alerts;
      if (status === "all") {
        alerts = await db
          .select()
          .from(dataAlerts)
          .orderBy(desc(dataAlerts.createdAt))
          .limit(limit);
      } else {
        alerts = await db
          .select()
          .from(dataAlerts)
          .where(eq(dataAlerts.status, status))
          .orderBy(desc(dataAlerts.createdAt))
          .limit(limit);
      }

      res.json({ alerts });
    } catch (e: any) {
      console.error("[Alerts] Error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.put("/api/alerts/:id/resolve", async (req, res) => {
    try {
      const { dataAlerts } = await import("@shared/schema");
      const { db } = await import("./storage");
      const { eq } = await import("drizzle-orm");

      const alertId = req.params.id;
      await db
        .update(dataAlerts)
        .set({ status: "resolved", resolvedAt: new Date() })
        .where(eq(dataAlerts.id, alertId));

      res.json({ success: true });
    } catch (e: any) {
      console.error("[Alerts] Error resolving:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.get("/api/discover-postcodes", async (_req, res) => {
    try {
      const settings = await loadSettings();
      const client = await getCommusoftClient(settings);
      const { deepDiscoverPostcodes } = await import(
        "./lib/deepEndpointDiscovery"
      );
      const results = await deepDiscoverPostcodes(settings, client);
      const withPostcodes = results.filter((r) => r.postcodeFields.length > 0);
      res.json({
        success: true,
        totalChecked: results.length,
        endpointsWithPostcodes: withPostcodes,
        allResults: results,
      });
    } catch (e: any) {
      console.error("[PostcodeDiscovery] Error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.post("/api/fill-missing-postcodes", async (req, res) => {
    try {
      const { lookupPostcode } = await import("./lib/postcodeService");
      const { db } = await import("./storage");
      const { commusoftUsers } = await import("@shared/schema");
      const { eq, isNull, and } = await import("drizzle-orm");

      const missingPostcodes = await db
        .select()
        .from(commusoftUsers)
        .where(
          and(
            eq(commusoftUsers.appearOnDiary, true),
            isNull(commusoftUsers.postcode),
          ),
        );

      const results: Array<{
        id: number;
        name: string;
        address: string;
        postcode: string | null;
      }> = [];

      for (const user of missingPostcodes) {
        if (!user.addressLine1 || !user.town) continue;

        console.log(
          `[FillPostcodes] Looking up postcode for ${user.name} ${user.surname}: ${user.addressLine1}, ${user.town}`,
        );
        const postcode = await lookupPostcode(
          user.addressLine1,
          user.town,
          user.county,
        );

        if (postcode) {
          await db
            .update(commusoftUsers)
            .set({ postcode, updatedAt: new Date() })
            .where(eq(commusoftUsers.id, user.id));

          console.log(
            `[FillPostcodes] Updated ${user.name} ${user.surname} with postcode ${postcode}`,
          );
        }

        results.push({
          id: user.id,
          name: `${user.name} ${user.surname}`,
          address: `${user.addressLine1}, ${user.town}`,
          postcode,
        });
      }

      res.json({
        success: true,
        processed: results.length,
        results,
      });
    } catch (e: any) {
      console.error("[FillPostcodes] Error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.get("/api/reports/engineer-schedule", async (req, res) => {
    try {
      const data = await generateEngineerScheduleReport();
      res.json({
        success: true,
        rowCount: data.length,
        data: data.slice(0, 100),
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.get("/api/reports/users-shifts", async (req, res) => {
    try {
      const data = await generateUsersShiftsReport();
      res.json({ success: true, rowCount: data.length, data });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.post("/api/reports/:reportName/export-to-bigquery", async (req, res) => {
    try {
      const { reportName } = req.params;
      const settings = await loadSettings();
      const result = await exportReportToBigQuery(reportName, settings);
      res.json({ success: true, ...result });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Optional internal tick for dev
  // Two-Way Sync Routes
  app.get("/api/two-way-sync/status", async (_req, res) => {
    try {
      const settings = await loadSettings();
      const status = getTwoWaySyncStatus(settings);
      res.json({
        ...status,
        settings: settings.twoWaySync || {
          enabled: false,
          safetyLock: true,
          diaryEvents: {
            enabled: false,
            syncBackTimes: false,
            syncBackEngineer: false,
          },
        },
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.post("/api/two-way-sync/preview", async (_req, res) => {
    try {
      const settings = await loadSettings();
      const bq = getBigQuery(settings);
      if (!bq) {
        res.status(400).json({ error: "BigQuery is not configured" });
        return;
      }
      const client = await getCommusoftClient(settings);
      const result = await runTwoWaySync(settings, bq, client, {
        dryRun: true,
      });
      res.json(result);
    } catch (e: any) {
      console.error("[TwoWaySync] Preview error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.post("/api/two-way-sync/run", async (req, res) => {
    try {
      const settings = await loadSettings();

      // Double-check safety lock
      const status = getTwoWaySyncStatus(settings);
      if (!status.canSync) {
        res.status(403).json({
          error: status.reason,
          safetyLockActive: status.safetyLock,
        });
        return;
      }

      const bq = getBigQuery(settings);
      if (!bq) {
        res.status(400).json({ error: "BigQuery is not configured" });
        return;
      }
      const client = await getCommusoftClient(settings);
      const result = await runTwoWaySync(settings, bq, client, {
        dryRun: false,
      });
      res.json(result);
    } catch (e: any) {
      console.error("[TwoWaySync] Run error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.put("/api/two-way-sync/settings", async (req, res) => {
    try {
      const { enabled, safetyLock, diaryEvents } = req.body || {};
      const settings = await loadSettings();

      const newTwoWaySettings = {
        enabled:
          enabled !== undefined
            ? Boolean(enabled)
            : settings.twoWaySync?.enabled || false,
        safetyLock:
          safetyLock !== undefined
            ? Boolean(safetyLock)
            : (settings.twoWaySync?.safetyLock ?? true),
        diaryEvents: {
          enabled:
            diaryEvents?.enabled !== undefined
              ? Boolean(diaryEvents.enabled)
              : settings.twoWaySync?.diaryEvents?.enabled || false,
          syncBackTimes:
            diaryEvents?.syncBackTimes !== undefined
              ? Boolean(diaryEvents.syncBackTimes)
              : settings.twoWaySync?.diaryEvents?.syncBackTimes || false,
          syncBackEngineer:
            diaryEvents?.syncBackEngineer !== undefined
              ? Boolean(diaryEvents.syncBackEngineer)
              : settings.twoWaySync?.diaryEvents?.syncBackEngineer || false,
        },
      };

      const saved = await saveSettings({ twoWaySync: newTwoWaySettings });
      res.json({
        success: true,
        twoWaySync: saved.twoWaySync,
        status: getTwoWaySyncStatus(saved),
      });
    } catch (e: any) {
      console.error("[TwoWaySync] Settings update error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // ==========================================================================
  // 2 WAY TEST ENDPOINTS - Manual testing of diary event push-back
  // ==========================================================================

  app.get("/api/engineers", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const users = await client.listAll("users");

      const getAny = (obj: any, keys: string[]) => {
        for (const k of keys) {
          if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== "")
            return obj[k];
        }
        return null;
      };
      const asBool = (v: any): boolean => {
        if (typeof v === "boolean") return v;
        if (typeof v === "number") return v === 1;
        if (typeof v === "string")
          return (
            v === "1" || v.toLowerCase() === "true" || v.toLowerCase() === "yes"
          );
        return false;
      };

      const engineers = users
        .filter((u: any) => {
          const appear = asBool(
            getAny(u, [
              "AppearOnDiary",
              "Appear_On_Diary",
              "appearOnDiary",
              "appearondiary",
            ]),
          );
          const suspended = asBool(getAny(u, ["Suspended", "suspended"]));
          const deleted = asBool(getAny(u, ["Deleted", "deleted"]));
          return appear && !suspended && !deleted;
        })
        .map((u: any) => ({
          id: Number(getAny(u, ["ID", "Id", "id", "UserID", "UserId"]) || 0),
          name:
            `${getAny(u, ["Name", "FirstName", "First_Name", "name", "firstname"]) || ""} ${getAny(u, ["Surname", "LastName", "Last_Name", "surname", "lastname"]) || ""}`.trim() ||
            `Engineer ${u.id}`,
        }))
        .filter((e: any) => e.id && e.name);

      res.json(engineers);
    } catch (e: any) {
      console.warn(
        "[2WayTest] Engineers fetch error, attempting CSV fallback:",
        e?.message || e,
      );
      const fallback = loadEngineersFromCsvFallback();
      if (fallback.length > 0) {
        return res.json(fallback);
      }
      return res.json([]);
    }
  });

  app.get("/api/diary-event-by-job/:jobId", async (req, res) => {
    try {
      const jobId = Number(req.params.jobId);
      if (!jobId || isNaN(jobId)) {
        res.status(400).json({ error: "Valid job ID required" });
        return;
      }

      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const today = new Date();
      const fromDate = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split("T")[0];
      const toDate = new Date(today.getTime() + 90 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split("T")[0];

      const events = await client.listAll("diaryevents", {
        fromdate: fromDate,
        todate: toDate,
        basicinfo: 0,
        tabletype: 0,
      });

      const matchingEvent = events.find((e: any) => {
        const redirectDetails =
          e.redirectDetails && typeof e.redirectDetails === "object"
            ? e.redirectDetails
            : {};
        const eventJobId =
          redirectDetails.jobId ||
          e.tablePkId ||
          e.table_pk_id ||
          e.jobId ||
          e.TablePkId;
        return Number(eventJobId) === jobId;
      });

      if (!matchingEvent) {
        res.status(404).json({
          error: `No diary event found for job ${jobId} in date range ${fromDate} to ${toDate}`,
        });
        return;
      }

      const users = await client.listAll("users");
      const resourceId =
        matchingEvent.resourceId ||
        matchingEvent.resource_id ||
        matchingEvent.userId ||
        matchingEvent.user_id;
      const engineer = users.find(
        (u: any) => Number(u.id || u.ID) === Number(resourceId),
      );
      const engineerName = engineer
        ? `${engineer.firstName || ""} ${engineer.lastName || ""}`.trim() ||
          engineer.userName ||
          engineer.name
        : `Unknown (${resourceId})`;

      const lockValue =
        matchingEvent.lock_event ??
        matchingEvent.lockEvent ??
        matchingEvent.locked;
      // lock_event: 0=unlocked, 1=locked to date/time, 2=locked to date/time/engineer
      // Any non-zero value should be considered locked
      const locked =
        lockValue !== 0 &&
        lockValue !== "0" &&
        lockValue !== undefined &&
        lockValue !== null &&
        lockValue !== false;

      const redirectDetails =
        matchingEvent.redirectDetails &&
        typeof matchingEvent.redirectDetails === "object"
          ? matchingEvent.redirectDetails
          : {};

      const lockCode = Number(lockValue) || 0;
      const lockDescriptions: Record<number, string> = {
        0: "Unlocked",
        1: "Locked to engineer",
        2: "Locked to date/time",
        3: "Fully locked (date/time and engineer)",
      };
      const lockDescription =
        lockDescriptions[lockCode] || `Unknown lock code (${lockCode})`;

      console.log(
        `[2WayTest] Raw matching event fields:`,
        Object.keys(matchingEvent),
      );
      console.log(
        `[2WayTest] lock_event raw value:`,
        lockValue,
        typeof lockValue,
      );
      console.log(
        `[2WayTest] lock_code: ${lockCode}, lock_description: ${lockDescription}`,
      );
      console.log(
        `[2WayTest] description: ${matchingEvent.title || matchingEvent.Title || matchingEvent.description}`,
      );

      res.json({
        diary_id: Number(matchingEvent.id || matchingEvent.ID),
        job_id: jobId,
        engineer_id: Number(resourceId),
        engineer_name: engineerName,
        start:
          matchingEvent.start || matchingEvent.Start || matchingEvent.startDate,
        end: matchingEvent.end || matchingEvent.End || matchingEvent.endDate,
        description:
          matchingEvent.title ||
          matchingEvent.Title ||
          matchingEvent.description ||
          "Diary Event",
        uuid: matchingEvent.uuid || matchingEvent.UUID,
        locked,
        lock_code: lockCode,
        lock_description: lockDescription,
        _raw_keys: Object.keys(matchingEvent),
      });
    } catch (e: any) {
      console.error("[2WayTest] Diary event fetch error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.post("/api/diary-event-by-job/:diaryId/push", async (req, res) => {
    try {
      const diaryId = Number(req.params.diaryId);
      if (!diaryId || isNaN(diaryId)) {
        res.status(400).json({ error: "Valid diary ID required" });
        return;
      }

      const { engineer_id, start, end, description, uuid } = req.body || {};
      if (!engineer_id || !start || !end) {
        res
          .status(400)
          .json({ error: "engineer_id, start, and end are required" });
        return;
      }

      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      // Commusoft API requires parameters nested in data[] object
      // PUT endpoint uses: data[description], data[event_start], data[event_end], data[resourceId]
      // URL must use numeric diary event ID (not UUID)
      const payload: Record<string, any> = {
        "data[description]": description || "Service",
        "data[event_start]": start,
        "data[event_end]": end,
        "data[resourceId]": Number(engineer_id),
      };

      // Include the numeric diary ID as uuid field
      if (diaryId) {
        payload["data[uuid]"] = String(diaryId);
      }

      console.log(
        `[2WayTest] Pushing update to diary event ${diaryId}:`,
        payload,
      );

      // Confirmed working: PUT /diaryevents/{numeric_id} with form-urlencoded body
      // Field names: data[description], data[event_start], data[event_end], data[resourceId]
      console.log(`[2WayTest] Sending PUT to diaryevents/${diaryId}`);

      const response = await client.putJson(
        `diaryevents/${diaryId}`,
        payload,
        true,
      );

      console.log(`[2WayTest] Push response:`, response);

      // Return actual success status from Commusoft
      if (!response.success) {
        res.status(400).json({
          success: false,
          diary_id: diaryId,
          error: response.error || "Update failed in Commusoft",
          attempted: payload,
        });
        return;
      }

      res.json({
        success: true,
        diary_id: diaryId,
        updated: payload,
        response,
      });
    } catch (e: any) {
      console.error("[2WayTest] Push error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Simple PUT test endpoint
  app.post("/api/test-put-event", async (req, res) => {
    try {
      const {
        id,
        uuid,
        start,
        end,
        description,
        resourceId,
        event_start,
        event_end,
      } = req.body || {};
      const eventId = id || uuid;
      if (!eventId) {
        res.status(400).json({ error: "id or uuid is required" });
        return;
      }

      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      // Build form-urlencoded payload - API uses event_start/event_end and description (not start/end/title)
      const payload: Record<string, any> = {};
      if (description) payload["data[description]"] = description;
      if (start || event_start)
        payload["data[event_start]"] = start || event_start;
      if (end || event_end) payload["data[event_end]"] = end || event_end;
      if (resourceId) payload["data[resourceId]"] = Number(resourceId);
      payload["data[uuid]"] = eventId;

      console.log(
        `[TestPUT] Testing PUT /diaryevents/${eventId} with payload:`,
        payload,
      );

      const response = await client.putJson(
        `diaryevents/${eventId}`,
        payload,
        true,
      );

      console.log(`[TestPUT] Response:`, JSON.stringify(response, null, 2));

      res.json({
        input: { id: eventId, start, end, description, resourceId },
        payload,
        response,
      });
    } catch (e: any) {
      console.error("[TestPUT] Error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Debug endpoint to get full job details
  app.get("/api/debug/job-details", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const jobId = String(req.query.jobId || "38597");
      const customerId = String(req.query.customerId || "18079");

      // Fetch the full job details
      console.log(
        `[JobDetails] Fetching job ${jobId} for customer ${customerId}...`,
      );
      const job = await client.getJson(`customers/${customerId}/jobs/${jobId}`);

      // Get all keys to understand the data structure
      const keys = job ? Object.keys(job) : [];
      const partsRelatedKeys = keys.filter(
        (k) =>
          k.toLowerCase().includes("part") ||
          k.toLowerCase().includes("stock") ||
          k.toLowerCase().includes("item") ||
          k.toLowerCase().includes("material"),
      );

      res.json({
        jobId,
        customerId,
        allKeys: keys,
        partsRelatedKeys,
        fullData: job,
      });
    } catch (e: any) {
      console.error("[JobDetails] Error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Debug endpoint to test different parts API endpoints
  app.get("/api/debug/parts-endpoints", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const jobId = String(req.query.jobId || "38597");
      const customerId = String(req.query.customerId || "18079");

      const results: Record<string, any> = {};

      // Try different endpoint patterns
      const endpoints = [
        // Job parts variations
        `customers/${customerId}/jobs/${jobId}/jobparts`,
        `customers/${customerId}/jobs/${jobId}/partslist`,
        `customers/${customerId}/jobs/${jobId}/partstopickup`,
        `customers/${customerId}/jobs/${jobId}/partstocollect`,
        `customers/${customerId}/jobs/${jobId}/partsrequired`,
        `customers/${customerId}/jobs/${jobId}/partsneeded`,
        // Quote/estimate parts (job may have parts from the estimate)
        `customers/${customerId}/jobs/${jobId}/quoteitems`,
        `customers/${customerId}/jobs/${jobId}/estimateitems`,
        `customers/${customerId}/jobs/${jobId}/lineitems`,
        // Reservation/allocation patterns
        `customers/${customerId}/jobs/${jobId}/reservations`,
        `customers/${customerId}/jobs/${jobId}/stockreservations`,
        `customers/${customerId}/jobs/${jobId}/partreservations`,
        // Engineer-specific
        `engineerparts?jobId=${jobId}`,
        `pickuplist?jobId=${jobId}`,
        `vanload?jobId=${jobId}`,
        // BOM/Materials
        `customers/${customerId}/jobs/${jobId}/bom`,
        `customers/${customerId}/jobs/${jobId}/materials`,
        `customers/${customerId}/jobs/${jobId}/boilerparts`,
        // Stock locations and items
        `stocklocations`,
        `stockitems`,
        `parts`,
      ];

      for (const endpoint of endpoints) {
        try {
          console.log(`[PartsEndpoints] Testing: ${endpoint}`);
          const data = await client.listAll(endpoint, {});
          results[endpoint] = {
            status: "ok",
            count: data.length,
            sample: data.slice(0, 2),
          };
        } catch (err: any) {
          results[endpoint] = {
            status: "error",
            message: err?.message || String(err),
          };
        }
      }

      res.json({ jobId, customerId, endpoints: results });
    } catch (e: any) {
      console.error("[PartsEndpoints] Error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Debug endpoint for testing parts fetch
  app.get("/api/debug/test-parts", async (req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);

      const jobId = String(req.query.jobId || "");
      const customerId = String(req.query.customerId || "");

      // First, fetch outstanding jobs to find customerId if not provided
      if (!customerId && jobId) {
        console.log(
          "[TestParts] Fetching outstanding jobs to find customerId...",
        );
        const outstanding = await client.listAll(
          "alloutstandingjobsandestimate",
          {},
        );

        // Log first item's keys
        if (outstanding.length > 0) {
          console.log(
            "[TestParts] Outstanding job sample keys:",
            Object.keys(outstanding[0]),
          );
          console.log(
            "[TestParts] Outstanding job sample:",
            JSON.stringify(outstanding[0], null, 2),
          );
        }

        // Find the job
        const job = outstanding.find(
          (j: any) =>
            String(j.id) === jobId ||
            String(j.ID) === jobId ||
            String(j.jobId) === jobId,
        );

        if (job) {
          // Try all possible customerId field names
          const possibleIds = [
            "customerId",
            "customerid",
            "customer_id",
            "propertyId",
            "propertyid",
            "property_id",
            "settings_customerid",
            "settings_customersid",
            "CustomerID",
            "CUSTOMER_ID",
          ];

          const foundCustomerId = possibleIds
            .map((k) => ({ field: k, value: job[k] }))
            .filter((x) => x.value);

          res.json({
            message: "Found job in outstanding jobs",
            jobId,
            jobKeys: Object.keys(job),
            jobData: job,
            possibleCustomerIds: foundCustomerId,
          });
          return;
        } else {
          // Just return sample data
          res.json({
            message: "Job not found in outstanding jobs",
            jobId,
            totalOutstanding: outstanding.length,
            sampleJobKeys:
              outstanding.length > 0 ? Object.keys(outstanding[0]) : [],
            sampleJob: outstanding.length > 0 ? outstanding[0] : null,
          });
          return;
        }
      }

      if (!jobId || !customerId) {
        res.status(400).json({
          error:
            "Provide jobId and customerId, or just jobId to lookup customerId from outstanding jobs",
          usage:
            "/api/debug/test-parts?jobId=123 or /api/debug/test-parts?jobId=123&customerId=456",
        });
        return;
      }

      // Fetch parts for the job
      console.log(
        `[TestParts] Fetching parts for customer ${customerId}, job ${jobId}...`,
      );
      const parts = await client.listAll(
        `customers/${customerId}/jobs/${jobId}/jobparts`,
        {},
      );

      res.json({
        customerId,
        jobId,
        partsCount: parts.length,
        parts: parts.slice(0, 10),
        hasParts: parts.length > 0,
      });
    } catch (e: any) {
      console.error("[TestParts] Error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Debug endpoint: List all endpoints being used by the connector
  app.get("/api/debug/endpoints", async (_req, res) => {
    const endpoints = {
      diaryPipeline: [
        { endpoint: "users", purpose: "Engineer list", status: "required" },
        {
          endpoint: "skills",
          purpose: "Skill definitions",
          status: "required",
        },
        {
          endpoint: "skills/{id}/users",
          purpose: "Engineer-to-skill mapping",
          status: "required",
        },
        {
          endpoint: "diaryevents",
          purpose: "Diary events with date range",
          status: "required",
        },
        {
          endpoint: "alloutstandingjobsandestimate",
          purpose: "Job enrichment data",
          status: "required",
        },
        {
          endpoint: "jobs",
          purpose: "Job details fallback",
          status: "optional",
        },
        {
          endpoint: "jobdescriptions/{id}/defaultjobvalues",
          purpose: "Default skill for job type",
          status: "optional",
        },
        {
          endpoint: "customers/{id}/jobs/{jobId}/jobparts",
          purpose: "Parts check",
          status: "optional",
        },
      ],
      salesPipeline: [
        {
          endpoint: "jobs",
          purpose: "Job list with date range",
          status: "required",
        },
        {
          endpoint: "alloutstandingjobsandestimate",
          purpose: "Outstanding jobs/estimates",
          status: "required",
        },
        {
          endpoint: "sales/rejectreasons",
          purpose: "Rejection reason definitions",
          status: "optional",
        },
      ],
      engineersPipeline: [
        { endpoint: "users", purpose: "Engineer list", status: "required" },
        {
          endpoint: "users/{id}/personaldetails",
          purpose: "Engineer address/postcode",
          status: "required",
        },
        {
          endpoint: "skills",
          purpose: "Skill definitions",
          status: "required",
        },
        {
          endpoint: "skills/{id}/users",
          purpose: "Engineer-to-skill mapping",
          status: "required",
        },
      ],
      apiGaps: [
        {
          field: "Engineer lat/long",
          reason: "Not exposed in API - use postcode geocoding",
          workaround: "postcodes.io",
        },
        {
          field: "Shift schedule times",
          reason: "Not exposed as structured data",
          workaround: "Manual mapping table by shift ID",
        },
      ],
    };
    res.json(endpoints);
  });

  // Debug endpoint: Sample job with all enrichment data from multiple sources
  app.get("/api/debug/sample-job/:jobId", async (req, res) => {
    try {
      const settings = await loadSettings();
      const client = await getCommusoftClient(settings);
      const jobId = parseInt(req.params.jobId, 10);

      if (!jobId || isNaN(jobId)) {
        res.status(400).json({ error: "Invalid jobId" });
        return;
      }

      // 1. Fetch job from /jobs search endpoint
      const jobs = await client.list("jobs", {
        id_search_field: "jobId",
        id_search_value: jobId,
      });
      const job = jobs[0] || null;
      const customerId =
        job?.customerId || job?.customerid || job?.["Job Customer Id"] || null;

      // 2. Try customer-scoped job endpoint /customers/{id}/jobs/{jobId}
      let customerScopedJob = null;
      if (customerId) {
        try {
          const customerJobResult = await client.list(
            `customers/${customerId}/jobs/${jobId}`,
          );
          customerScopedJob = customerJobResult[0] || null;
        } catch (e: any) {
          customerScopedJob = { error: e?.message || "Failed to fetch" };
        }
      }

      // 3. Get job description ID and fetch defaults
      const jobDescriptionId =
        job?.settingsjobdescriptionid ||
        job?.settingsJobDescriptionId ||
        job?.jobDescriptionId ||
        customerScopedJob?.settingsjobdescriptionid ||
        null;
      let jobDescriptionDefaults = null;
      if (jobDescriptionId) {
        try {
          jobDescriptionDefaults = await client.getJson(
            `jobdescriptions/${jobDescriptionId}/defaultjobvalues`,
          );
        } catch (e: any) {
          jobDescriptionDefaults = { error: e?.message || "Failed to fetch" };
        }
      }

      // 4. Fetch all skills for lookup
      let allSkills: any[] = [];
      try {
        allSkills = await client.listAll("skills");
      } catch {}

      // 5. Scan for skill-related fields in all responses
      const findSkillFields = (obj: any, prefix: string = ""): any[] => {
        const results: any[] = [];
        if (!obj || typeof obj !== "object") return results;
        for (const [key, value] of Object.entries(obj)) {
          const lowerKey = key.toLowerCase();
          if (lowerKey.includes("skill") || lowerKey.includes("selected")) {
            results.push({ path: `${prefix}${key}`, value });
          }
          if (typeof value === "object" && value !== null) {
            results.push(...findSkillFields(value, `${prefix}${key}.`));
          }
        }
        return results;
      };

      const skillFieldsInJob = findSkillFields(job, "job.");
      const skillFieldsInCustomerJob = findSkillFields(
        customerScopedJob,
        "customerScopedJob.",
      );
      const skillFieldsInDefaults = findSkillFields(
        jobDescriptionDefaults,
        "jobDescriptionDefaults.",
      );

      // 6. Resolve skill from all sources
      const potentialSkillIds = [
        job?.selectedSkill,
        job?.selectedskill,
        job?.skillId,
        job?.SelectedSkill,
        customerScopedJob?.selectedSkill,
        customerScopedJob?.selectedskill,
        customerScopedJob?.skillId,
        jobDescriptionDefaults?.selectedSkill,
        jobDescriptionDefaults?.selectedskill,
      ].filter((v) => v !== undefined && v !== null);

      let skillResolution = null;
      if (potentialSkillIds.length > 0) {
        const skillId = potentialSkillIds[0];
        const skill = allSkills.find(
          (s: any) =>
            s.id === skillId ||
            s.ID === skillId ||
            String(s.id) === String(skillId),
        );
        skillResolution = {
          skillId,
          skillName:
            skill?.description || skill?.name || skill?.Description || null,
          source: "detected",
        };
      }

      // 7. Check for parts
      let partsData = null;
      if (customerId) {
        try {
          const parts = await client.listAll(
            `customers/${customerId}/jobs/${jobId}/jobparts`,
          );
          partsData = {
            hasParts: parts.length > 0,
            partsCount: parts.length,
            sampleParts: parts.slice(0, 3),
          };
        } catch (e: any) {
          partsData = { error: e?.message || "Failed to fetch parts" };
        }
      }

      // 8. Test skill lookup from CSV (authoritative source for job skills)
      const jobDescriptionText =
        job?.["Job Description"] ||
        job?.JobDescription ||
        job?.jobDescription ||
        null;
      let csvSkillLookup: { skill: string | null; source: string } | null =
        null;

      // Try CSV lookup first
      if (jobDescriptionText) {
        try {
          const fs = await import("fs");
          const path = await import("path");
          const dataDir = path.join(process.cwd(), ".data");
          const mappingFile = path.join(dataDir, "MappingSkills.csv");
          const jobDescFile = path.join(
            dataDir,
            "Settings_Jobdescriptions.csv",
          );
          const skillsFile = path.join(dataDir, "Settings_Skills.csv");

          if (
            fs.existsSync(mappingFile) &&
            fs.existsSync(jobDescFile) &&
            fs.existsSync(skillsFile)
          ) {
            // Build lookup tables
            const skillIdToName = new Map<number, string>();
            const skillsContent = fs.readFileSync(skillsFile, "utf8");
            for (const line of skillsContent.split("\n").slice(1)) {
              const match = line.match(
                /^[^,]*,[^,]*,[^,]*,[^,]*,(\d+),[^,]*,"?([^"]*)"?/,
              );
              if (match)
                skillIdToName.set(
                  parseInt(match[1]),
                  match[2].replace(/"/g, ""),
                );
            }

            const jobDescIdToName = new Map<number, string>();
            const jobDescContent = fs.readFileSync(jobDescFile, "utf8");
            for (const line of jobDescContent.split("\n").slice(1)) {
              const match = line.match(
                /^[^,]*,[^,]*,[^,]*,[^,]*,(\d+),"?([^"]*)"?/,
              );
              if (match)
                jobDescIdToName.set(
                  parseInt(match[1]),
                  match[2].replace(/"/g, ""),
                );
            }

            const jobDescIdToSkillId = new Map<number, number>();
            const mappingContent = fs.readFileSync(mappingFile, "utf8");
            for (const line of mappingContent.split("\n").slice(1)) {
              const parts = line.split(",");
              if (parts.length >= 9 && parseInt(parts[6]) === 75) {
                jobDescIdToSkillId.set(parseInt(parts[7]), parseInt(parts[8]));
              }
            }

            // Find job description ID by name
            const normalized = jobDescriptionText
              .toLowerCase()
              .trim()
              .replace(/&amp;/g, "&")
              .replace(/&lt;/g, "<")
              .replace(/&gt;/g, ">")
              .replace(/\s+/g, " ");
            let foundSkill: string | null = null;
            for (const [id, name] of Array.from(jobDescIdToName.entries())) {
              if (name.toLowerCase().trim() === normalized) {
                const skillId = jobDescIdToSkillId.get(id);
                if (skillId) foundSkill = skillIdToName.get(skillId) || null;
                break;
              }
            }
            csvSkillLookup = {
              skill: foundSkill,
              source: foundSkill ? "csv_mapping" : "not_found_in_csv",
            };
          }
        } catch (e) {
          csvSkillLookup = { skill: null, source: "csv_error" };
        }
      }

      res.json({
        jobId,
        customerId,
        sources: {
          jobsEndpoint: job,
          customerScopedJobEndpoint: customerScopedJob,
          jobDescriptionDefaults,
        },
        skillAnalysis: {
          allSkillFieldsFound: [
            ...skillFieldsInJob,
            ...skillFieldsInCustomerJob,
            ...skillFieldsInDefaults,
          ],
          potentialSkillIds,
          resolved: skillResolution,
          csvLookup: csvSkillLookup,
          jobDescriptionText: jobDescriptionText,
          availableSkills: allSkills.slice(0, 10).map((s: any) => ({
            id: s.id || s.ID,
            name: s.description || s.name,
          })),
        },
        partsData,
        summary: {
          hasJob: !!job,
          hasCustomerScopedJob: !!customerScopedJob && !customerScopedJob.error,
          hasSkill: !!skillResolution?.skillName || !!csvSkillLookup?.skill,
          hasParts: partsData?.hasParts || false,
          skillName:
            skillResolution?.skillName || csvSkillLookup?.skill || null,
          skillSource: skillResolution?.skillName
            ? "api"
            : csvSkillLookup?.skill
              ? "csv_mapping"
              : "no_skill_assigned",
          recommendation: csvSkillLookup?.skill
            ? `Skill from CSV: ${csvSkillLookup.skill}`
            : "No skill mapping found in CSV. This job description may not have a skill assigned.",
        },
      });
    } catch (e: any) {
      console.error("[SampleJob] Error:", e);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.get("/api/debug/sales/endpoints", async (_req, res) => {
    try {
      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);
      const results: Record<string, any> = {};
      const endpoints = ["pipelines", "stageopportunities", "opportunities"];

      for (const endpoint of endpoints) {
        try {
          const data = await client.listAll(endpoint, { limit: 5 });
          results[endpoint] = {
            success: true,
            count: data.length,
            sample: data.slice(0, 2),
          };
        } catch (e: any) {
          results[endpoint] = {
            success: false,
            error: e?.message || String(e),
          };
        }
      }

      res.json({ results });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.get("/api/debug/sales/sample", async (req, res) => {
    try {
      const opportunityId = req.query.opportunityId as string;
      if (!opportunityId) {
        return res
          .status(400)
          .json({ error: "Missing required query parameter: opportunityId" });
      }

      const settings = await loadSettings();
      const { getCommusoftClient } = await import("./pipelines");
      const client = getCommusoftClient(settings);
      const results: Record<string, any> = { opportunityId };

      try {
        const detail = await client.get(`opportunitydetails/${opportunityId}`);
        results.opportunityDetails = { success: true, data: detail };
      } catch (e: any) {
        results.opportunityDetails = {
          success: false,
          error: e?.message || String(e),
        };
      }

      try {
        const proposal = await client.get(`proposalsummary/${opportunityId}`);
        results.proposalSummary = { success: true, data: proposal };
      } catch (e: any) {
        results.proposalSummary = {
          success: false,
          error: e?.message || String(e),
        };
      }

      try {
        const options = await client.listAll(
          `proposaloptions/${opportunityId}`,
        );
        results.proposalOptions = {
          success: true,
          count: options.length,
          data: options,
        };
      } catch (e: any) {
        results.proposalOptions = {
          success: false,
          error: e?.message || String(e),
        };
      }

      try {
        const additions = await client.listAll(`additions/${opportunityId}`);
        results.additions = {
          success: true,
          count: additions.length,
          data: additions,
        };
      } catch (e: any) {
        results.additions = { success: false, error: e?.message || String(e) };
      }

      res.json(results);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  const enableInternal =
    (process.env.ENABLE_INTERNAL_SCHEDULER || "true").toLowerCase() === "true";
  if (enableInternal) {
    setInterval(async () => {
      try {
        await fetch(
          `http://127.0.0.1:${process.env.PORT || 5000}/api/scheduler/tick`,
          { method: "POST" },
        );
      } catch {
        // ignore
      }
    }, 60_000);
  }

  return httpServer;
}
