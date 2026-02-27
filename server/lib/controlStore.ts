import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import type { BigQuery } from "@google-cloud/bigquery";
import { ensureDataset } from "./bigqueryClient";

export type RunStatus = "success" | "failed" | "running" | "skipped";

export interface PipelineSchedule {
  pipelineId: string;
  enabled: boolean;
  cron: string;
  timezone: string;
  updatedAt: string; // ISO
  nextRunAt?: string; // ISO
  lastRunAt?: string; // ISO
}

export interface PipelineRunLog {
  runId: string;
  pipelineId: string;
  startedAt: string; // ISO
  finishedAt?: string; // ISO
  status: RunStatus;
  rowsExtracted?: number;
  rowsLoaded?: number;
  message?: string;
  error?: string;
}

export interface ControlStore {
  getSchedules(): Promise<Record<string, PipelineSchedule>>;
  upsertSchedule(s: PipelineSchedule): Promise<void>;
  logRun(run: PipelineRunLog): Promise<void>;
  updateRun(runId: string, patch: Partial<PipelineRunLog>): Promise<void>;
  listRuns(limit: number): Promise<PipelineRunLog[]>;
  newRunId(): string;
}

export class FileControlStore implements ControlStore {
  private dataDir: string;
  private schedulesPath: string;
  private runsPath: string;

  constructor() {
    this.dataDir = process.env.DATA_DIR || path.join(process.cwd(), ".data");
    this.schedulesPath = path.join(this.dataDir, "pipeline_schedules.json");
    this.runsPath = path.join(this.dataDir, "pipeline_runs.json");
  }

  newRunId(): string {
    return randomUUID();
  }

  private async readJson<T>(p: string, fallback: T): Promise<T> {
    try {
      await fs.mkdir(this.dataDir, { recursive: true });
      const raw = await fs.readFile(p, "utf-8");
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private async writeJson<T>(p: string, data: T): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.writeFile(p, JSON.stringify(data, null, 2), "utf-8");
  }

  async getSchedules(): Promise<Record<string, PipelineSchedule>> {
    return await this.readJson<Record<string, PipelineSchedule>>(this.schedulesPath, {});
  }

  async upsertSchedule(s: PipelineSchedule): Promise<void> {
    const all = await this.getSchedules();
    all[s.pipelineId] = s;
    await this.writeJson(this.schedulesPath, all);
  }

  async logRun(run: PipelineRunLog): Promise<void> {
    const runs = await this.readJson<PipelineRunLog[]>(this.runsPath, []);
    runs.unshift(run);
    await this.writeJson(this.runsPath, runs.slice(0, 5000));
  }

  async updateRun(runId: string, patch: Partial<PipelineRunLog>): Promise<void> {
    const runs = await this.readJson<PipelineRunLog[]>(this.runsPath, []);
    const idx = runs.findIndex((r) => r.runId === runId);
    if (idx >= 0) {
      runs[idx] = { ...runs[idx], ...patch };
      await this.writeJson(this.runsPath, runs);
    }
  }

  async listRuns(limit: number): Promise<PipelineRunLog[]> {
    const runs = await this.readJson<PipelineRunLog[]>(this.runsPath, []);
    return runs.slice(0, limit);
  }
}

export class BigQueryControlStore implements ControlStore {
  private bq: BigQuery;
  private datasetId: string;

  constructor(bq: BigQuery, datasetId: string) {
    this.bq = bq;
    this.datasetId = datasetId;
  }

  newRunId(): string {
    return randomUUID();
  }

  private schedulesTableId() {
    return "pipeline_schedules";
  }

  private runsTableId() {
    return "pipeline_runs";
  }

  async ensure(): Promise<void> {
    const dataset = await ensureDataset(this.bq, this.datasetId);

    const schedulesTable = dataset.table(this.schedulesTableId());
    const [sExists] = await schedulesTable.exists();
    if (!sExists) {
      await dataset.createTable(this.schedulesTableId(), {
        schema: [
          { name: "pipelineId", type: "STRING", mode: "REQUIRED" },
          { name: "enabled", type: "BOOL", mode: "REQUIRED" },
          { name: "cron", type: "STRING", mode: "REQUIRED" },
          { name: "timezone", type: "STRING", mode: "REQUIRED" },
          { name: "updatedAt", type: "TIMESTAMP", mode: "REQUIRED" },
          { name: "nextRunAt", type: "TIMESTAMP", mode: "NULLABLE" },
          { name: "lastRunAt", type: "TIMESTAMP", mode: "NULLABLE" },
        ],
      });
    }

    const runsTable = dataset.table(this.runsTableId());
    const [rExists] = await runsTable.exists();
    if (!rExists) {
      await dataset.createTable(this.runsTableId(), {
        schema: [
          { name: "runId", type: "STRING", mode: "REQUIRED" },
          { name: "pipelineId", type: "STRING", mode: "REQUIRED" },
          { name: "startedAt", type: "TIMESTAMP", mode: "REQUIRED" },
          { name: "finishedAt", type: "TIMESTAMP", mode: "NULLABLE" },
          { name: "status", type: "STRING", mode: "REQUIRED" },
          { name: "rowsExtracted", type: "INT64", mode: "NULLABLE" },
          { name: "rowsLoaded", type: "INT64", mode: "NULLABLE" },
          { name: "message", type: "STRING", mode: "NULLABLE" },
          { name: "error", type: "STRING", mode: "NULLABLE" },
        ],
      });
    }
  }

  async getSchedules(): Promise<Record<string, PipelineSchedule>> {
    await this.ensure();
    const query = `
      SELECT * FROM \`${this.bq.projectId}.${this.datasetId}.${this.schedulesTableId()}\`
      QUALIFY ROW_NUMBER() OVER (PARTITION BY pipelineId ORDER BY updatedAt DESC) = 1
    `;
    const [rows] = await this.bq.query({ query });
    const out: Record<string, PipelineSchedule> = {};
    for (const r of rows as any[]) {
      out[r.pipelineId] = {
        pipelineId: r.pipelineId,
        enabled: r.enabled,
        cron: r.cron,
        timezone: r.timezone,
        updatedAt: new Date(r.updatedAt.value || r.updatedAt).toISOString(),
        nextRunAt: r.nextRunAt ? new Date(r.nextRunAt.value || r.nextRunAt).toISOString() : undefined,
        lastRunAt: r.lastRunAt ? new Date(r.lastRunAt.value || r.lastRunAt).toISOString() : undefined,
      };
    }
    return out;
  }

  async upsertSchedule(s: PipelineSchedule): Promise<void> {
    await this.ensure();
    const fqTable = `\`${this.bq.projectId}.${this.datasetId}.${this.schedulesTableId()}\``;

    try {
      await this.bq.query({
        query: `DELETE FROM ${fqTable} WHERE pipelineId = @pipelineId`,
        params: { pipelineId: s.pipelineId },
      });
    } catch (err: any) {
      if (err.message?.includes('streaming buffer')) {
        console.log(`[ControlStore] DELETE blocked by streaming buffer for ${s.pipelineId}, inserting new row (dedup on read)`);
      } else {
        throw err;
      }
    }

    const toTs = (v?: string) => v ? new Date(v) : null;
    await this.bq.query({
      query: `INSERT INTO ${fqTable} (pipelineId, enabled, cron, timezone, updatedAt, nextRunAt, lastRunAt)
              VALUES (@pipelineId, @enabled, @cron, @timezone, @updatedAt, @nextRunAt, @lastRunAt)`,
      params: {
        pipelineId: s.pipelineId,
        enabled: s.enabled,
        cron: s.cron,
        timezone: s.timezone,
        updatedAt: toTs(s.updatedAt),
        nextRunAt: toTs(s.nextRunAt),
        lastRunAt: toTs(s.lastRunAt),
      },
      types: {
        updatedAt: 'TIMESTAMP',
        nextRunAt: 'TIMESTAMP',
        lastRunAt: 'TIMESTAMP',
      },
    });
  }

  async logRun(run: PipelineRunLog): Promise<void> {
    await this.ensure();
    const table = this.bq.dataset(this.datasetId).table(this.runsTableId());
    await table.insert([{
      runId: run.runId,
      pipelineId: run.pipelineId,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt || null,
      status: run.status,
      rowsExtracted: run.rowsExtracted ?? null,
      rowsLoaded: run.rowsLoaded ?? null,
      message: run.message ?? null,
      error: run.error ?? null,
    }], { ignoreUnknownValues: true });
  }

  async updateRun(runId: string, patch: Partial<PipelineRunLog>): Promise<void> {
    await this.ensure();
    // BigQuery doesn't support simple row updates without a unique key; we can update by runId.
    const fields: string[] = [];
    const params: any = { runId };

    if (patch.finishedAt !== undefined) { fields.push("finishedAt=@finishedAt"); params.finishedAt = patch.finishedAt ? new Date(patch.finishedAt) : null; }
    if (patch.status !== undefined) { fields.push("status=@status"); params.status = patch.status; }
    if (patch.rowsExtracted !== undefined) { fields.push("rowsExtracted=@rowsExtracted"); params.rowsExtracted = patch.rowsExtracted; }
    if (patch.rowsLoaded !== undefined) { fields.push("rowsLoaded=@rowsLoaded"); params.rowsLoaded = patch.rowsLoaded; }
    if (patch.message !== undefined) { fields.push("message=@message"); params.message = patch.message; }
    if (patch.error !== undefined) { fields.push("error=@error"); params.error = patch.error; }

    if (fields.length === 0) return;

    const q = `UPDATE \`${this.bq.projectId}.${this.datasetId}.${this.runsTableId()}\`
               SET ${fields.join(", ")}
               WHERE runId=@runId`;
    
    try {
      await this.bq.query({ query: q, params });
    } catch (err: any) {
      // Ignore streaming buffer errors - updates will be lost but won't crash
      if (!err.message?.includes('streaming buffer')) {
        throw err;
      }
      console.log(`[ControlStore] Skipping UPDATE due to streaming buffer for runId=${runId}`);
    }
  }

  async listRuns(limit: number): Promise<PipelineRunLog[]> {
    await this.ensure();
    const q = `SELECT * FROM \`${this.bq.projectId}.${this.datasetId}.${this.runsTableId()}\`
               ORDER BY startedAt DESC
               LIMIT @limit`;
    const [rows] = await this.bq.query({ query: q, params: { limit } });
    return (rows as any[]).map((r) => ({
      runId: r.runId,
      pipelineId: r.pipelineId,
      startedAt: new Date(r.startedAt.value || r.startedAt).toISOString(),
      finishedAt: r.finishedAt ? new Date(r.finishedAt.value || r.finishedAt).toISOString() : undefined,
      status: r.status,
      rowsExtracted: r.rowsExtracted ?? undefined,
      rowsLoaded: r.rowsLoaded ?? undefined,
      message: r.message ?? undefined,
      error: r.error ?? undefined,
    }));
  }
}
