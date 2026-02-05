import { BigQuery } from "@google-cloud/bigquery";
import type { AppSettings, TwoWaySyncSettings } from "./settings";
import { CommusoftClient } from "./commusoftClient";
import { BIGQUERY_DATASET_ID, assertBigQueryOverridesAllowed } from "./bigqueryConfig";

export interface DiaryChangeRecord {
  diary_id: number;
  from_datetime: string;
  to_datetime: string;
  engineer_id: number;
  locked: boolean;
  bq_modified_at?: string;
  last_synced_at?: string;
}

export interface SyncConflict {
  diary_id: number;
  field: string;
  bqValue: any;
  commusoftValue: any;
  winner: "bigquery" | "commusoft";
  reason: string;
}

export interface TwoWaySyncResult {
  success: boolean;
  safetyLockActive: boolean;
  dryRun: boolean;
  changesDetected: number;
  changesPushed: number;
  conflictsResolved: number;
  deletedInCommusoft: number;
  lockedInCommusoft: number;
  conflicts: SyncConflict[];
  errors: string[];
  message: string;
}

export interface CommusoftDiaryUpdate {
  diary_id: number;
  start?: string;
  end?: string;
  resourceId?: number;
}

export function isTwoWaySyncEnabled(settings: AppSettings): boolean {
  const twoWay = settings.twoWaySync;
  if (!twoWay) return false;
  return twoWay.enabled && !twoWay.safetyLock;
}

export function getTwoWaySyncStatus(settings: AppSettings): {
  enabled: boolean;
  safetyLock: boolean;
  canSync: boolean;
  reason: string;
} {
  const twoWay = settings.twoWaySync;
  if (!twoWay) {
    return {
      enabled: false,
      safetyLock: true,
      canSync: false,
      reason: "Two-way sync not configured",
    };
  }

  if (twoWay.safetyLock) {
    return {
      enabled: twoWay.enabled,
      safetyLock: true,
      canSync: false,
      reason: "Safety lock is ON - two-way sync is blocked to prevent accidental data changes",
    };
  }

  if (!twoWay.enabled) {
    return {
      enabled: false,
      safetyLock: false,
      canSync: false,
      reason: "Two-way sync is disabled",
    };
  }

  return {
    enabled: true,
    safetyLock: false,
    canSync: true,
    reason: "Two-way sync is active",
  };
}

export async function updateDiaryEventInCommusoft(
  client: CommusoftClient,
  diaryEndpoint: string,
  update: CommusoftDiaryUpdate
): Promise<{ success: boolean; error?: string }> {
  try {
    const body: Record<string, any> = {};
    if (update.start) body.start = update.start;
    if (update.end) body.end = update.end;
    if (update.resourceId) body.resourceId = update.resourceId;

    console.log(`[TwoWaySync] Updating diary event ${update.diary_id} with:`, body);

    const endpoint = `${diaryEndpoint}/${update.diary_id}`;
    const result = await client.putJson(endpoint, body);

    return result;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || String(err),
    };
  }
}

export async function fetchBigQueryDiarySnapshot(
  bq: BigQuery,
  datasetId: string,
  tableId: string
): Promise<DiaryChangeRecord[]> {
  const query = `
    SELECT 
      diary_id,
      from_datetime,
      to_datetime,
      engineer_id,
      locked,
      bq_modified_at,
      last_synced_at
    FROM \`${bq.projectId}.${datasetId}.${tableId}\`
    ORDER BY diary_id
  `;

  try {
    const [rows] = await bq.query({ query });
    return rows.map((row: any) => ({
      diary_id: Number(row.diary_id),
      from_datetime: row.from_datetime?.value || String(row.from_datetime || ""),
      to_datetime: row.to_datetime?.value || String(row.to_datetime || ""),
      engineer_id: Number(row.engineer_id || 0),
      locked: Boolean(row.locked),
      bq_modified_at: row.bq_modified_at?.value || row.bq_modified_at,
      last_synced_at: row.last_synced_at?.value || row.last_synced_at,
    }));
  } catch (err: any) {
    console.error("[TwoWaySync] Error fetching BQ snapshot:", err);
    throw err;
  }
}

export async function fetchCommusoftDiaryEvents(
  client: CommusoftClient,
  diaryEndpoint: string,
  fromDate: string,
  toDate: string
): Promise<Map<number, { from_datetime: string; to_datetime: string; engineer_id: number; locked: boolean; deleted: boolean }>> {
  const result = new Map();
  
  try {
    const events = await client.listAll(diaryEndpoint, {
      fromdate: fromDate,
      todate: toDate,
    });

    for (const event of events) {
      const id = event.id || event.ID || event.Id;
      if (!id) continue;

      result.set(Number(id), {
        from_datetime: event.start || event.Start || event.fromdatetime || "",
        to_datetime: event.end || event.End || event.todatetime || "",
        engineer_id: Number(event.resourceId || event.ResourceId || event.userid || 0),
        locked: Boolean(event.lock_event || event.lockEvent || event.locked || event.isLocked),
        deleted: Boolean(event.deleted || event.Deleted),
      });
    }
  } catch (err: any) {
    console.error("[TwoWaySync] Error fetching Commusoft events:", err);
    throw err;
  }

  return result;
}

export async function runTwoWaySync(
  settings: AppSettings,
  bq: BigQuery,
  client: CommusoftClient,
  options: { dryRun?: boolean } = {}
): Promise<TwoWaySyncResult> {
  const status = getTwoWaySyncStatus(settings);
  const errors: string[] = [];
  const conflicts: SyncConflict[] = [];

  if (!status.canSync && !options.dryRun) {
    return {
      success: false,
      safetyLockActive: status.safetyLock,
      dryRun: options.dryRun || false,
      changesDetected: 0,
      changesPushed: 0,
      conflictsResolved: 0,
      deletedInCommusoft: 0,
      lockedInCommusoft: 0,
      conflicts: [],
      errors: [status.reason],
      message: status.reason,
    };
  }

  const twoWay = settings.twoWaySync!;
  assertBigQueryOverridesAllowed(
    { projectId: settings.bigquery?.projectId, datasetId: settings.bigquery?.datasetId },
    "TwoWaySync.runTwoWaySync",
  );

  const datasetId = BIGQUERY_DATASET_ID;
  const tableId = "engineer_schedule";
  const diaryEndpoint = settings.commusoft.endpoints.diary || "v1/diaryevents";

  console.log(`[TwoWaySync] Starting ${options.dryRun ? "DRY RUN" : "LIVE"} sync...`);

  let bqSnapshot: DiaryChangeRecord[] = [];
  try {
    bqSnapshot = await fetchBigQueryDiarySnapshot(bq, datasetId, tableId);
    console.log(`[TwoWaySync] Fetched ${bqSnapshot.length} records from BigQuery`);
  } catch (err: any) {
    errors.push(`Failed to fetch BigQuery data: ${err.message}`);
    return {
      success: false,
      safetyLockActive: status.safetyLock,
      dryRun: options.dryRun || false,
      changesDetected: 0,
      changesPushed: 0,
      conflictsResolved: 0,
      deletedInCommusoft: 0,
      lockedInCommusoft: 0,
      conflicts: [],
      errors,
      message: "Failed to fetch BigQuery data",
    };
  }

  const now = new Date();
  const fromDate = new Date(now);
  fromDate.setDate(fromDate.getDate() - 7);
  const toDate = new Date(now);
  toDate.setDate(toDate.getDate() + 90);

  let commusoftEvents: Map<number, any>;
  try {
    commusoftEvents = await fetchCommusoftDiaryEvents(
      client,
      diaryEndpoint,
      fromDate.toISOString().split("T")[0],
      toDate.toISOString().split("T")[0]
    );
    console.log(`[TwoWaySync] Fetched ${commusoftEvents.size} events from Commusoft`);
  } catch (err: any) {
    errors.push(`Failed to fetch Commusoft data: ${err.message}`);
    return {
      success: false,
      safetyLockActive: status.safetyLock,
      dryRun: options.dryRun || false,
      changesDetected: 0,
      changesPushed: 0,
      conflictsResolved: 0,
      deletedInCommusoft: 0,
      lockedInCommusoft: 0,
      conflicts: [],
      errors,
      message: "Failed to fetch Commusoft data",
    };
  }

  let changesDetected = 0;
  let changesPushed = 0;
  let conflictsResolved = 0;
  let deletedInCommusoft = 0;
  let lockedInCommusoft = 0;

  const changesToPush: CommusoftDiaryUpdate[] = [];

  for (const bqRecord of bqSnapshot) {
    const csEvent = commusoftEvents.get(bqRecord.diary_id);

    if (!csEvent) {
      deletedInCommusoft++;
      conflicts.push({
        diary_id: bqRecord.diary_id,
        field: "existence",
        bqValue: "exists",
        commusoftValue: "deleted",
        winner: "commusoft",
        reason: "Event was deleted in Commusoft - Commusoft wins",
      });
      conflictsResolved++;
      continue;
    }

    if (csEvent.locked && !bqRecord.locked) {
      lockedInCommusoft++;
      conflicts.push({
        diary_id: bqRecord.diary_id,
        field: "locked",
        bqValue: false,
        commusoftValue: true,
        winner: "commusoft",
        reason: "Event is locked in Commusoft - skipping BQ changes",
      });
      conflictsResolved++;
      continue;
    }

    const update: CommusoftDiaryUpdate = { diary_id: bqRecord.diary_id };
    let hasChanges = false;

    if (twoWay.diaryEvents?.syncBackTimes) {
      if (bqRecord.from_datetime !== csEvent.from_datetime) {
        update.start = bqRecord.from_datetime;
        hasChanges = true;
        conflicts.push({
          diary_id: bqRecord.diary_id,
          field: "from_datetime",
          bqValue: bqRecord.from_datetime,
          commusoftValue: csEvent.from_datetime,
          winner: "bigquery",
          reason: "Time change detected in BigQuery - BQ wins",
        });
      }

      if (bqRecord.to_datetime !== csEvent.to_datetime) {
        update.end = bqRecord.to_datetime;
        hasChanges = true;
        conflicts.push({
          diary_id: bqRecord.diary_id,
          field: "to_datetime",
          bqValue: bqRecord.to_datetime,
          commusoftValue: csEvent.to_datetime,
          winner: "bigquery",
          reason: "Time change detected in BigQuery - BQ wins",
        });
      }
    }

    if (twoWay.diaryEvents?.syncBackEngineer) {
      if (bqRecord.engineer_id !== csEvent.engineer_id) {
        update.resourceId = bqRecord.engineer_id;
        hasChanges = true;
        conflicts.push({
          diary_id: bqRecord.diary_id,
          field: "engineer_id",
          bqValue: bqRecord.engineer_id,
          commusoftValue: csEvent.engineer_id,
          winner: "bigquery",
          reason: "Engineer change detected in BigQuery - BQ wins",
        });
      }
    }

    if (hasChanges) {
      changesDetected++;
      changesToPush.push(update);
    }
  }

  conflictsResolved += conflicts.filter((c) => c.winner === "bigquery").length;

  if (!options.dryRun && changesToPush.length > 0) {
    console.log(`[TwoWaySync] Pushing ${changesToPush.length} changes to Commusoft...`);

    for (const update of changesToPush) {
      const result = await updateDiaryEventInCommusoft(client, diaryEndpoint, update);
      if (result.success) {
        changesPushed++;
      } else {
        errors.push(`Failed to update diary ${update.diary_id}: ${result.error}`);
      }
    }
  }

  const message = options.dryRun
    ? `DRY RUN: Would push ${changesDetected} changes. ${deletedInCommusoft} deleted, ${lockedInCommusoft} locked in Commusoft.`
    : `Pushed ${changesPushed}/${changesDetected} changes. ${deletedInCommusoft} deleted, ${lockedInCommusoft} locked in Commusoft.`;

  return {
    success: errors.length === 0,
    safetyLockActive: status.safetyLock,
    dryRun: options.dryRun || false,
    changesDetected,
    changesPushed,
    conflictsResolved,
    deletedInCommusoft,
    lockedInCommusoft,
    conflicts,
    errors,
    message,
  };
}
