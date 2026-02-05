export const BIGQUERY_PROJECT_ID = "aquila-479614" as const;
export const BIGQUERY_DATASET_ID = "Commusoft_Scheduling" as const;

export function assertBigQueryOverridesAllowed(
  overrides: { projectId?: string | null; datasetId?: string | null },
  context: string,
): void {
  const { projectId, datasetId } = overrides;
  if (projectId && projectId !== BIGQUERY_PROJECT_ID) {
    throw new Error(`${context}: BigQuery projectId is fixed to ${BIGQUERY_PROJECT_ID}. Received ${projectId}.`);
  }
  if (datasetId && datasetId !== BIGQUERY_DATASET_ID) {
    throw new Error(`${context}: BigQuery datasetId is fixed to ${BIGQUERY_DATASET_ID} (exact casing). Received ${datasetId}.`);
  }
}

