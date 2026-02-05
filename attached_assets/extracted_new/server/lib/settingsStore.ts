import fs from "fs/promises";
import path from "path";
import { DEFAULT_SETTINGS, type AppSettings } from "./settings";
import { BIGQUERY_DATASET_ID, BIGQUERY_PROJECT_ID } from "./bigqueryConfig";

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), ".data");
const SETTINGS_PATH = path.join(DATA_DIR, "crm_link_settings.json");

function deepMerge<T>(base: T, patch: Partial<T>): T {
  if (patch === null || patch === undefined) return base;
  if (Array.isArray(base) || typeof base !== "object" || base === null) {
    return (patch as T) ?? base;
  }
  const out: any = { ...(base as any) };
  for (const [k, v] of Object.entries(patch as any)) {
    if (v === undefined) continue;
    out[k] = deepMerge((out as any)[k], v);
  }
  return out as T;
}

function enforceFixedGlobalConfig(settings: AppSettings): AppSettings {
  // BigQuery global config is non-negotiable and must not be user-configurable.
  // Clamp any persisted values (including legacy settings files) to the fixed IDs.
  const bq = settings.bigquery;
  if (!bq) return settings;

  const nextBigQuery = {
    ...bq,
    projectId: BIGQUERY_PROJECT_ID,
    datasetId: BIGQUERY_DATASET_ID,
    controlDatasetId: BIGQUERY_DATASET_ID,
  };

  if (!nextBigQuery.engineersTableId) {
    nextBigQuery.engineersTableId = "users_shifts";
  }

  // If legacy per-pipeline destinations exist, clamp them too (kept for backwards compatibility).
  if (nextBigQuery.pipelines) {
    nextBigQuery.pipelines = {
      ...nextBigQuery.pipelines,
      engineers: {
        ...(nextBigQuery.pipelines.engineers || { tableId: "users_shifts" }),
        datasetId: BIGQUERY_DATASET_ID,
        tableId: "users_shifts",
      },
      diaryExtract: {
        ...(nextBigQuery.pipelines.diaryExtract || { tableId: "engineer_schedule" }),
        datasetId: BIGQUERY_DATASET_ID,
        tableId: "engineer_schedule",
      },
      publishQueue: {
        ...(nextBigQuery.pipelines.publishQueue || { tableId: "publish_queue" }),
        datasetId: BIGQUERY_DATASET_ID,
        tableId: "publish_queue",
      },
      sales: nextBigQuery.pipelines.sales
        ? { ...nextBigQuery.pipelines.sales, datasetId: BIGQUERY_DATASET_ID }
        : undefined,
      salesOpportunities: nextBigQuery.pipelines.salesOpportunities
        ? { ...nextBigQuery.pipelines.salesOpportunities, datasetId: BIGQUERY_DATASET_ID }
        : undefined,
    };
  }

  // Commusoft diary events endpoint is non-negotiable (used for publish_queue processing).
  const commu = settings.commusoft;
  const fixedDiaryEndpoint = "v1/diaryevents";
  const nextCommusoft =
    commu && commu.endpoints
      ? {
          ...commu,
          endpoints: {
            ...commu.endpoints,
            diary: fixedDiaryEndpoint,
          },
        }
      : commu;

  return { ...settings, bigquery: nextBigQuery, commusoft: nextCommusoft };
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const raw = await fs.readFile(SETTINGS_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const merged = deepMerge(DEFAULT_SETTINGS, parsed);
    return enforceFixedGlobalConfig(merged);
  } catch {
    return enforceFixedGlobalConfig(DEFAULT_SETTINGS);
  }
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await loadSettings();
  const merged = enforceFixedGlobalConfig(deepMerge(current, patch));
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(SETTINGS_PATH, JSON.stringify(merged, null, 2), "utf-8");
  return merged;
}
