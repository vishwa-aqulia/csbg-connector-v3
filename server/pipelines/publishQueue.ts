import type { BigQuery } from "@google-cloud/bigquery";
import type { CommusoftClient } from "../lib/commusoftClient";
import type { AppSettings } from "../lib/settings";
import { ensureDataset } from "../lib/bigqueryClient";
import { BIGQUERY_DATASET_ID, BIGQUERY_PROJECT_ID, assertBigQueryOverridesAllowed } from "../lib/bigqueryConfig";

type PublishQueueStatus = "PENDING_APPROVAL" | "PENDING" | "IN_PROGRESS" | "ACKED" | "ERROR";

export interface PublishQueueRow {
  queue_id: string;
  run_id: string;
  schedule_date: string;
  job_id: string;
  change_type: string;
  from_engineer_id?: string | null;
  to_engineer_id?: string | null;
  from_start_time?: any;
  to_start_time?: any;
  payload_json?: string | null;
  status: PublishQueueStatus | string;
  attempts?: number | null;
  last_error?: string | null;
  created_at?: any;
  updated_at?: any;
}

function cleanEndpointSegment(s: string): string {
  return String(s || "").trim().replace(/^\/+/, "").replace(/\/+$/, "");
}

function asDate(input: any): Date | null {
  if (!input) return null;
  if (input instanceof Date) return input;
  if (typeof input === "string" || typeof input === "number") {
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
  }
  // BigQuery can sometimes return { value: '...' }
  if (typeof input === "object" && input.value) {
    const d = new Date(input.value);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function formatCommusoftDateTime(input: any, timeZone: string = "Europe/London"): string {
  // Commusoft accepts date/time strings (commonly "YYYY-MM-DD HH:mm:ss")
  // Keep any already formatted values.
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(input.trim())) {
    return input.trim();
  }

  const d = asDate(input);
  if (!d) return String(input || "").trim();

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);

  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;

  const yyyy = map.year;
  const mm = map.month;
  const dd = map.day;
  const hh = map.hour;
  const mi = map.minute;
  const ss = map.second;

  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

function safeJsonParse(raw: string | null | undefined): any | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function inferOperation(changeType: string, payload: any | null): { isCreate: boolean; kind: "break" | "collect_parts" | "generic" } {
  const ct = String(changeType || "").toLowerCase();
  const op = String(payload?.operation || payload?.changeType || ct || "").toLowerCase();
  const jobId = String(payload?.jobId || payload?.job_id || "").toLowerCase();
  const desc = String(payload?.description || "").toLowerCase();

  const isCreate = op.includes("create") || ct.includes("create");

  const isBreak = op.includes("break") || ct.includes("break") || jobId.startsWith("break-") || desc.includes("break");
  const isCollect = op.includes("collect") || ct.includes("collect") || jobId.startsWith("collect-") || desc.includes("collect parts");

  if (isBreak) return { isCreate: true, kind: "break" };
  if (isCollect) return { isCreate: true, kind: "collect_parts" };
  return { isCreate, kind: "generic" };
}

async function getDiaryMetaFromBigQuery(
  bq: BigQuery,
  projectId: string,
  datasetId: string,
  engineerScheduleTableId: string,
  diaryId: number,
): Promise<{ scheduledMinutes?: number; description?: string; engineerNotes?: string }> {
  const table = `\`${projectId}.${datasetId}.${engineerScheduleTableId}\``;
  const q = `
    SELECT
      scheduled_minutes,
      description,
      engineer_notes
    FROM ${table}
    WHERE diary_id = @diaryId
    ORDER BY extracted_at DESC
    LIMIT 1
  `;

  const [rows] = await bq.query({ query: q, params: { diaryId } });
  const r: any = (rows as any[])[0];
  if (!r) return {};

  let scheduledMinutes: number | undefined;
  if (typeof r.scheduled_minutes === "number") scheduledMinutes = r.scheduled_minutes;
  if (scheduledMinutes === undefined && r.scheduled_minutes != null) {
    const n = Number(r.scheduled_minutes);
    if (Number.isFinite(n)) scheduledMinutes = n;
  }
  if (scheduledMinutes !== undefined) {
    const rounded = Math.round(scheduledMinutes);
    scheduledMinutes = rounded > 0 ? rounded : undefined;
  }

  return {
    scheduledMinutes,
    description: r.description ? String(r.description) : undefined,
    engineerNotes: r.engineer_notes ? String(r.engineer_notes) : undefined,
  };
}

async function claimQueueRow(
  bq: BigQuery,
  projectId: string,
  datasetId: string,
  tableId: string,
  queueId: string,
): Promise<boolean> {
  const full = `\`${projectId}.${datasetId}.${tableId}\``;
  const q = `
    UPDATE ${full}
    SET
      status = 'IN_PROGRESS',
      attempts = COALESCE(attempts, 0) + 1,
      updated_at = CURRENT_TIMESTAMP()
    WHERE queue_id = @queueId
      AND status = 'PENDING'
  `;
  // Use DML stats to ensure we actually transitioned PENDING -> IN_PROGRESS.
  // A plain "SELECT status" check is race-prone (another worker may have claimed already).
  const [job] = await bq.createQueryJob({ query: q, params: { queueId } });
  await job.getQueryResults();
  const [metadata] = await job.getMetadata();
  const dmlStats = (metadata as any)?.statistics?.query?.dmlStats || {};
  const updated = parseInt(dmlStats.updatedRowCount || "0", 10);
  return updated > 0;
}

async function markQueueRow(
  bq: BigQuery,
  projectId: string,
  datasetId: string,
  tableId: string,
  queueId: string,
  status: PublishQueueStatus,
  lastError?: string | null,
): Promise<void> {
  const full = `\`${projectId}.${datasetId}.${tableId}\``;
  const q = `
    UPDATE ${full}
    SET
      status = @status,
      last_error = @last_error,
      updated_at = CURRENT_TIMESTAMP()
    WHERE queue_id = @queueId
  `;
  await bq.query({
    query: q,
    params: {
      status,
      last_error: lastError ?? null,
      queueId,
    },
  });
}

function isTransientError(errMsg: string): boolean {
  const s = String(errMsg || "").toLowerCase();
  if (s.includes("429")) return true;
  if (s.includes("500")) return true;
  if (s.includes("timeout")) return true;
  if (s.includes("timed out")) return true;
  if (s.includes("fetch failed")) return true;
  if (s.includes("network error")) return true;
  if (s.includes("econnreset")) return true;
  if (s.includes("eai_again")) return true;
  if (s.includes("502") || s.includes("503") || s.includes("504")) return true;
  return false;
}

function isLikelyDuplicateUuidError(errMsg: string): boolean {
  const s = String(errMsg || "").toLowerCase();
  if (!s.includes("uuid")) return false;
  if (s.includes("duplicate")) return true;
  if (s.includes("already exists")) return true;
  if (s.includes("already been taken")) return true;
  if (s.includes("already in use")) return true;
  if (s.includes("unique constraint")) return true;
  return false;
}

function computeEndTime(start: Date, durationMinutes: number): Date {
  return new Date(start.getTime() + durationMinutes * 60_000);
}

export async function previewPublishQueue(settings: AppSettings, bq: BigQuery, limit: number = 50) {
  assertBigQueryOverridesAllowed(
    { projectId: settings.bigquery.projectId, datasetId: settings.bigquery.datasetId },
    "PublishQueue.previewPublishQueue",
  );

  const projectId = BIGQUERY_PROJECT_ID;
  const datasetId = BIGQUERY_DATASET_ID;
  const tableId = "publish_queue";

  await ensureDataset(bq, datasetId);
  const dataset = bq.dataset(datasetId);
  const table = dataset.table(tableId);
  const [exists] = await table.exists();
  if (!exists) {
    return {
      rows: [],
      stats: { message: `Table ${projectId}.${datasetId}.${tableId} not found.` },
    };
  }

  const q = `
    SELECT
      queue_id, run_id, schedule_date, job_id, change_type,
      from_engineer_id, to_engineer_id,
      from_start_time, to_start_time,
      payload_json, status, attempts, last_error, created_at, updated_at
    FROM \`${projectId}.${datasetId}.${tableId}\`
    ORDER BY created_at DESC
    LIMIT @limit
  `;

  const [rows] = await bq.query({ query: q, params: { limit: Math.min(500, Math.max(1, limit)) } });

  // Basic status counts for dashboard
  const counts: Record<string, number> = {};
  for (const r of rows as any[]) {
    const s = String(r.status || "UNKNOWN");
    counts[s] = (counts[s] || 0) + 1;
  }

  return {
    rows,
    stats: {
      sampled: (rows as any[]).length,
      statusCounts: counts,
      table: `${projectId}.${datasetId}.${tableId}`,
    },
  };
}

export async function runPublishQueuePipeline(settings: AppSettings, commusoft: CommusoftClient, bq: BigQuery) {
  assertBigQueryOverridesAllowed(
    { projectId: settings.bigquery.projectId, datasetId: settings.bigquery.datasetId },
    "PublishQueue.runPublishQueuePipeline",
  );

  const projectId = BIGQUERY_PROJECT_ID;
  const datasetId = BIGQUERY_DATASET_ID;
  const tableId = "publish_queue";
  const engineerScheduleTableId = "engineer_schedule";

  const batchSize = Math.min(200, Math.max(1, Number(process.env.PUBLISH_QUEUE_BATCH_SIZE || 50)));
  const maxAttempts = Math.min(25, Math.max(1, Number(process.env.PUBLISH_QUEUE_MAX_ATTEMPTS || 5)));
  const inProgressLeaseMinutes = Math.min(
    24 * 60,
    Math.max(5, Number(process.env.PUBLISH_QUEUE_IN_PROGRESS_LEASE_MINUTES || 60)),
  );

  const breakDurationMinutes = Math.min(240, Math.max(5, Number(process.env.BREAK_DURATION_MINUTES || 30)));
  const collectPartsDurationMinutes = Math.min(240, Math.max(5, Number(process.env.COLLECT_PARTS_DURATION_MINUTES || 15)));
  const defaultPartsLocation = String(process.env.PARTS_LOCATION_LABEL || "Office/Store Room");

  await ensureDataset(bq, datasetId);
  const dataset = bq.dataset(datasetId);
  const table = dataset.table(tableId);
  const [exists] = await table.exists();
  if (!exists) {
    console.log(`[PublishQueue] Creating publish_queue table: ${projectId}.${datasetId}.${tableId}`);
    await dataset.createTable(tableId, {
      schema: [
        { name: "queue_id", type: "STRING", mode: "REQUIRED" },
        { name: "run_id", type: "STRING", mode: "REQUIRED" },
        { name: "schedule_date", type: "STRING", mode: "NULLABLE" },
        { name: "job_id", type: "STRING", mode: "NULLABLE" },
        { name: "change_type", type: "STRING", mode: "REQUIRED" },
        { name: "from_engineer_id", type: "STRING", mode: "NULLABLE" },
        { name: "to_engineer_id", type: "STRING", mode: "NULLABLE" },
        { name: "from_start_time", type: "TIMESTAMP", mode: "NULLABLE" },
        { name: "to_start_time", type: "TIMESTAMP", mode: "NULLABLE" },
        { name: "payload_json", type: "STRING", mode: "NULLABLE" },
        { name: "status", type: "STRING", mode: "REQUIRED" },
        { name: "attempts", type: "INT64", mode: "NULLABLE" },
        { name: "last_error", type: "STRING", mode: "NULLABLE" },
        { name: "created_at", type: "TIMESTAMP", mode: "NULLABLE" },
        { name: "updated_at", type: "TIMESTAMP", mode: "NULLABLE" },
      ],
    });
    console.log(`[PublishQueue] Table created: ${projectId}.${datasetId}.${tableId}`);
  }

  const fullTable = `\`${projectId}.${datasetId}.${tableId}\``;

  // Recovery: reclaim stale IN_PROGRESS rows back to PENDING (e.g. crash mid-run).
  // Normal processing still only picks up status='PENDING'.
  try {
    const reclaimQuery = `
      UPDATE ${fullTable}
      SET
        status = 'PENDING',
        updated_at = CURRENT_TIMESTAMP(),
        last_error = CONCAT('RECLAIMED_STALE_IN_PROGRESS: ', COALESCE(last_error, ''))
      WHERE status = 'IN_PROGRESS'
        AND COALESCE(attempts, 0) < @maxAttempts
        AND (
          updated_at IS NULL
          OR TIMESTAMP_DIFF(CURRENT_TIMESTAMP(), updated_at, MINUTE) >= @leaseMinutes
        )
    `;
    await bq.query({ query: reclaimQuery, params: { leaseMinutes: inProgressLeaseMinutes, maxAttempts } });
  } catch (e: any) {
    console.warn("[PublishQueue] Failed to reclaim stale IN_PROGRESS rows:", e?.message || String(e));
  }

  // Pull a batch of PENDING rows (manual approvals remain as PENDING_APPROVAL and are ignored here).
  // Includes a simple backoff using updated_at to reduce hammering on failures without requiring schema changes.
  const pendingQuery = `
    SELECT
      queue_id, run_id, schedule_date, job_id, change_type,
      from_engineer_id, to_engineer_id,
      from_start_time, to_start_time,
      payload_json, status, attempts, last_error, created_at, updated_at
    FROM ${fullTable}
    WHERE status = 'PENDING'
      AND COALESCE(attempts, 0) < @maxAttempts
      AND (
        COALESCE(attempts, 0) = 0
        OR updated_at IS NULL
        OR TIMESTAMP_DIFF(CURRENT_TIMESTAMP(), updated_at, MINUTE) >= CASE
          WHEN COALESCE(attempts, 0) <= 1 THEN 0
          WHEN COALESCE(attempts, 0) = 2 THEN 30
          WHEN COALESCE(attempts, 0) = 3 THEN 60
          WHEN COALESCE(attempts, 0) = 4 THEN 120
          ELSE 240
        END
      )
    ORDER BY created_at ASC
    LIMIT @limit
  `;

  const [rows] = await bq.query({
    query: pendingQuery,
    params: { limit: batchSize, maxAttempts },
  });

  const pending = rows as any as PublishQueueRow[];
  if (pending.length === 0) {
    return {
      rowsExtracted: 0,
      rowsLoaded: 0,
      message: `No publish_queue rows in PENDING (limit ${batchSize}).`,
    };
  }

  // Non-negotiable Commusoft diaryevents endpoint.
  // Base URL already includes `/api`, so the configured segment must be `v1/diaryevents`.
  const configuredDiaryEndpoint = cleanEndpointSegment(settings.commusoft.endpoints.diary || "v1/diaryevents");
  const diaryEndpoint = "v1/diaryevents";
  if (configuredDiaryEndpoint !== diaryEndpoint) {
    console.warn(
      `[PublishQueue] Ignoring configured diary endpoint "${configuredDiaryEndpoint}". Using non-negotiable "${diaryEndpoint}".`,
    );
  }
  const timeZone = settings.pipelines?.publishQueue?.timezone || "Europe/London";

  let claimed = 0;
  let acked = 0;
  let errored = 0;
  let skipped = 0;

  for (const r of pending) {
    const queueId = String(r.queue_id || "").trim();
    if (!queueId) continue;

    let claimedOk = false;
    try {
      claimedOk = await claimQueueRow(bq, projectId, datasetId, tableId, queueId);
    } catch (claimErr: any) {
      const claimMsg = String(claimErr?.message || claimErr || "");
      if (claimMsg.includes("streaming buffer")) {
        console.warn(`[PublishQueue] queue_id=${queueId} still in streaming buffer, will retry next run.`);
        skipped++;
        continue;
      }
      throw claimErr;
    }
    if (!claimedOk) {
      skipped++;
      continue;
    }
    claimed++;

    const payload = safeJsonParse(r.payload_json || null);
    const op = inferOperation(r.change_type, payload);

    try {
      // Resolve engineer + startTime
      const engineerIdRaw = r.to_engineer_id ?? payload?.engineerId ?? payload?.engineer_id ?? payload?.toEngineerId ?? null;
      const startRaw = r.to_start_time ?? payload?.startTime ?? payload?.toStartTime ?? null;

      const engineerId = engineerIdRaw != null ? Number(engineerIdRaw) : NaN;
      const startDate = asDate(startRaw);

      if (!Number.isFinite(engineerId) || engineerId <= 0) {
        throw new Error(`Missing/invalid engineerId for queue_id=${queueId} (to_engineer_id=${r.to_engineer_id})`);
      }
      if (!startDate) {
        throw new Error(`Missing/invalid start time for queue_id=${queueId} (to_start_time=${r.to_start_time})`);
      }

      if (!op.isCreate) {
        // UPDATE existing diary event
        const diaryId = Number(r.job_id || payload?.jobId || payload?.job_id);
        if (!Number.isFinite(diaryId) || diaryId <= 0) {
          throw new Error(`Missing/invalid diary event id (job_id) for queue_id=${queueId}: job_id=${r.job_id}`);
                }

                const meta = await getDiaryMetaFromBigQuery(bq, projectId, datasetId, engineerScheduleTableId, diaryId);
                const durationMinutes = meta.scheduledMinutes;
                if (!durationMinutes) {
                  throw new Error(
                    `Missing scheduled_minutes for diary_id=${diaryId} in ${projectId}.${datasetId}.${engineerScheduleTableId}. Refusing to infer duration.`,
                  );
                }
                const description = (payload?.description || meta.description || "Service").toString().slice(0, 240);
                const engineerNotes = (payload?.engineer_notes || payload?.engineerNotes || meta.engineerNotes || "").toString();

        const endDate = computeEndTime(startDate, durationMinutes);

        const payloadForm: Record<string, any> = {
          "data[description]": description,
          "data[event_start]": formatCommusoftDateTime(startDate, timeZone),
          "data[event_end]": formatCommusoftDateTime(endDate, timeZone),
          "data[allDay]": "false",
          "data[resourceId]": engineerId,
          // In practice Commusoft expects uuid to match the diary event or be stable.
          // Update is PUT (idempotent), so we set uuid to the event id.
          "data[uuid]": String(diaryId),
        };
        if (engineerNotes) payloadForm["data[engineer_notes]"] = engineerNotes;

        const path = `${diaryEndpoint}/${diaryId}`;
        const resp = await commusoft.putJson(path, payloadForm, true);
        if (!resp.success) {
          throw new Error(resp.error || "Commusoft PUT failed");
        }

        await markQueueRow(bq, projectId, datasetId, tableId, queueId, "ACKED", null);
        acked++;
        continue;
      }

      // CREATE normal diary event (Break / Collect Parts / Generic)
      let description = String(payload?.description || "").trim();
      let durationMinutes = 30;
      const durationFromPayload = Number(payload?.durationMinutes ?? payload?.duration_minutes ?? NaN);
      const hasPayloadDuration = Number.isFinite(durationFromPayload) && durationFromPayload > 0;

      if (op.kind === "break") {
        description = "Break";
        durationMinutes = hasPayloadDuration ? Math.round(durationFromPayload) : breakDurationMinutes;
      } else if (op.kind === "collect_parts") {
        const locationLabel = String(payload?.location || payload?.locationLabel || payload?.location_label || defaultPartsLocation).trim() || defaultPartsLocation;
        description = `Collect Parts – ${locationLabel}`;
        durationMinutes = hasPayloadDuration ? Math.round(durationFromPayload) : collectPartsDurationMinutes;
      } else {
        // Generic create. If scheduler didn't provide description, choose a safe label.
        description = description || "Normal Event";
        durationMinutes = Number(payload?.durationMinutes || payload?.duration_minutes || durationMinutes) || durationMinutes;
      }

      const endDate = computeEndTime(startDate, durationMinutes);

      const uuid = String(payload?.uuid || payload?.UUID || queueId);
      const notes = String(payload?.engineer_notes || payload?.engineerNotes || "").trim();

      const createPayload: Record<string, any> = {
        "data[eventType]": "normal",
        "data[description]": description.slice(0, 240),
        "data[engineer_notes]": notes,
        "data[event_start]": formatCommusoftDateTime(startDate, timeZone),
        "data[event_end]": formatCommusoftDateTime(endDate, timeZone),
        "data[allDay]": "false",
        "data[resourceId]": engineerId,
        "data[uuid]": uuid,
      };

      const resp = await commusoft.postJson(diaryEndpoint, createPayload, true);
      if (!resp.success) {
        const msg = resp.error || "Commusoft POST failed";
        if (isLikelyDuplicateUuidError(msg)) {
          // Treat as idempotent success: UUID already exists in Commusoft.
          await markQueueRow(bq, projectId, datasetId, tableId, queueId, "ACKED", `IDEMPOTENT_DUPLICATE_UUID: ${msg.slice(0, 200)}`);
          acked++;
          continue;
        }
        throw new Error(msg);
      }

      await markQueueRow(bq, projectId, datasetId, tableId, queueId, "ACKED", null);
      acked++;
    } catch (e: any) {
      const errMsg = (e?.message || String(e || "Unknown error")).slice(0, 900);

      // Retry transient failures by returning to PENDING; otherwise mark ERROR.
      const attempts = Number(r.attempts ?? 0) + 1;
      const retryable = attempts < maxAttempts && isTransientError(errMsg);

      await markQueueRow(bq, projectId, datasetId, tableId, queueId, retryable ? "PENDING" : "ERROR", errMsg);
      errored++;
    }
  }

  const message = `publish_queue processed: fetched=${pending.length}, claimed=${claimed}, acked=${acked}, errored=${errored}, skipped=${skipped} (dataset=${datasetId}, table=${tableId}).`;

  return {
    rowsExtracted: pending.length,
    rowsLoaded: acked,
    message,
  };
}
