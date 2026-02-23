import type { AppSettings } from "../lib/settings";
import { CommusoftClient } from "../lib/commusoftClient";
import { createBigQueryClient, ensureDataset } from "../lib/bigqueryClient";
import type { BigQuery } from "@google-cloud/bigquery";
import { BIGQUERY_DATASET_ID, BIGQUERY_PROJECT_ID, assertBigQueryOverridesAllowed } from "../lib/bigqueryConfig";
import { buildEngineersPreview } from "./engineers";
import { buildDiaryExtractPreview } from "./diaryExtract";
import { buildSalesDataPreview, SALES_DATA_BIGQUERY_SCHEMA, type SalesDataRow } from "./salesOpportunities";
import { previewPublishQueue, runPublishQueuePipeline } from "./publishQueue";
import {
  buildCustomerDataPreview,
  CUSTOMER_DATA_BIGQUERY_SCHEMA,
  type CustomerDataRow,
} from "./customerData";
import {
  buildJobDescriptionsPreview,
  buildAllJobDescriptions,
  JOB_DESCRIPTIONS_BIGQUERY_SCHEMA,
  type JobDescriptionRow,
} from "./jobDescriptions";
import {
  buildCustomerTypesPreview,
  buildAllCustomerTypes,
  CUSTOMER_TYPES_BIGQUERY_SCHEMA,
  type CustomerTypeRow,
} from "./customerTypes";
import fs from "fs/promises";
import path from "path";

export type PipelineId = "engineers" | "diaryExtract" | "publishQueue" | "salesOpportunities" | "customerData" | "jobDescriptions" | "customerTypes";

const CUSTOMER_DATA_DATASET_ID = "ai_intergration_data";
const CUSTOMER_DATA_TABLE_ID   = "customer_data";

const JOB_DESC_DATASET_ID = "ai_intergration_data";
const JOB_DESC_TABLE_ID   = "job_descriptions";

const CUSTOMER_TYPES_DATASET_ID = "ai_intergration_data";
const CUSTOMER_TYPES_TABLE_ID   = "customer_types";

export interface PipelineMeta {
  id: PipelineId;
  name: string;
  description: string;
  direction: "one_way" | "two_way";
  status: "ready" | "coming_soon";
}

export const PIPELINES: PipelineMeta[] = [
  {
    id: "engineers",
    name: "Users & Shifts",
    description: "Active engineers from Commusoft API with addresses, skills, and shift patterns.",
    direction: "one_way",
    status: "ready",
  },
  {
    id: "diaryExtract",
    name: "Engineer Schedule",
    description: "Diary events from Commusoft API with engineer, job, and customer details.",
    direction: "one_way",
    status: "ready",
  },
  {
    id: "publishQueue",
    name: "Publish Queue",
    description: "Apply Scheduler outbox actions (publish_queue) back into Commusoft (update diary events + create normal events).",
    direction: "two_way",
    status: "ready",
  },
  {
    id: "salesOpportunities",
    name: "Sales Opportunities",
    description: "Sales opportunities with customer data, pipeline stages, diary events, and activity tracking to BigQuery.",
    direction: "one_way",
    status: "ready",
  },
  {
    id: "customerData",
    name: "Customer Data (AI Integration)",
    description: "Customer names, addresses, postcodes, emails and phone numbers → ai_intergration_data.customer_data. Powers the AI receptionist caller-ID lookup.",
    direction: "one_way",
    status: "ready",
  },
  {
    id: "jobDescriptions",
    name: "Job Descriptions + AI Phrases (AI Integration)",
    description: "Fetches Commusoft job descriptions and enriches each with OpenAI-generated customer phrases → ai_intergration_data.job_descriptions. Powers the AI receptionist job-type matching.",
    direction: "one_way",
    status: "ready",
  },
  {
    id: "customerTypes",
    name: "Customer Types (AI Integration)",
    description: "Fetches all Commusoft customer types (Domestic, Commercial, Landlord, etc.) → ai_intergration_data.customer_types. Used by the AI receptionist to automatically select the correct customer type ID when creating new customers.",
    direction: "one_way",
    status: "ready",
  },
];

interface CommusoftCredentials {
  token: string;
  company_id?: number;
  username?: string;
  applicationToken?: string;
  userToken?: string;
  password?: string;
}

function parseCommusoftToken(): CommusoftCredentials {
  const appToken = process.env.COMMUSOFT_API_TOKEN || "";
  const userToken = process.env.COMMUSOFT_USER_TOKEN || "";
  const password = process.env.COMMUSOFT_PASSWORD || "";
  const legacyToken = process.env.COMMUSOFT_TOKEN || "";
  const envUsername = process.env.COMMUSOFT_USER || process.env.COMMUSOFT_USERNAME || "";
  const envCompanyIdRaw = process.env.COMMUSOFT_CLIENT_ID || process.env.COMMUSOFT_COMPANY_ID || "";
  const envCompanyId = envCompanyIdRaw ? Number(envCompanyIdRaw) : undefined;
  
  // Two-token header auth: both applicationToken and userToken provided
  if (appToken && userToken) {
    return {
      token: userToken,
      applicationToken: appToken,
      userToken: userToken,
    };
  }
  
  // AppToken mode: need to generate user token from app token + password
  if (appToken && password) {
    return {
      token: legacyToken || userToken,
      company_id: Number.isFinite(envCompanyId as any) ? (envCompanyId as number) : undefined,
      username: envUsername || undefined,
      applicationToken: appToken,
      password: password,
    };
  }
  
  // Legacy token - either a direct user token or JSON format
  if (!legacyToken && !appToken && !userToken) {
    throw new Error("COMMUSOFT_API_TOKEN or COMMUSOFT_TOKEN is not set (Replit Secrets / env var).");
  }
  
  try {
    const parsed = JSON.parse(legacyToken);
    if (typeof parsed === "object" && parsed.token) {
      return {
        token: parsed.token,
        company_id: parsed.company_id ?? (Number.isFinite(envCompanyId as any) ? (envCompanyId as number) : undefined),
        username: parsed.username ?? (envUsername || undefined),
        applicationToken: appToken || undefined,
      };
    }
  } catch {
  }
  
  return { 
    token: legacyToken || userToken,
    company_id: Number.isFinite(envCompanyId as any) ? (envCompanyId as number) : undefined,
    username: envUsername || undefined,
    applicationToken: appToken || undefined,
  };
}

export function getCommusoftClient(settings: AppSettings): CommusoftClient {
  const creds = parseCommusoftToken();

  const mode = settings.commusoft.authMode;
  
  // Use new two-token header auth if both tokens are available
  if (mode === "headers" || (creds.applicationToken && creds.userToken)) {
    return new CommusoftClient(settings.commusoft.baseUrl, { 
      mode: "headers", 
      applicationToken: creds.applicationToken!, 
      userToken: creds.userToken! 
    });
  }
  
  // App-token flow: generate a user token via /api/v1/getToken (recommended).
  // Supports either COMMUSOFT_API_TOKEN or (legacy) COMMUSOFT_TOKEN as the application token.
  if (mode === "appToken") {
    const applicationToken = creds.applicationToken || process.env.COMMUSOFT_TOKEN || "";
    const password = creds.password || process.env.COMMUSOFT_PASSWORD || "";
    if (!applicationToken || !password) {
      throw new Error(
        "Commusoft authMode=appToken requires COMMUSOFT_API_TOKEN (or COMMUSOFT_TOKEN) and COMMUSOFT_PASSWORD.",
      );
    }

    const envCompanyIdRaw = process.env.COMMUSOFT_CLIENT_ID || process.env.COMMUSOFT_COMPANY_ID || "";
    const envCompanyId = envCompanyIdRaw ? Number(envCompanyIdRaw) : undefined;
    const companyId =
      creds.company_id ||
      (Number.isFinite(envCompanyId as any) ? (envCompanyId as number) : undefined) ||
      14377;

    const envUsername = process.env.COMMUSOFT_USER || process.env.COMMUSOFT_USERNAME || "";
    const username = creds.username || envUsername || "Matthews";
    return new CommusoftClient(settings.commusoft.baseUrl, {
      mode: "appToken",
      applicationToken,
      companyId,
      username,
      password,
    });
  }
  
  if (mode === "bearer") {
    return new CommusoftClient(settings.commusoft.baseUrl, { mode: "bearer", token: creds.token });
  }
  
  const companyId = creds.company_id;
  const username = creds.username;
  
  return new CommusoftClient(settings.commusoft.baseUrl, {
    mode: "query",
    token: creds.token,
    companyId,
    username,
  });
}

export function getBigQuery(settings: AppSettings): BigQuery | null {
  if (!settings.bigquery.enabled) return null;
  assertBigQueryOverridesAllowed(
    { projectId: settings.bigquery.projectId, datasetId: settings.bigquery.datasetId },
    "Connector.getBigQuery",
  );
  return createBigQueryClient({ projectId: settings.bigquery.projectId || BIGQUERY_PROJECT_ID });
}

export interface PreviewOptions {
  fromDate?: string;
  toDate?: string;
  previewLimit?: number;
}

export async function previewPipeline(id: PipelineId, settings: AppSettings, options?: PreviewOptions) {
  const commusoft = getCommusoftClient(settings);
  const { fromDate, toDate, previewLimit } = options || {};
  
  if (id === "engineers") {
    return await buildEngineersPreview(settings, commusoft);
  }
  
  if (id === "diaryExtract") {
    // Skip parts check during preview for faster response
    return await buildDiaryExtractPreview(settings, commusoft, fromDate, toDate, previewLimit, { skipPartsCheck: true });
  }
  
  if (id === "publishQueue") {
    const commusoft = getCommusoftClient(settings);
    const bq = getBigQuery(settings);
    if (!bq) {
      return { rowsExtracted: 0, rowsLoaded: 0, message: "BigQuery not enabled – cannot process publish_queue." };
    }
    return await runPublishQueuePipeline(settings, commusoft, bq);
  }

  if (id === "salesOpportunities") {
    return await buildSalesDataPreview(commusoft, settings);
  }

  if (id === "customerData") {
    return await buildCustomerDataPreview(settings, commusoft, previewLimit ?? 50);
  }

  if (id === "jobDescriptions") {
    return await buildJobDescriptionsPreview(settings, commusoft, previewLimit ?? 3);
  }

  if (id === "customerTypes") {
    return await buildCustomerTypesPreview(settings, commusoft);
  }
  
  return {
    rows: [],
    stats: { message: "Coming soon" },
  };
}

export async function runEngineersToBigQuery(settings: AppSettings) {
  // Use Commusoft API with pagination
  const commusoft = getCommusoftClient(settings);
  const preview = await buildEngineersPreview(settings, commusoft, Number.MAX_SAFE_INTEGER);
  const rows = preview.rows;

  const bq = getBigQuery(settings);
  if (!bq) {
    return {
      rowsExtracted: rows.length,
      rowsLoaded: 0,
      message: "BigQuery not enabled – extracted successfully but did not load.",
    };
  }

  assertBigQueryOverridesAllowed(
    { projectId: settings.bigquery.projectId, datasetId: settings.bigquery.datasetId },
    "Pipelines.runEngineersToBigQuery",
  );

  const datasetId = settings.bigquery.pipelines?.engineers?.datasetId || BIGQUERY_DATASET_ID;
  const tableId = settings.bigquery.pipelines?.engineers?.tableId || "users_shifts";

  // Ensure dataset and table exists, then load (WRITE_TRUNCATE).
  const dataset = await ensureDataset(bq, datasetId);
  const table = dataset.table(tableId);

  // Schema matching existing BigQuery users_shifts table
  const schema = [
    { name: "userId", type: "INTEGER", mode: "REQUIRED" },
    { name: "name", type: "STRING" },
    { name: "surname", type: "STRING" },
    { name: "addressLine1", type: "STRING" },
    { name: "postcode", type: "STRING" },
    { name: "latitude", type: "FLOAT" },
    { name: "longitude", type: "FLOAT" },
    { name: "mobile", type: "STRING" },
    { name: "telephone", type: "STRING" },
    { name: "userType", type: "STRING" },
    { name: "shiftName", type: "STRING" },
    { name: "shiftId", type: "INTEGER" },
    { name: "mondayStart", type: "STRING" },
    { name: "mondayEnd", type: "STRING" },
    { name: "tuesdayStart", type: "STRING" },
    { name: "tuesdayEnd", type: "STRING" },
    { name: "wednesdayStart", type: "STRING" },
    { name: "wednesdayEnd", type: "STRING" },
    { name: "thursdayStart", type: "STRING" },
    { name: "thursdayEnd", type: "STRING" },
    { name: "fridayStart", type: "STRING" },
    { name: "fridayEnd", type: "STRING" },
    { name: "saturdayStart", type: "STRING" },
    { name: "saturdayEnd", type: "STRING" },
    { name: "sundayStart", type: "STRING" },
    { name: "sundayEnd", type: "STRING" },
    { name: "skills", type: "STRING" },
  ];

  const [exists] = await table.exists();
  if (!exists) {
    await dataset.createTable(tableId, { schema });
  } else {
    // Ensure the table has required fields (schema drift-safe).
    // BigQuery does not allow removing fields, only adding.
    const [meta] = await table.getMetadata();
    const existingFields: Array<{ name: string; type: string; mode?: string }> =
      (meta as any)?.schema?.fields || [];
    const existingByName = new Set(existingFields.map((f) => String(f.name)));
    const missingFields = schema.filter((f) => !existingByName.has(f.name));
    if (missingFields.length > 0) {
      await table.setMetadata({
        schema: {
          fields: [...existingFields, ...missingFields],
        },
      });
    }
  }

  // Map data to match existing BigQuery schema column names
  const tmpDir = process.env.TMPDIR || "/tmp";
  const ndjsonPath = path.join(tmpDir, `engineers_${Date.now()}.ndjson`);
  const cleanRows = rows.map((r: any) => ({
    userId: r.engineer_id,
    name: r.first_name,
    surname: r.surname,
    addressLine1: r.address_line1,
    postcode: r.postcode,
    latitude: r.latitude ?? null,
    longitude: r.longitude ?? null,
    mobile: r.mobile || null,
    telephone: r.telephone || null,
    userType: r.user_type || null,
    shiftName: r.shift_name,
    shiftId: r.shift_id ?? null,
    mondayStart: r.mon_start || null,
    mondayEnd: r.mon_end || null,
    tuesdayStart: r.tue_start || null,
    tuesdayEnd: r.tue_end || null,
    wednesdayStart: r.wed_start || null,
    wednesdayEnd: r.wed_end || null,
    thursdayStart: r.thu_start || null,
    thursdayEnd: r.thu_end || null,
    fridayStart: r.fri_start || null,
    fridayEnd: r.fri_end || null,
    saturdayStart: r.sat_start || null,
    saturdayEnd: r.sat_end || null,
    sundayStart: r.sun_start || null,
    sundayEnd: r.sun_end || null,
    skills: r.skills,
  }));
  const lines = cleanRows.map((r) => JSON.stringify(r)).join("\n");
  await fs.writeFile(ndjsonPath, lines, "utf-8");

  const [job] = await table.load(ndjsonPath, {
    sourceFormat: "NEWLINE_DELIMITED_JSON",
    writeDisposition: "WRITE_TRUNCATE",
  });

  await (job as any).promise?.() ?? job;
  await fs.unlink(ndjsonPath).catch(() => {});

  return {
    rowsExtracted: rows.length,
    rowsLoaded: rows.length,
    message: `Loaded ${rows.length} engineers into ${settings.bigquery.projectId || BIGQUERY_PROJECT_ID}.${datasetId}.${tableId}`,
  };
}

export async function runDiaryExtractToBigQuery(settings: AppSettings) {
  const commusoft = getCommusoftClient(settings);
  // For full runs, enable parts checking (skipPartsCheck: false)
  const preview = await buildDiaryExtractPreview(
    settings,
    commusoft,
    undefined,
    undefined,
    Number.MAX_SAFE_INTEGER,
    { skipPartsCheck: false, strictScheduledMinutes: true },
  );
  const rows = preview.rows;

  const bq = getBigQuery(settings);
  if (!bq) {
    return {
      rowsExtracted: rows.length,
      rowsLoaded: 0,
      message: "BigQuery not enabled – extracted successfully but did not load.",
    };
  }

  assertBigQueryOverridesAllowed(
    { projectId: settings.bigquery.projectId, datasetId: settings.bigquery.datasetId },
    "Pipelines.runDiaryExtractToBigQuery",
  );

  const datasetId = settings.bigquery.pipelines?.diaryExtract?.datasetId || BIGQUERY_DATASET_ID;
  const tableId = settings.bigquery.pipelines?.diaryExtract?.tableId || "engineer_schedule";
  const stagingTableId = `${tableId}_staging`;
  const projectId = settings.bigquery.projectId || BIGQUERY_PROJECT_ID;

  const dataset = await ensureDataset(bq, datasetId);
  const table = dataset.table(tableId);
  const stagingTable = dataset.table(stagingTableId);

  const schema = [
    { name: "diary_id", type: "INT64", mode: "REQUIRED" },
    { name: "from_datetime", type: "TIMESTAMP" },
    { name: "to_datetime", type: "TIMESTAMP" },
    { name: "scheduled_minutes", type: "INT64" },
    { name: "engineer_id", type: "INT64" },
    { name: "engineer_name", type: "STRING" },
    { name: "engineer_surname", type: "STRING" },
    { name: "description", type: "STRING" },
    { name: "engineer_notes", type: "STRING" },
    { name: "event_type", type: "INT64" },
    { name: "table_pk_id", type: "INT64" },
    { name: "quoted_amount", type: "STRING" },
    { name: "parts_required", type: "BOOL" },
    { name: "customer_first_name", type: "STRING" },
    { name: "customer_surname", type: "STRING" },
    { name: "customer_address_line1", type: "STRING" },
    { name: "customer_postcode", type: "STRING" },
    { name: "customer_latitude", type: "FLOAT64" },
    { name: "customer_longitude", type: "FLOAT64" },
    { name: "engineer_skills", type: "STRING" },
    { name: "job_skills", type: "STRING" },
    { name: "job_description_id", type: "INT64" },
    { name: "locked", type: "INT64" },  // lock_event code: 0=unlocked, 1=locked to engineer, 2=locked to date/time, 3=fully locked (date/time and engineer)
    { name: "extracted_at", type: "TIMESTAMP" },
  ];

  const [exists] = await table.exists();
  if (!exists) {
    console.log(`[DiaryExtract] Creating table ${tableId} with schema`);
    await dataset.createTable(tableId, { schema });
  } else {
    // Schema drift-safe: add missing fields without dropping the table.
    // BigQuery allows adding fields but not removing or changing types.
    const [meta] = await table.getMetadata();
    const existingFields: Array<{ name: string; type: string; mode?: string }> =
      (meta as any)?.schema?.fields || [];
    const existingByName = new Set(existingFields.map((f) => String(f.name)));
    const missingFields = schema.filter((f) => !existingByName.has(f.name));
    if (missingFields.length > 0) {
      console.log(`[DiaryExtract] Updating schema for ${tableId}: adding ${missingFields.length} field(s)`);
      await table.setMetadata({
        schema: {
          fields: [...existingFields, ...missingFields],
        },
      });
    }
  }

  // Clean up any existing staging table
  const [stagingExists] = await stagingTable.exists();
  if (stagingExists) {
    await stagingTable.delete();
  }
  
  // Create staging table with same schema
  console.log(`[DiaryExtract] Creating staging table ${stagingTableId}`);
  await dataset.createTable(stagingTableId, { schema });

  const tmpDir = process.env.TMPDIR || "/tmp";
  const ndjsonPath = path.join(tmpDir, `diary_extract_${Date.now()}.ndjson`);
  
  const cleanRows = rows.map((r) => ({
    ...r,
    from_datetime: r.from_datetime ? new Date(r.from_datetime).toISOString() : null,
    to_datetime: r.to_datetime ? new Date(r.to_datetime).toISOString() : null,
  }));
  
  const lines = cleanRows.map((r) => JSON.stringify(r)).join("\n");
  await fs.writeFile(ndjsonPath, lines, "utf-8");

  // Load data into staging table
  console.log(`[DiaryExtract] Loading ${rows.length} rows into staging table`);
  const [loadJob] = await stagingTable.load(ndjsonPath, {
    sourceFormat: "NEWLINE_DELIMITED_JSON",
    writeDisposition: "WRITE_TRUNCATE",
  });
  await (loadJob as any).promise?.() ?? loadJob;
  await fs.unlink(ndjsonPath).catch(() => {});

  // Build column list for MERGE (excluding diary_id which is the key)
  const updateColumns = schema.filter(s => s.name !== 'diary_id').map(s => s.name);
  const updateSet = updateColumns.map(col => `T.${col} = S.${col}`).join(', ');
  const insertColumns = schema.map(s => s.name).join(', ');
  const insertValues = schema.map(s => `S.${s.name}`).join(', ');

  // Table names for queries
  const fullTableName = `\`${projectId}.${datasetId}.${tableId}\``;
  const fullStagingName = `\`${projectId}.${datasetId}.${stagingTableId}\``;

  // Execute MERGE statement for delta sync
  // - WHEN MATCHED: update all fields
  // - WHEN NOT MATCHED BY TARGET: insert new rows  
  // - WHEN NOT MATCHED BY SOURCE: delete rows that no longer exist
  
  const mergeQuery = `
    MERGE ${fullTableName} T
    USING ${fullStagingName} S
    ON T.diary_id = S.diary_id
    WHEN MATCHED THEN
      UPDATE SET ${updateSet}
    WHEN NOT MATCHED BY TARGET THEN
      INSERT (${insertColumns}) VALUES (${insertValues})
    WHEN NOT MATCHED BY SOURCE THEN
      DELETE
  `;

  console.log(`[DiaryExtract] Executing MERGE for delta sync...`);
  const [mergeJob] = await bq.createQueryJob({ query: mergeQuery });
  const [mergeResults] = await mergeJob.getQueryResults();
  
  // Get DML statistics from job metadata
  const [jobMetadata] = await mergeJob.getMetadata();
  const dmlStats = jobMetadata?.statistics?.query?.dmlStats || {};
  
  const insertedCount = parseInt(dmlStats.insertedRowCount || '0', 10);
  const updatedCount = parseInt(dmlStats.updatedRowCount || '0', 10);
  const deletedCount = parseInt(dmlStats.deletedRowCount || '0', 10);
  
  // rowsAffected = actual rows written/modified in BigQuery
  // Note: BigQuery MERGE counts all matched rows as "updated" even if values unchanged
  // so updatedCount represents "touched" rows, not necessarily changed rows
  const rowsAffected = insertedCount + updatedCount + deletedCount;

  // Clean up staging table
  await stagingTable.delete().catch(() => {});
  console.log(`[DiaryExtract] Delta sync complete: inserted=${insertedCount}, updated=${updatedCount}, deleted=${deletedCount}, affected=${rowsAffected}`);

  return {
    rowsExtracted: rows.length,
    rowsLoaded: insertedCount + updatedCount,
    rowsAffected,
    insertedCount,
    updatedCount,
    deletedCount,
    message: `Delta sync: merged ${rows.length} diary events (inserted=${insertedCount}, updated/touched=${updatedCount}, deleted=${deletedCount}) into ${projectId}.${datasetId}.${tableId}`,
  };
}

async function runSalesDataToBigQuery(settings: AppSettings) {
  const client = getCommusoftClient(settings);
  const preview = await buildSalesDataPreview(client, settings);
  
  if (preview.rows.length === 0) {
    return {
      rowsExtracted: 0,
      rowsLoaded: 0,
      missingFields: preview.missingFields,
      message: 'No sales opportunities found',
    };
  }

  assertBigQueryOverridesAllowed(
    { projectId: settings.bigquery.projectId, datasetId: settings.bigquery.datasetId },
    "Pipelines.runSalesDataToBigQuery",
  );

  const bq = getBigQuery(settings);
  if (!bq) {
    return {
      rowsExtracted: preview.rows.length,
      rowsLoaded: 0,
      missingFields: preview.missingFields,
      message: "BigQuery not enabled – extracted successfully but did not load.",
    };
  }

  const datasetId = settings.bigquery.pipelines?.sales?.datasetId || settings.bigquery.pipelines?.salesOpportunities?.datasetId || BIGQUERY_DATASET_ID;
  const tableId = settings.bigquery.pipelines?.sales?.tableId || settings.bigquery.pipelines?.salesOpportunities?.tableId || 'sales_data';

  const projectId = settings.bigquery.projectId || BIGQUERY_PROJECT_ID;
  
  await ensureDataset(bq, datasetId);

  const dataset = bq.dataset(datasetId);
  const table = dataset.table(tableId);

  const [exists] = await table.exists();
  if (exists) {
    console.log(`[SalesData] Dropping existing table ${tableId} to refresh schema`);
    await table.delete();
  }
  
  console.log(`[SalesData] Creating table ${tableId} with full refresh schema`);
  await dataset.createTable(tableId, { schema: SALES_DATA_BIGQUERY_SCHEMA });

  const tmpDir = process.env.TMPDIR || "/tmp";
  const ndjsonPath = path.join(tmpDir, `sales_data_${Date.now()}.ndjson`);

  const cleanRows = preview.rows.map((r: SalesDataRow) => ({
    ...r,
    extracted_at: r.extracted_at ? new Date(r.extracted_at).toISOString() : new Date().toISOString(),
  }));

  const lines = cleanRows.map((r: SalesDataRow) => JSON.stringify(r)).join("\n");
  await fs.writeFile(ndjsonPath, lines, "utf-8");

  console.log(`[SalesData] Loading ${cleanRows.length} rows with WRITE_TRUNCATE`);
  const [loadJob] = await table.load(ndjsonPath, {
    sourceFormat: "NEWLINE_DELIMITED_JSON",
    writeDisposition: "WRITE_TRUNCATE",
  });
  await (loadJob as any).promise?.() ?? loadJob;
  await fs.unlink(ndjsonPath).catch(() => {});

  console.log(`[SalesData] Load complete: ${preview.rows.length} rows`);

  return {
    rowsExtracted: preview.rows.length,
    rowsLoaded: preview.rows.length,
    stats: preview.stats,
    missingFields: preview.missingFields,
    endpointsUsed: preview.endpointsUsed,
    message: `Loaded ${preview.rows.length} sales opportunities into ${projectId}.${datasetId}.${tableId}`,
  };
}

async function runCustomerDataToBigQuery(settings: AppSettings) {
  const commusoft = getCommusoftClient(settings);

  console.log("[CustomerData] Starting full sync to BigQuery...");

  const preview = await buildCustomerDataPreview(
    settings,
    commusoft,
    Number.MAX_SAFE_INTEGER
  );
  const rows = preview.rows;

  const bq = getBigQuery(settings);
  if (!bq) {
    return {
      rowsExtracted: rows.length,
      rowsLoaded: 0,
      message: "BigQuery not enabled – extracted successfully but did not load.",
    };
  }

  const datasetId = settings.bigquery.pipelines?.customerData?.datasetId || CUSTOMER_DATA_DATASET_ID;
  const tableId   = settings.bigquery.pipelines?.customerData?.tableId || CUSTOMER_DATA_TABLE_ID;
  const projectId = BIGQUERY_PROJECT_ID;

  const dataset = await ensureDataset(bq, datasetId);
  const table   = dataset.table(tableId);
  const stagingTableId = `${tableId}_staging`;
  const stagingTable   = dataset.table(stagingTableId);

  const [exists] = await table.exists();
  if (!exists) {
    console.log(`[CustomerData] Creating table ${datasetId}.${tableId}`);
    await dataset.createTable(tableId, { schema: CUSTOMER_DATA_BIGQUERY_SCHEMA });
  } else {
    const [meta] = await table.getMetadata();
    const existingFields: Array<{ name: string }> = (meta as any)?.schema?.fields || [];
    const existingByName = new Set(existingFields.map((f) => f.name));
    const missingFields = CUSTOMER_DATA_BIGQUERY_SCHEMA.filter((f) => !existingByName.has(f.name));
    if (missingFields.length > 0) {
      console.log(`[CustomerData] Adding ${missingFields.length} new field(s) to schema`);
      await table.setMetadata({ schema: { fields: [...existingFields, ...missingFields] } });
    }
  }

  if (rows.length === 0) {
    return {
      rowsExtracted: 0,
      rowsLoaded: 0,
      stats: preview.stats,
      message: "No customer records found in Commusoft.",
    };
  }

  const [stagingExists] = await stagingTable.exists();
  if (stagingExists) await stagingTable.delete();
  await dataset.createTable(stagingTableId, { schema: CUSTOMER_DATA_BIGQUERY_SCHEMA });

  const tmpDir = process.env.TMPDIR || "/tmp";
  const ndjsonPath = path.join(tmpDir, `customer_data_${Date.now()}.ndjson`);
  const cleanRows = rows.map((r: CustomerDataRow) => ({
    ...r,
    extracted_at: r.extracted_at ? new Date(r.extracted_at).toISOString() : new Date().toISOString(),
  }));
  await fs.writeFile(ndjsonPath, cleanRows.map((r) => JSON.stringify(r)).join("\n"), "utf-8");

  console.log(`[CustomerData] Loading ${rows.length} rows into staging table`);
  const [loadJob] = await stagingTable.load(ndjsonPath, {
    sourceFormat: "NEWLINE_DELIMITED_JSON",
    writeDisposition: "WRITE_TRUNCATE",
  });
  await (loadJob as any).promise?.() ?? loadJob;
  await fs.unlink(ndjsonPath).catch(() => {});

  const updateColumns = CUSTOMER_DATA_BIGQUERY_SCHEMA.filter((s) => s.name !== "customer_id").map((s) => s.name);
  const updateSet     = updateColumns.map((col) => `T.${col} = S.${col}`).join(", ");
  const allColumns    = CUSTOMER_DATA_BIGQUERY_SCHEMA.map((s) => s.name).join(", ");
  const allValues     = CUSTOMER_DATA_BIGQUERY_SCHEMA.map((s) => `S.${s.name}`).join(", ");

  const mergeQuery = `
    MERGE \`${projectId}.${datasetId}.${tableId}\` T
    USING \`${projectId}.${datasetId}.${stagingTableId}\` S
    ON T.customer_id = S.customer_id
    WHEN MATCHED THEN
      UPDATE SET ${updateSet}
    WHEN NOT MATCHED BY TARGET THEN
      INSERT (${allColumns}) VALUES (${allValues})
    WHEN NOT MATCHED BY SOURCE THEN
      DELETE
  `;

  console.log("[CustomerData] Executing MERGE for delta sync...");
  const [mergeJob] = await bq.createQueryJob({ query: mergeQuery });
  await mergeJob.getQueryResults();

  const [jobMeta] = await mergeJob.getMetadata();
  const dml = (jobMeta as any)?.statistics?.query?.dmlStats || {};
  const inserted = parseInt(dml.insertedRowCount || "0", 10);
  const updated  = parseInt(dml.updatedRowCount  || "0", 10);
  const deleted  = parseInt(dml.deletedRowCount  || "0", 10);

  await stagingTable.delete().catch(() => {});
  console.log(`[CustomerData] MERGE complete: inserted=${inserted}, updated=${updated}, deleted=${deleted}`);

  return {
    rowsExtracted: rows.length,
    rowsLoaded: inserted + updated,
    insertedCount: inserted,
    updatedCount:  updated,
    deletedCount:  deleted,
    stats: preview.stats,
    message: `Customer data sync complete → ${projectId}.${datasetId}.${tableId} (inserted=${inserted}, updated=${updated}, deleted=${deleted})`,
  };
}

async function runJobDescriptionsToBigQuery(settings: AppSettings) {
  const commusoft = getCommusoftClient(settings);

  console.log("[JobDescriptions] Starting enrichment + sync to BigQuery...");

  const { rows, stats } = await buildAllJobDescriptions(settings, commusoft);

  const bq = getBigQuery(settings);
  if (!bq) {
    return {
      rowsExtracted: rows.length,
      rowsLoaded: 0,
      stats,
      message: "BigQuery not enabled – enrichment succeeded but did not write.",
    };
  }

  const datasetId = settings.bigquery.pipelines?.jobDescriptions?.datasetId || JOB_DESC_DATASET_ID;
  const tableId   = settings.bigquery.pipelines?.jobDescriptions?.tableId || JOB_DESC_TABLE_ID;
  const projectId = BIGQUERY_PROJECT_ID;

  const dataset = await ensureDataset(bq, datasetId);
  const table   = dataset.table(tableId);

  const [tableExists] = await table.exists();
  if (!tableExists) {
    console.log(`[JobDescriptions] Creating table ${datasetId}.${tableId}`);
    await dataset.createTable(tableId, { schema: JOB_DESCRIPTIONS_BIGQUERY_SCHEMA });
  }

  if (rows.length === 0) {
    return {
      rowsExtracted: 0,
      rowsLoaded: 0,
      stats,
      message: "No job descriptions found in Commusoft.",
    };
  }

  const tmpDir    = process.env.TMPDIR || "/tmp";
  const ndjsonPath = `${tmpDir}/job_descriptions_${Date.now()}.ndjson`;
  const cleanRows  = rows.map((r: JobDescriptionRow) => ({
    ...r,
    enriched_at: r.enriched_at
      ? new Date(r.enriched_at).toISOString()
      : new Date().toISOString(),
  }));

  await fs.writeFile(
    ndjsonPath,
    cleanRows.map((r) => JSON.stringify(r)).join("\n"),
    "utf-8"
  );

  console.log(`[JobDescriptions] Writing ${rows.length} rows to ${datasetId}.${tableId}`);
  const [loadJob] = await table.load(ndjsonPath, {
    sourceFormat: "NEWLINE_DELIMITED_JSON",
    writeDisposition: "WRITE_TRUNCATE",
    schema: { fields: JOB_DESCRIPTIONS_BIGQUERY_SCHEMA },
  });
  await (loadJob as any).promise?.() ?? loadJob;
  await fs.unlink(ndjsonPath).catch(() => {});

  console.log(`[JobDescriptions] Sync complete: ${rows.length} rows written`);

  return {
    rowsExtracted: rows.length,
    rowsLoaded: rows.length,
    stats,
    message: `Job descriptions synced → ${projectId}.${datasetId}.${tableId} (${rows.length} rows, ${stats.enrichedCount} enriched by OpenAI)`,
  };
}

async function runCustomerTypesToBigQuery(settings: AppSettings) {
  const commusoft = getCommusoftClient(settings);

  const { rows, stats } = await buildAllCustomerTypes(settings, commusoft);

  const bq = getBigQuery(settings);
  if (!bq) {
    return {
      rowsExtracted: rows.length,
      rowsLoaded: 0,
      stats,
      message: "BigQuery not enabled – customer types fetched but not written.",
    };
  }

  const datasetId = settings.bigquery.pipelines?.customerTypes?.datasetId || CUSTOMER_TYPES_DATASET_ID;
  const tableId   = settings.bigquery.pipelines?.customerTypes?.tableId || CUSTOMER_TYPES_TABLE_ID;
  const projectId = BIGQUERY_PROJECT_ID;

  const dataset = await ensureDataset(bq, datasetId);
  const table   = dataset.table(tableId);

  const [tableExists] = await table.exists();
  if (!tableExists) {
    console.log(`[CustomerTypes] Creating table ${datasetId}.${tableId}`);
    await dataset.createTable(tableId, { schema: CUSTOMER_TYPES_BIGQUERY_SCHEMA });
  }

  if (rows.length === 0) {
    return { rowsExtracted: 0, rowsLoaded: 0, stats, message: "No customer types found in Commusoft." };
  }

  const tmpDir    = process.env.TMPDIR || "/tmp";
  const ndjsonPath = `${tmpDir}/customer_types_${Date.now()}.ndjson`;
  const cleanRows  = rows.map((r: CustomerTypeRow) => ({
    ...r,
    extracted_at: r.extracted_at ? new Date(r.extracted_at).toISOString() : new Date().toISOString(),
  }));

  await fs.writeFile(ndjsonPath, cleanRows.map((r) => JSON.stringify(r)).join("\n"), "utf-8");

  console.log(`[CustomerTypes] Writing ${rows.length} rows to ${datasetId}.${tableId}`);
  const [loadJob] = await table.load(ndjsonPath, {
    sourceFormat: "NEWLINE_DELIMITED_JSON",
    writeDisposition: "WRITE_TRUNCATE",
    schema: { fields: CUSTOMER_TYPES_BIGQUERY_SCHEMA },
  });
  await (loadJob as any).promise?.() ?? loadJob;
  await fs.unlink(ndjsonPath).catch(() => {});

  console.log(`[CustomerTypes] Sync complete: ${rows.length} rows written`);

  return {
    rowsExtracted: rows.length,
    rowsLoaded: rows.length,
    stats,
    message: `Customer types synced → ${projectId}.${datasetId}.${tableId} (${rows.length} rows)`,
  };
}

export async function runPipeline(id: PipelineId, settings: AppSettings) {
  if (id === "engineers") {
    return await runEngineersToBigQuery(settings);
  }
  if (id === "diaryExtract") {
    return await runDiaryExtractToBigQuery(settings);
  }
  if (id === "publishQueue") {
    const commusoft = getCommusoftClient(settings);
    const bq = getBigQuery(settings);
    if (!bq) {
      return { rowsExtracted: 0, rowsLoaded: 0, message: "BigQuery not enabled – cannot process publish_queue." };
    }
    return await runPublishQueuePipeline(settings, commusoft, bq);
  }

  if (id === "salesOpportunities") {
    return await runSalesDataToBigQuery(settings);
  }

  if (id === "customerData") {
    return await runCustomerDataToBigQuery(settings);
  }

  if (id === "jobDescriptions") {
    return await runJobDescriptionsToBigQuery(settings);
  }

  if (id === "customerTypes") {
    return await runCustomerTypesToBigQuery(settings);
  }

  return { rowsExtracted: 0, rowsLoaded: 0, message: "Coming soon" };
}
